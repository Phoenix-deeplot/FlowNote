// Pure Web-API Context Engine (10-turn hot window + lazy expansion) & On-Demand Compilers
import {
  nowIso,
  hydrateAsset,
  recordSyncEvent,
  safeJsonParse,
  searchAssets,
  shortId,
  slugify,
  syncFtsForAsset,
  type AssetRow,
  type SqlDriver,
} from './db.ts';
import { extractCardLocally } from './extractor.ts';
import {
  generateEnglishCard2,
  runDistillationLLM,
  type ChatAttachment,
  type EnglishCard2Data,
} from './llm.ts';
import type { EnvSeed } from './settings.ts';
import { getSettings } from './settings.ts';
import { initFsrsCard } from './fsrs.ts';
import { broadcastSse } from './sse.ts';

function buildFilePath(type: string, project: string, title: string, id: string): string {
  const projSlug = slugify(project, 'general');
  const titleSlug = slugify(title, id.slice(-6));
  if (type === 'english_card') return `cards/english/${titleSlug}.md`;
  if (type === 'knowledge_card') return `cards/knowledge/${titleSlug}.md`;
  if (type === 'task') return `tasks/${titleSlug}.md`;
  if (projSlug === 'seo-tools') return `handoff/${projSlug}.md`;
  return `projects/${projSlug}.md`;
}

export async function updateAiMessagePill(
  driver: SqlDriver,
  aiSeq: number,
  pill: Record<string, unknown>
): Promise<void> {
  const row = await driver.get<{ meta_json: string }>(
    'SELECT meta_json FROM raw_messages WHERE seq = ?',
    [aiSeq]
  );
  const meta = safeJsonParse<Record<string, unknown>>(row?.meta_json, {});
  meta.pill = pill;
  await driver.run('UPDATE raw_messages SET meta_json = ? WHERE seq = ?', [
    JSON.stringify(meta),
    aiSeq,
  ]);
  broadcastSse('pill.updated', { seq: aiSeq, pill });
}

/* ---------------- 10-Turn Hot Window + On-Demand Context Expansion ---------------- */
export async function buildSmartContext(
  driver: SqlDriver,
  userSeq: number,
  userText: string,
  quoteSeq?: number
) {
  // 1. Fetch latest 10 turns before userSeq & apply 2-hour soft gap segmentation
  const rawRecent = await driver.all<{ seq: number; role: string; content: string; created_at: string }>(
    'SELECT seq, role, content, created_at FROM raw_messages WHERE seq < ? ORDER BY seq DESC LIMIT 10',
    [userSeq]
  );
  const recentAsc = rawRecent.reverse();

  const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
  let cutIndex = 0;
  for (let i = 1; i < recentAsc.length; i++) {
    const prevT = Date.parse(recentAsc[i - 1].created_at);
    const currT = Date.parse(recentAsc[i].created_at);
    if (Number.isFinite(prevT) && Number.isFinite(currT) && currT - prevT > TWO_HOURS_MS) {
      cutIndex = i;
    }
  }
  const hotWindow = recentAsc.slice(cutIndex);
  const includedSeqs = new Set(hotWindow.map((m) => m.seq));

  // 2. Quoted message (penetrates 10-turn limit)
  let quotedMessage: { seq: number; content: string } | null = null;
  if (quoteSeq) {
    const qRow = await driver.get<{ seq: number; content: string }>(
      'SELECT seq, content FROM raw_messages WHERE seq = ?',
      [quoteSeq]
    );
    if (qRow) quotedMessage = qRow;
  }

  // 3. ★ Highlighted insights (exemption from 10-turn eviction!)
  const hlRows = await driver.all<{ msg_seq: number; quote_text: string }>(
    'SELECT msg_seq, quote_text FROM highlights ORDER BY created_at DESC LIMIT 8'
  );

  // 4. Beyond 10 turns: local lookup prefers condensed Living Docs first
  const relatedAssets = await searchAssets(driver, { query: userText, tiers: ['L1', 'L2'], limit: 3 });

  // 5. If user explicitly hints continuation ("之前", "刚才", "上次", "那个"), lazily pull up to 4 matching older messages
  const expandedOlder: Array<{ seq: number; role: string; content: string }> = [];
  if (/之前|上次|刚才|那个|前面|继续|接着/.test(userText)) {
    const keywords = userText
      .replace(/之前|上次|刚才|那个|前面|继续|接着|帮我|总结|一下|我们|关于|讨论|过/g, ' ')
      .split(/[\s,，。？?、]+/)
      .filter((k) => k.length >= 2)
      .slice(0, 3);
    const oldestHotSeq = hotWindow[0]?.seq ?? userSeq;
    for (const kw of keywords) {
      const rows = await driver.all<{ seq: number; role: string; content: string }>(
        `SELECT seq, role, content FROM raw_messages
         WHERE seq < ? AND content LIKE ?
         ORDER BY seq DESC LIMIT 2`,
        [oldestHotSeq, `%${kw}%`]
      );
      for (const r of rows) {
        if (!includedSeqs.has(r.seq) && expandedOlder.length < 4) {
          includedSeqs.add(r.seq);
          expandedOlder.push(r);
        }
      }
    }
  }

  const contextMessages = [
    ...expandedOlder.sort((a, b) => a.seq - b.seq),
    ...hotWindow.map(({ seq, role, content }) => ({ seq, role, content })),
  ].slice(-20); // Hard cap ≤ 20 turns

  return {
    contextMessages,
    relatedAssets: relatedAssets.map((a) => ({
      title: a.title,
      summary: a.summary,
      rejectedOptions: a.rejectedOptions,
    })),
    userHighlights: hlRows.map((h) => ({ msgSeq: h.msg_seq, quoteText: h.quote_text })),
    quotedMessage,
  };
}

/* ---------------- English Card 2.0 Compiler (One-Pass + Dedup Merge) ---------------- */
export async function compileEnglishCard(
  driver: SqlDriver,
  job: {
    userSeq: number;
    aiSeq: number;
    userText: string;
    aiText: string;
    prefilledCard?: EnglishCard2Data | null;
  },
  envSeed?: EnvSeed
): Promise<string> {
  const { data: ec, engine } = job.prefilledCard
    ? { data: job.prefilledCard, engine: 'one_pass' as const }
    : await generateEnglishCard2(
        driver,
        { userText: job.userText, aiText: job.aiText },
        envSeed
      );
  const ts = nowIso();
  const settings = await getSettings(driver, envSeed);

  // Deduplicate by headword (case-insensitive)
  const existingRows = await driver.all<AssetRow>(
    `SELECT * FROM assets WHERE type = 'english_card' ORDER BY updated_at DESC LIMIT 100`
  );
  const dup = existingRows.find((r) => {
    const d = safeJsonParse<{ englishCard?: { headword?: string } }>(r.data_json, {});
    const hw = (d.englishCard?.headword || r.title).toLowerCase();
    return hw && ec.headword && hw.includes(ec.headword.toLowerCase());
  });

  const mdLines = [
    `## 中文场景`,
    ec.scenarioZh,
    ``,
    `## 核心表达（${ec.register}${ec.phonetic ? ` · ${ec.phonetic}` : ''}）`,
    `- **${ec.expression}**`,
    ``,
    ec.collocations.length ? `## 高频搭配\n${ec.collocations.map((c) => `- ${c}`).join('\n')}\n` : '',
    ec.synonyms.length
      ? `## 同场景关联表达\n${ec.synonyms.map((s) => `- **${s.expr}**（${s.register}）${s.note ? `：${s.note}` : ''}`).join('\n')}\n`
      : '',
    ec.antonyms.length ? `## 反义对比\n- ${ec.antonyms.join(' / ')}\n` : '',
    ec.examples.length ? `## 例句\n${ec.examples.map((ex) => `- ${ex}`).join('\n')}\n` : '',
    ec.sceneTags.length ? `## 场景标签\n${ec.sceneTags.map((tg) => `#${tg}`).join(' ')}` : '',
  ]
    .filter((line) => line !== undefined)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  let assetId: string;
  let version = 1;
  let filePath: string;
  let op = 'created';

  if (dup) {
    assetId = dup.id;
    version = dup.version + 1;
    filePath = dup.file_path;
    op = 'merged';
    const nextBody = `${dup.body_md.trim()}\n\n---\n### 新场景补充 (v${version} · seq:${job.userSeq})\n- 场景：${ec.scenarioZh}\n- 表达：${ec.expression}`;
    await driver.run(
      `UPDATE assets SET body_md = ?, version = ?, updated_at = ? WHERE id = ?`,
      [nextBody, version, ts, assetId]
    );
    await syncFtsForAsset(driver, { id: assetId, title: dup.title, summary: dup.summary, body_md: nextBody, project: dup.project });
  } else {
    assetId = shortId('eng');
    const title = `${ec.headword}${ec.register ? `（${ec.register}）` : ''}`;
    filePath = buildFilePath('english_card', 'english', ec.headword, assetId);
    await driver.run(
      `INSERT INTO assets (id, type, value_tier, project, file_path, title, summary, body_md, data_json, rejected_options, status, version, sync_eligible, attachments, created_at, updated_at)
       VALUES (?, 'english_card', 'L1', 'english', ?, ?, ?, ?, ?, '[]', 'active', 1, 1, '[]', ?, ?)`,
      [assetId, filePath, title, ec.expression, mdLines, JSON.stringify({ englishCard: ec }), ts, ts]
    );
    await syncFtsForAsset(driver, { id: assetId, title, summary: ec.expression, body_md: mdLines, project: 'english' });
  }

  await driver.run('INSERT OR IGNORE INTO asset_sources (asset_id, msg_seq) VALUES (?, ?)', [assetId, job.userSeq]);
  await driver.run('INSERT OR IGNORE INTO asset_sources (asset_id, msg_seq) VALUES (?, ?)', [assetId, job.aiSeq]);

  const existingRev = await driver.get('SELECT asset_id FROM review_states WHERE asset_id = ?', [assetId]);
  if (!existingRev) {
    const cardInit = initFsrsCard(new Date(), settings.reviewHour);
    await driver.run(
      `INSERT INTO review_states (asset_id, front, back, collocations, fsrs_json, stability, difficulty, reps, lapses, due_at, last_grade, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)`,
      [
        assetId,
        ec.scenarioZh,
        ec.expression,
        ec.collocations.join(' / '),
        cardInit.fsrsJson,
        cardInit.stability,
        cardInit.difficulty,
        cardInit.reps,
        cardInit.lapses,
        cardInit.dueAt,
        ts,
      ]
    );
  }

  const syncSeq = await recordSyncEvent(driver, assetId, op);
  const hourStr = `${String(settings.reviewHour).padStart(2, '0')}:00`;
  await updateAiMessagePill(driver, job.aiSeq, {
    tier: 'L1',
    label: op === 'merged' ? `✓ 已合并英语词卡 v${version} · ${ec.headword}` : `✓ 英语词卡已存 · 今晚 ${hourStr} 复习`,
    assetId,
    filePath,
    version,
    engine,
  });

  broadcastSse('asset.updated', { assetId, syncSeq, op, valueTier: 'L1' });
  return assetId;
}

/* ---------------- On-Demand / Explicit Artifact Card Compiler (Default: 0-Token Local Algo) ---------------- */
export async function compileMessageOnDemand(
  driver: SqlDriver,
  opts: {
    userSeq: number;
    aiSeq: number;
    mode?: 'card' | 'handoff';
    useLlm?: boolean;
    envSeed?: EnvSeed;
  }
): Promise<{
  assetId: string;
  filePath: string;
  version: number;
  op: string;
  engine: 'llm' | 'local_algo' | 'local_fallback';
  similarity: number;
}> {
  const userRow = await driver.get<{ seq: number; content: string; attachments: string }>(
    'SELECT seq, content, attachments FROM raw_messages WHERE seq = ?',
    [opts.userSeq]
  );
  const aiRow = await driver.get<{ seq: number; content: string; attachments: string }>(
    'SELECT seq, content, attachments FROM raw_messages WHERE seq = ?',
    [opts.aiSeq]
  );
  const userText = userRow?.content || '';
  const aiText = aiRow?.content || '';
  const attachments: ChatAttachment[] = [
    ...safeJsonParse<ChatAttachment[]>(userRow?.attachments, []),
    ...safeJsonParse<ChatAttachment[]>(aiRow?.attachments, []),
  ];

  // Collect all ★ highlights tied to this conversation window (weighted for summary fidelity)
  const hlRows = await driver.all<{ quote_text: string }>(
    `SELECT quote_text FROM highlights WHERE msg_seq BETWEEN ? AND ? ORDER BY created_at DESC LIMIT 16`,
    [Math.max(1, opts.userSeq - 8), opts.aiSeq]
  );
  const highlights = Array.from(new Set(hlRows.map((h) => h.quote_text).filter(Boolean)));

  const candidateAssets = (
    await searchAssets(driver, { tiers: ['L1', 'L2'], limit: 40 })
  ).map((a) => ({
    id: a.id,
    type: a.type,
    title: a.title,
    project: a.project,
    summary: a.summary,
    rejectedOptions: a.rejectedOptions,
  }));

  let similarity = 0;
  let result;
  if (opts.useLlm) {
    const recentRows = await driver.all<{ seq: number; role: string; content: string }>(
      'SELECT seq, role, content FROM raw_messages WHERE seq <= ? ORDER BY seq DESC LIMIT 10',
      [opts.aiSeq]
    );
    result = await runDistillationLLM(
      driver,
      {
        recentMessages: recentRows.reverse(),
        candidateAssets: candidateAssets.slice(0, 6),
        userText,
        aiText,
        hasImage: attachments.some((a) => a.type === 'image'),
        mode: opts.mode,
        highlights,
      },
      opts.envSeed
    );
  } else {
    const local = extractCardLocally({
      userText,
      aiText,
      hasImage: attachments.some((a) => a.type === 'image'),
      mode: opts.mode,
      highlights,
      candidateAssets,
    });
    similarity = local.similarity;
    result = local;
  }

  const ts = nowIso();
  const type = result.assetType || 'living_doc';
  const project = slugify(result.project || 'general', 'general');
  const title = result.title || userText.slice(0, 22) || '新卡片';
  const summary = result.summary || aiText.slice(0, 80);

  let assetId = '';
  let filePath = '';
  let version = 1;
  let op = 'created';

  const targetRow =
    result.action === 'merge' && result.targetAssetId
      ? await driver.get<AssetRow>('SELECT * FROM assets WHERE id = ?', [result.targetAssetId])
      : undefined;

  if (targetRow) {
    assetId = targetRow.id;
    filePath = targetRow.file_path;
    version = targetRow.version + 1;
    op = 'merged';

    const prevRejected = safeJsonParse<string[]>(targetRow.rejected_options, []);
    const mergedRejected = Array.from(new Set([...prevRejected, ...result.rejectedOptions]));
    const prevAtts = safeJsonParse<ChatAttachment[]>(targetRow.attachments, []);
    const mergedAtts = [...prevAtts, ...attachments];
    const mergedBody = `${targetRow.body_md.trim()}\n\n---\n### 增量更新 (v${version} · seq:${opts.userSeq})\n${result.bodyMd.trim()}`;
    // Preserve existing data_json (including userNote and englishCard metadata) so AI merges never overwrite user edits
    const preservedDataJson = targetRow.data_json || '{}';

    await driver.run(
      `UPDATE assets SET summary = ?, body_md = ?, data_json = ?, rejected_options = ?, attachments = ?, version = ?, updated_at = ? WHERE id = ?`,
      [summary, mergedBody, preservedDataJson, JSON.stringify(mergedRejected), JSON.stringify(mergedAtts), version, ts, assetId]
    );
    await syncFtsForAsset(driver, { id: assetId, title: targetRow.title, summary, body_md: mergedBody, project: targetRow.project });
  } else {
    assetId = shortId(type === 'living_doc' ? 'doc' : 'card');
    filePath = buildFilePath(type, project, title, assetId);
    await driver.run(
      `INSERT INTO assets (id, type, value_tier, project, file_path, title, summary, body_md, data_json, rejected_options, status, version, sync_eligible, attachments, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, 'active', 1, 1, ?, ?, ?)`,
      [
        assetId,
        type,
        result.valueTier,
        project,
        filePath,
        title,
        summary,
        result.bodyMd.trim(),
        JSON.stringify(result.rejectedOptions),
        JSON.stringify(attachments),
        ts,
        ts,
      ]
    );
    await syncFtsForAsset(driver, { id: assetId, title, summary, body_md: result.bodyMd.trim(), project });
  }

  await driver.run('INSERT OR IGNORE INTO asset_sources (asset_id, msg_seq) VALUES (?, ?)', [assetId, opts.userSeq]);
  await driver.run('INSERT OR IGNORE INTO asset_sources (asset_id, msg_seq) VALUES (?, ?)', [assetId, opts.aiSeq]);

  for (const todoTitle of result.todos) {
    const cleaned = todoTitle.trim();
    if (!cleaned) continue;
    await driver.run(
      `INSERT INTO todos (id, kind, source_kind, title, asset_id, decision_id, done, created_at, updated_at)
       VALUES (?, 'task', 'ai', ?, ?, NULL, 0, ?, ?)`,
      [shortId('td'), cleaned, assetId, ts, ts]
    );
  }

  const syncSeq = await recordSyncEvent(driver, assetId, op);
  const shortName = filePath.split('/').pop();
  const isLocal = result.engine === 'local_algo';
  await updateAiMessagePill(driver, opts.aiSeq, {
    tier: result.valueTier,
    label:
      op === 'merged'
        ? isLocal
          ? `✓ 本地合并 · ${shortName} v${version}`
          : `✓ 已合并 · ${shortName} v${version}`
        : isLocal
          ? `✓ 本地算法成卡 · ${shortName}`
          : `✓ 已成卡 · ${shortName}`,
    assetId,
    filePath,
    version,
    engine: result.engine,
  });

  broadcastSse('asset.updated', { assetId, syncSeq, op, valueTier: result.valueTier });
  return { assetId, filePath, version, op, engine: result.engine, similarity };
}

/* ---------------- Optional On-Demand DeepSeek / LLM Refine for Existing Cards ---------------- */
export async function refineAssetWithLlm(
  driver: SqlDriver,
  assetId: string,
  envSeed?: EnvSeed
): Promise<{ asset: Awaited<ReturnType<typeof hydrateAsset>> | null; engine: 'llm' | 'local_algo' | 'local_fallback' }> {
  const row = await driver.get<AssetRow>('SELECT * FROM assets WHERE id = ?', [assetId]);
  if (!row) return { asset: null, engine: 'local_fallback' };

  const srcRows = await driver.all<{ msg_seq: number }>(
    'SELECT msg_seq FROM asset_sources WHERE asset_id = ? ORDER BY msg_seq ASC',
    [assetId]
  );
  const seqs = srcRows.map((s) => s.msg_seq);
  const recentMessages: Array<{ seq: number; role: string; content: string }> = [];
  if (seqs.length > 0) {
    const placeholders = seqs.map(() => '?').join(',');
    const msgs = await driver.all<{ seq: number; role: string; content: string }>(
      `SELECT seq, role, content FROM raw_messages WHERE seq IN (${placeholders}) ORDER BY seq ASC LIMIT 12`,
      seqs
    );
    recentMessages.push(...msgs);
  }

  const hlRows =
    seqs.length > 0
      ? await driver.all<{ quote_text: string }>(
          `SELECT quote_text FROM highlights WHERE msg_seq IN (${seqs.map(() => '?').join(',')}) ORDER BY created_at DESC LIMIT 12`,
          seqs
        )
      : [];
  const highlights = Array.from(new Set(hlRows.map((h) => h.quote_text).filter(Boolean)));

  const refined = await runDistillationLLM(
    driver,
    {
      recentMessages: recentMessages.length ? recentMessages : [{ seq: 0, role: 'user', content: row.title }],
      candidateAssets: [],
      userText: row.title,
      aiText: row.body_md,
      hasImage: false,
      mode: 'card',
      highlights,
    },
    envSeed
  );

  const ts = nowIso();
  const prevRejected = safeJsonParse<string[]>(row.rejected_options, []);
  const nextRejected = Array.from(new Set([...prevRejected, ...refined.rejectedOptions]));
  const nextVersion = row.version + 1;
  // Strictly preserve data_json (userNote & englishCard metadata)
  await driver.run(
    `UPDATE assets SET summary = ?, body_md = ?, rejected_options = ?, version = ?, updated_at = ? WHERE id = ?`,
    [refined.summary || row.summary, refined.bodyMd || row.body_md, JSON.stringify(nextRejected), nextVersion, ts, assetId]
  );
  await syncFtsForAsset(driver, {
    id: assetId,
    title: row.title,
    summary: refined.summary || row.summary,
    body_md: refined.bodyMd || row.body_md,
    project: row.project,
  });
  const syncSeq = await recordSyncEvent(driver, assetId, 'refined');
  const updated = await driver.get<AssetRow>('SELECT * FROM assets WHERE id = ?', [assetId]);
  broadcastSse('asset.updated', { assetId, syncSeq, op: 'refined' });
  return { asset: updated ? await hydrateAsset(driver, updated) : null, engine: refined.engine };
}
