// Zero-dependency Local 0-Token Abstraction, TextRank & SimHash Merge Engine (Zero Node.js imports)

export type LocalExtractedCard = {
  topicSummary: string;
  valueTier: 'L1' | 'L2';
  gateReason: string;
  action: 'create' | 'merge';
  targetAssetId: string | null;
  similarity: number;
  assetType: 'living_doc' | 'knowledge_card' | 'task';
  project: string;
  title: string;
  summary: string;
  bodyMd: string;
  rejectedOptions: string[];
  todos: string[];
  engine: 'local_algo';
};

export type MergeCandidate = {
  id: string;
  type: string;
  title: string;
  project: string;
  summary: string;
};

/* ---------------- Tokenization, Jaccard & 64-bit SimHash ---------------- */
export function tokenizeBigrams(text: string): Set<string> {
  const tokens = new Set<string>();
  const cleaned = String(text || '')
    .toLowerCase()
    .replace(/[`*_#>\-|()[\]{}"'“”‘’.,!?;:，。！？；：、/\\]+/g, ' ');

  // ASCII / alphanumeric words
  const words = cleaned.match(/[a-z0-9]{2,}/g) || [];
  for (const w of words) tokens.add(w);

  // CJK 2-grams (with single-char fallback for very short CJK segments)
  const cjkChunks = cleaned.match(/[\u4e00-\u9fa5]+/g) || [];
  for (const chunk of cjkChunks) {
    if (chunk.length === 1) {
      tokens.add(chunk);
    } else {
      for (let i = 0; i < chunk.length - 1; i++) {
        tokens.add(chunk.slice(i, i + 2));
      }
    }
  }
  return tokens;
}

export function jaccardSim(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const t of small) {
    if (large.has(t)) inter++;
  }
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

// FNV-1a 64-bit hash for deterministic SimHash
function fnv1a64(str: string): bigint {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < str.length; i++) {
    hash ^= BigInt(str.charCodeAt(i));
    hash = (hash * prime) & mask;
  }
  return hash;
}

export function simHash64(tokens: Set<string>): bigint {
  if (tokens.size === 0) return 0n;
  const acc = new Array<number>(64).fill(0);
  for (const tok of tokens) {
    const h = fnv1a64(tok);
    for (let bit = 0; bit < 64; bit++) {
      if ((h & (1n << BigInt(bit))) !== 0n) acc[bit] += 1;
      else acc[bit] -= 1;
    }
  }
  let fp = 0n;
  for (let bit = 0; bit < 64; bit++) {
    if (acc[bit] > 0) fp |= 1n << BigInt(bit);
  }
  return fp;
}

export function hammingDistance64(a: bigint, b: bigint): number {
  let x = a ^ b;
  let dist = 0;
  while (x !== 0n) {
    x &= x - 1n;
    dist++;
  }
  return dist;
}

/* ---------------- Sentence Splitting & Weighted TextRank ---------------- */
export function splitSentences(text: string): string[] {
  const withoutCode = String(text || '').replace(/```[\s\S]*?```/g, ' ');
  const lines = withoutCode
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && l !== '---');

  const out: string[] = [];
  for (const line of lines) {
    // Strip leading list markers but keep heading markers detectable via original or cleaned form
    const clean = line.replace(/^(?:[-*•+]|\d+[.)、])\s+/, '').trim();
    if (/^#{1,4}\s+/.test(clean)) {
      const h = clean.replace(/^#{1,4}\s+/, '').trim();
      if (h.length >= 4) out.push(h);
      continue;
    }
    const parts = clean
      .split(/(?<=[。！？；!?])/)
      .map((p) => p.trim())
      .filter((p) => p.length >= 5);
    if (parts.length > 0) out.push(...parts);
    else if (clean.length >= 4) out.push(clean);
  }
  return Array.from(new Set(out)).slice(0, 40);
}

const KEY_CONCL_RE = /结论|决定|采用|最终|核心|原则|建议|方案|确定|关键|总结|策略|优先/;

export function rankKeySentences(text: string, highlights: string[], topK = 5): string[] {
  const sentences = splitSentences(text);
  if (sentences.length <= topK) return sentences;

  const n = sentences.length;
  const tokSets = sentences.map((s) => tokenizeBigrams(s));
  const weights: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const rowSums = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const sim = jaccardSim(tokSets[i], tokSets[j]);
      if (sim > 0.05) {
        weights[i][j] = sim;
        weights[j][i] = sim;
        rowSums[i] += sim;
        rowSums[j] += sim;
      }
    }
  }

  // 12 iterations of lightweight TextRank (damping = 0.85)
  const d = 0.85;
  let scores = new Array<number>(n).fill(1 / n);
  for (let iter = 0; iter < 12; iter++) {
    const next = new Array<number>(n).fill((1 - d) / n);
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let j = 0; j < n; j++) {
        if (i !== j && rowSums[j] > 0) {
          sum += (weights[j][i] / rowSums[j]) * scores[j];
        }
      }
      next[i] += d * sum;
    }
    scores = next;
  }

  // Apply domain priors
  const normHighlights = highlights.map((h) => h.trim()).filter((h) => h.length >= 2);
  const scored = sentences.map((s, idx) => {
    let boost = 1.0;
    if (normHighlights.some((h) => s.includes(h) || h.includes(s))) boost *= 3.0;
    if (KEY_CONCL_RE.test(s)) boost *= 1.8;
    if (/\*\*[^*]+\*\*/.test(s) || s.startsWith('**')) boost *= 1.5;
    return { s, idx, score: scores[idx] * boost };
  });

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .sort((a, b) => a.idx - b.idx)
    .map((x) => x.s.replace(/\*\*/g, '').trim());
}

/* ---------------- Rule Slot Extractors ---------------- */
export function extractRejectedOptions(text: string): string[] {
  const results = new Set<string>();
  const src = String(text || '');

  // Inline negative patterns
  const inlineRe = /(?:不要|不做|否决|放弃|排除|不采用|舍弃|避免)[^，。,；;\n]{2,36}/g;
  const matches = src.match(inlineRe) || [];
  for (const m of matches) {
    const clean = m.replace(/\*\*/g, '').trim();
    if (clean.length >= 4) results.add(clean);
  }

  // Items under a "否决 / 放弃" section heading
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  let inRejSection = false;
  for (const raw of lines) {
    const t = raw.trim();
    if (/^#{1,4}\s+/.test(t)) {
      inRejSection = /否决|放弃|不采用|排除/.test(t);
      continue;
    }
    if (inRejSection && /^[-*•+]\s+/.test(t)) {
      const item = t.replace(/^[-*•+]\s+/, '').replace(/\*\*/g, '').trim();
      if (item && item !== '暂无' && item.length >= 2) results.add(item);
    }
  }

  return Array.from(results).slice(0, 6);
}

export function extractTodos(text: string, mode?: 'card' | 'handoff', fallbackTitle = ''): string[] {
  const results = new Set<string>();
  const re = /(?:下一步|TODO|待办|需要做|明天|今晚|交给电脑|待验证|去核实)[:：]?\s*([^\n。；;]{3,50})/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(String(text || ''))) !== null) {
    const clean = m[1].replace(/\*\*/g, '').trim();
    if (clean.length >= 3 && !/^暂无|^无$/.test(clean)) results.add(clean);
  }
  const out = Array.from(results).slice(0, 3);
  if (out.length === 0 && mode === 'handoff' && fallbackTitle) {
    out.push(`电脑执行：${fallbackTitle.slice(0, 26)}`);
  }
  return out;
}

export function detectProject(text: string): string {
  const t = String(text || '').toLowerCase();
  if (/seo|关键词|长尾词|收录|外链|serp/.test(t)) return 'seo-tools';
  if (/咖啡|品牌|定价|市场|竞品|营销|渠道|商业模式|消费/.test(t)) return 'brand-research';
  if (/产品|原型|交互|ui|ux|需求|留存|转化|用户增长/.test(t)) return 'product-design';
  if (/架构|数据库|api|接口|worker|部署|代码|脚本|算法|mcp|sql/.test(t)) return 'dev-arch';
  return 'general';
}

export function findBestMergeCandidate(
  combinedText: string,
  project: string,
  candidates: MergeCandidate[]
): { targetAssetId: string | null; similarity: number } {
  const qTokens = tokenizeBigrams(combinedText);
  const qHash = simHash64(qTokens);

  let bestId: string | null = null;
  let bestScore = 0;

  for (const c of candidates) {
    if (c.type === 'english_card') continue;
    const cTokens = tokenizeBigrams(`${c.title} ${c.summary} ${c.project}`);
    const jSim = jaccardSim(qTokens, cTokens);
    const hSim = (64 - hammingDistance64(qHash, simHash64(cTokens))) / 64;
    const score = 0.65 * jSim + 0.35 * hSim;

    if (score > bestScore) {
      bestScore = score;
      bestId = c.id;
    }
  }

  const bestCandidate = candidates.find((c) => c.id === bestId);
  const sameNonGeneralProject = Boolean(
    bestCandidate && project !== 'general' && bestCandidate.project === project
  );

  if (bestId && (bestScore >= 0.42 || (sameNonGeneralProject && bestScore >= 0.26))) {
    return { targetAssetId: bestId, similarity: Number(bestScore.toFixed(3)) };
  }
  return { targetAssetId: null, similarity: Number(bestScore.toFixed(3)) };
}

/* ---------------- Title Helper & Full Local Compiler ---------------- */
function pickTitle(userText: string, keySentences: string[], project: string): string {
  const cleanedUser = userText
    .replace(/^(?:帮我|请)?(?:存成卡片|存为卡片|保存为文档|保存成文档|定稿入库|生成卡片并保存|交给电脑执行|整理一下|总结一下)[:：，,\s]*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleanedUser.length >= 4 ? cleanedUser : keySentences[0] || userText || '新笔记';
  const short = base.length > 22 ? base.slice(0, 22) : base;
  if (project === 'seo-tools' && !short.toLowerCase().includes('seo')) return `SEO · ${short.slice(0, 18)}`;
  return short;
}

export function extractCardLocally(params: {
  userText: string;
  aiText: string;
  hasImage: boolean;
  mode?: 'card' | 'handoff';
  highlights: string[];
  candidateAssets: MergeCandidate[];
}): LocalExtractedCard {
  const combined = `${params.userText}\n${params.aiText}`;
  const project = detectProject(combined);
  const keySentences = rankKeySentences(combined, params.highlights, 5);
  const rejectedOptions = extractRejectedOptions(combined);
  const title = pickTitle(params.userText, keySentences, project);
  const todos = extractTodos(combined, params.mode, title);

  const merge = findBestMergeCandidate(combined, project, params.candidateAssets);
  const summarySource = params.highlights[0] || keySentences[0] || params.userText || params.aiText;
  const summary = summarySource.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 88);

  const sections: string[] = [];
  sections.push(
    `## 核心结论\n${
      keySentences.length > 0
        ? keySentences.slice(0, 3).map((s) => `- ${s}`).join('\n')
        : `- ${summary}`
    }`
  );

  if (params.highlights.length > 0) {
    sections.push(`## ★ 用户标重点（高权重保真）\n${params.highlights.map((h) => `- ${h}`).join('\n')}`);
  }

  const cleanAi = params.aiText.trim();
  if (cleanAi) {
    sections.push(`## 内容要点\n${cleanAi.slice(0, 2400)}`);
  }

  sections.push(
    `## 被否决方案及原因\n${
      rejectedOptions.length > 0 ? rejectedOptions.map((r) => `- ${r}`).join('\n') : '- 暂无'
    }`
  );

  if (todos.length > 0) {
    sections.push(`## 下一步\n${todos.map((t) => `- [ ] ${t}`).join('\n')}`);
  }

  const isL2 = params.mode === 'handoff' || rejectedOptions.length > 0 || todos.length > 0 || project !== 'general';

  return {
    topicSummary: title.slice(0, 18),
    valueTier: isL2 ? 'L2' : 'L1',
    gateReason:
      merge.targetAssetId
        ? `本地算法 0-Token 归并（相似度 ${(merge.similarity * 100).toFixed(0)}%）`
        : '本地 TextRank + 规则槽位抽取（0 Token）',
    action: merge.targetAssetId ? 'merge' : 'create',
    targetAssetId: merge.targetAssetId,
    similarity: merge.similarity,
    assetType: isL2 ? 'living_doc' : 'knowledge_card',
    project,
    title,
    summary,
    bodyMd: sections.join('\n\n'),
    rejectedOptions,
    todos,
    engine: 'local_algo',
  };
}
