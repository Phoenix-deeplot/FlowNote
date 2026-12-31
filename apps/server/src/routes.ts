// Pure Web-API Routes Factory (FlowNote v2 — Zero Node.js imports)
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import {
  MAX_TEXT_FILE_BYTES,
  MAX_UPLOAD_BYTES,
  SUPPORTED_AUDIO_EXTS,
  SUPPORTED_IMAGE_EXTS,
  deleteUpload,
  fileExt,
  hydrateAsset,
  isSupportedOfficeFile,
  isSupportedTextFile,
  listHighlights,
  listMcpLogs,
  listUploads,
  normalizeTextFileMime,
  nowIso,
  readUpload,
  readUploadText,
  recordSyncEvent,
  safeFileName,
  safeJsonParse,
  saveUpload,
  saveUploadText,
  searchAssets,
  sha256Hex,
  shortId,
  slugify,
  syncFtsForAsset,
  type AssetRow,
  type SqlDriver,
} from './db.ts';
import { parseDocxToMarkdown, parseXlsxToMarkdown } from './docParser.ts';
import {
  PROVIDER_PRESETS,
  getPublicSettings,
  getSettings,
  isModelSettingsLocked,
  stripPlatformModelPatch,
  updateSettings,
  verifyAdminPassword,
  type EnvSeed,
} from './settings.ts';
import {
  generateChatReply,
  generateImageFromPrompt,
  generateVisualOutline,
  isImageGenIntent,
  testProviderConnection,
  transcribeAudioBytes,
  type ChatAttachment,
} from './llm.ts';
import {
  buildSmartContext,
  compileEnglishCard,
  compileMessageOnDemand,
  refineAssetWithLlm,
} from './pipeline.ts';
import { gradeFsrsCard } from './fsrs.ts';
import { broadcastSse, sseClientCount, subscribeSse } from './sse.ts';
import { handleMcpRequest, type JsonRpcReq } from './mcp.ts';

function extFromMime(mime: string, fallback: string): string {
  const m = mime.toLowerCase();
  if (m.includes('png')) return '.png';
  if (m.includes('webp')) return '.webp';
  if (m.includes('gif')) return '.gif';
  if (m.includes('jpeg') || m.includes('jpg')) return '.jpg';
  if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return '.m4a';
  if (m.includes('ogg')) return '.ogg';
  if (m.includes('wav')) return '.wav';
  if (m.includes('webm')) return '.webm';
  return fallback;
}

type MessageRow = {
  seq: number;
  role: string;
  content: string;
  modalities: string;
  attachments: string;
  client_id: string | null;
  meta_json: string;
  created_at: string;
};

function hydrateMessageRow(row: MessageRow) {
  return {
    seq: row.seq,
    role: row.role,
    content: row.content,
    modalities: safeJsonParse<string[]>(row.modalities, ['text']),
    attachments: safeJsonParse<ChatAttachment[]>(row.attachments, []),
    clientId: row.client_id,
    meta: safeJsonParse<Record<string, unknown>>(row.meta_json, {}),
    createdAt: row.created_at,
  };
}

const settingsPatchSchema = z.object({
  chatBaseUrl: z.string().optional(),
  chatApiKey: z.string().optional(),
  chatModel: z.string().optional(),
  visionBaseUrl: z.string().optional(),
  visionApiKey: z.string().optional(),
  visionModel: z.string().optional(),
  distillModel: z.string().optional(),
  summaryBaseUrl: z.string().optional(),
  summaryApiKey: z.string().optional(),
  summaryModel: z.string().optional(),
  imageBaseUrl: z.string().optional(),
  imageApiKey: z.string().optional(),
  imageModel: z.string().optional(),
  voiceMode: z.enum(['auto', 'api', 'browser']).optional(),
  voiceLang: z.enum(['auto', 'zh', 'en', 'ja']).optional(),
  localAsrUrl: z.string().optional(),
  asrBaseUrl: z.string().optional(),
  asrApiKey: z.string().optional(),
  asrModel: z.string().optional(),
  autoEnglishCard: z.boolean().optional(),
  reviewHour: z.number().int().min(0).max(23).optional(),
  syncMode: z.enum(['realtime', 'interval', 'scheduled', 'manual']).optional(),
  syncIntervalMin: z.number().int().min(1).max(1440).optional(),
  syncHour: z.number().int().min(0).max(23).optional(),
  authToken: z.string().optional(),
  clearChatApiKey: z.boolean().optional(),
  clearVisionApiKey: z.boolean().optional(),
  clearSummaryApiKey: z.boolean().optional(),
  clearImageApiKey: z.boolean().optional(),
  clearAsrApiKey: z.boolean().optional(),
  clearAuthToken: z.boolean().optional(),
  authPassword: z.string().min(4).max(128).optional(),
  clearAuthPassword: z.boolean().optional(),
});

const PAIR_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const PAIR_TTL_SEC = 300;
const AUTH_RL_MAX_FAILS = 5;
const AUTH_RL_WINDOW_MS = 5 * 60 * 1000;

function getClientIp(c: Context): string {
  const cf = (c.req.header('cf-connecting-ip') || '').trim();
  if (cf) return cf;
  const xff = (c.req.header('x-forwarded-for') || '').split(',')[0]?.trim();
  if (xff) return xff;
  return 'local';
}

async function authRateKey(c: Context): Promise<string> {
  const ip = getClientIp(c);
  const hash = await sha256Hex(new TextEncoder().encode(ip), 16);
  return `auth_rl:${hash}`;
}

async function checkAuthRateLimit(
  driver: SqlDriver,
  c: Context
): Promise<{ allowed: true } | { allowed: false; retryAfterSec: number }> {
  const key = await authRateKey(c);
  const row = await driver.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]);
  if (!row) return { allowed: true };
  const state = safeJsonParse<{ fails?: number; resetAt?: number }>(row.value, {});
  const now = Date.now();
  if (!state.resetAt || now >= state.resetAt) return { allowed: true };
  if ((state.fails ?? 0) >= AUTH_RL_MAX_FAILS) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((state.resetAt - now) / 1000)) };
  }
  return { allowed: true };
}

async function recordAuthFailure(driver: SqlDriver, c: Context): Promise<void> {
  const key = await authRateKey(c);
  const row = await driver.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]);
  const now = Date.now();
  const prev = row ? safeJsonParse<{ fails?: number; resetAt?: number }>(row.value, {}) : {};
  const active = prev.resetAt && now < prev.resetAt;
  const next = {
    fails: active ? (prev.fails ?? 0) + 1 : 1,
    resetAt: active ? prev.resetAt : now + AUTH_RL_WINDOW_MS,
  };
  await driver.run(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, JSON.stringify(next), nowIso()]
  );
}

async function clearAuthFailure(driver: SqlDriver, c: Context): Promise<void> {
  const key = await authRateKey(c);
  await driver.run('DELETE FROM settings WHERE key = ?', [key]);
}

async function createPairingCode(driver: SqlDriver): Promise<{
  code: string;
  formattedCode: string;
  expiresAt: string;
  expiresInSec: number;
}> {
  const now = Date.now();
  // Prune expired pairing codes
  const existing = await driver.all<{ key: string; value: string }>(
    `SELECT key, value FROM settings WHERE key LIKE 'pair_code:%'`
  );
  for (const r of existing) {
    const parsed = safeJsonParse<{ expiresAt?: number }>(r.value, {});
    if (!parsed.expiresAt || now >= parsed.expiresAt) {
      await driver.run('DELETE FROM settings WHERE key = ?', [r.key]);
    }
  }
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = '';
  for (const b of bytes) code += PAIR_ALPHABET[b % PAIR_ALPHABET.length];
  const expiresAtMs = now + PAIR_TTL_SEC * 1000;
  await driver.run(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [`pair_code:${code}`, JSON.stringify({ createdAt: now, expiresAt: expiresAtMs }), nowIso()]
  );
  return {
    code,
    formattedCode: `${code.slice(0, 3)}-${code.slice(3)}`,
    expiresAt: new Date(expiresAtMs).toISOString(),
    expiresInSec: PAIR_TTL_SEC,
  };
}

function generateSecureToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return 'fn_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderSharePage(opts: {
  title: string;
  badge: string;
  subtitle?: string;
  bodyHtml: string;
  footerNote?: string;
}): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(opts.title)} · 流记 FlowNote</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px 16px 48px;
    background: linear-gradient(155deg, #eef6f1 0%, #f5f7f9 55%, #edf2f7 100%);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    color: #16202a;
    line-height: 1.7;
  }
  .wrap { max-width: 720px; margin: 0 auto; }
  .toolbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 14px;
    gap: 8px;
  }
  .brand { font-size: 13px; font-weight: 600; color: #2f6b4f; text-decoration: none; }
  .btns { display: flex; gap: 8px; }
  .btn {
    border: 1px solid #d5dfe8;
    background: #fff;
    color: #243342;
    font-size: 12px;
    padding: 6px 12px;
    border-radius: 999px;
    cursor: pointer;
    text-decoration: none;
  }
  .btn.primary { background: #1e6b4c; color: #fff; border-color: #1e6b4c; }
  .card {
    background: #fff;
    border: 1px solid #e2e8f0;
    border-radius: 18px;
    padding: 26px 24px;
    box-shadow: 0 12px 32px rgba(22, 32, 42, 0.06);
  }
  .badge {
    display: inline-block;
    font-size: 12px;
    font-weight: 600;
    padding: 3px 10px;
    border-radius: 999px;
    background: #e6f4ec;
    color: #1b6547;
    margin-bottom: 10px;
  }
  h1 { margin: 0 0 6px; font-size: 22px; line-height: 1.35; }
  .sub { font-size: 12px; color: #64748b; margin-bottom: 18px; }
  .content {
    white-space: pre-wrap;
    word-break: break-word;
    font-size: 15px;
    color: #1f2d3d;
  }
  .box {
    margin-top: 16px;
    padding: 12px 14px;
    border-radius: 12px;
    font-size: 14px;
  }
  .box.hl { background: #fff9e6; border: 1px solid #f4d378; }
  .box.note { background: #eff6ff; border: 1px solid #bfdbfe; }
  .box.rej { background: #fef2f2; border: 1px solid #fecaca; }
  .box-title { font-size: 12px; font-weight: 700; margin-bottom: 6px; color: #334155; }
  .eng-word { font-size: 24px; font-weight: 700; color: #0f4c36; }
  .eng-phon { font-size: 13px; color: #64748b; margin-bottom: 12px; }
  .tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .tag { font-size: 12px; padding: 2px 8px; border-radius: 999px; background: #f1f5f9; color: #475569; }
  .foot { margin-top: 20px; padding-top: 14px; border-top: 1px dashed #e2e8f0; font-size: 12px; color: #94a3b8; display: flex; justify-content: space-between; }
  ul { margin: 6px 0 0; padding-left: 18px; }
  @media print {
    body { background: #fff; padding: 0; }
    .toolbar { display: none; }
    .card { box-shadow: none; border: none; padding: 12px 0; }
  }
</style>
</head>
<body>
<div class="wrap">
  <div class="toolbar">
    <a class="brand" href="/">🌿 流记 · FlowNote</a>
    <div class="btns">
      <button class="btn" onclick="window.print()">🖨 打印 / 存为 PDF</button>
      <a class="btn primary" href="/">打开流记</a>
    </div>
  </div>
  <article class="card">
    <div class="badge">${escapeHtml(opts.badge)}</div>
    <h1>${escapeHtml(opts.title)}</h1>
    ${opts.subtitle ? `<div class="sub">${escapeHtml(opts.subtitle)}</div>` : ''}
    ${opts.bodyHtml}
    <div class="foot">
      <span>由「流记 · FlowNote」生成只读分享页</span>
      <span>${escapeHtml(opts.footerNote || '')}</span>
    </div>
  </article>
</div>
</body>
</html>`;
}

const sendMessageSchema = z.object({
  text: z.string().default(''),
  clientId: z.string().optional(),
  quoteSeq: z.number().int().positive().optional(),
  quoteText: z.string().max(1000).optional(),
  skill: z
    .object({
      id: z.string().max(40).optional(),
      label: z.string().max(30),
      prompt: z.string().max(2400),
      forceArtifact: z.boolean().optional(),
      forceEnglish: z.boolean().optional(),
    })
    .optional(),
  modalities: z.array(z.string()).optional(),
  attachments: z
    .array(
      z.object({
        type: z.enum(['image', 'audio', 'file']),
        url: z.string(),
        mime: z.string().optional(),
        durationMs: z.number().optional(),
        name: z.string().optional(),
      })
    )
    .optional(),
});

function runBackground(c: Context, promise: Promise<unknown>): void {
  const safe = promise.catch((err) => console.error('[bg]', err));
  try {
    const ctx = c.executionCtx;
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(safe);
    }
  } catch {
    // Node / Vercel runs detached in-process
  }
}

export function createApiApp(
  getDriver: (c: Context) => Promise<SqlDriver> | SqlDriver,
  getEnvSeed?: (c: Context) => EnvSeed
): Hono {
  const api = new Hono();
  const envOf = (c: Context): EnvSeed => (getEnvSeed ? getEnvSeed(c) : {});

  api.get('/health', async (c) => {
    const driver = await getDriver(c);
    const m = await driver.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM raw_messages');
    const a = await driver.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM assets WHERE status != ?', ['archived']);
    const u = await driver.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM uploads');
    const h = await driver.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM highlights');
    return c.json({
      ok: true,
      service: 'flownote',
      version: '2.9.4',
      messages: m?.cnt ?? 0,
      assets: a?.cnt ?? 0,
      uploads: u?.cnt ?? 0,
      highlights: h?.cnt ?? 0,
      sseClients: sseClientCount(),
    });
  });

  /* ---------------- Public Read-Only Share Pages ---------------- */
  api.get('/share/msg/:seq', async (c) => {
    const driver = await getDriver(c);
    const seq = Number(c.req.param('seq'));
    if (!Number.isFinite(seq) || seq <= 0) return c.text('Invalid message id', 400);
    const row = await driver.get<MessageRow>('SELECT * FROM raw_messages WHERE seq = ?', [seq]);
    if (!row) return c.html(renderSharePage({ title: '内容不存在', badge: '未找到', bodyHtml: '<p>该分享消息不存在或已被删除。</p>' }), 404);

    const hlRows = await driver.all<{ quote_text: string }>(
      'SELECT quote_text FROM highlights WHERE msg_seq = ? ORDER BY created_at ASC',
      [seq]
    );
    const roleLabel = row.role === 'user' ? '我的记录' : row.role === 'pc_agent' ? '电脑端回流' : 'AI 回答';
    const hlHtml = hlRows.length
      ? `<div class="box hl"><div class="box-title">★ 标记重点（${hlRows.length}）</div><ul>${hlRows
          .map((h) => `<li>${escapeHtml(h.quote_text)}</li>`)
          .join('')}</ul></div>`
      : '';
    const html = renderSharePage({
      title: `流记片段 #${row.seq}`,
      badge: roleLabel,
      subtitle: `记录时间：${row.created_at.slice(0, 16).replace('T', ' ')}`,
      bodyHtml: `<div class="content">${escapeHtml(row.content)}</div>${hlHtml}`,
      footerNote: `#${row.seq}`,
    });
    return c.html(html);
  });

  api.get('/share/card/:id', async (c) => {
    const driver = await getDriver(c);
    const row = await driver.get<AssetRow>('SELECT * FROM assets WHERE id = ?', [c.req.param('id')]);
    if (!row) return c.html(renderSharePage({ title: '卡片不存在', badge: '未找到', bodyHtml: '<p>该分享卡片不存在或已被删除。</p>' }), 404);

    const data = safeJsonParse<Record<string, unknown>>(row.data_json, {});
    const ec = data.englishCard as
      | {
          headword?: string;
          phonetic?: string;
          register?: string;
          scenarioZh?: string;
          expression?: string;
          collocations?: string[];
          synonyms?: Array<{ expr: string; register?: string; note?: string }>;
          antonyms?: string[];
          examples?: string[];
          sceneTags?: string[];
        }
      | undefined;
    const userNote = typeof data.userNote === 'string' ? data.userNote.trim() : '';
    const rejected = safeJsonParse<string[]>(row.rejected_options, []);

    let bodyHtml = '';
    if (ec) {
      bodyHtml += `<div class="eng-word">${escapeHtml(ec.headword || row.title)}</div>`;
      if (ec.phonetic || ec.register) {
        bodyHtml += `<div class="eng-phon">${escapeHtml([ec.phonetic, ec.register].filter(Boolean).join(' · '))}</div>`;
      }
      bodyHtml += `<div class="content"><strong>场景：</strong>${escapeHtml(ec.scenarioZh || '')}\n<strong>表达：</strong>${escapeHtml(ec.expression || '')}`;
      if (ec.collocations?.length) bodyHtml += `\n<strong>搭配：</strong>${escapeHtml(ec.collocations.join(' · '))}`;
      if (ec.antonyms?.length) bodyHtml += `\n<strong>反义：</strong>${escapeHtml(ec.antonyms.join(' / '))}`;
      bodyHtml += `</div>`;
      if (ec.synonyms?.length) {
        bodyHtml += `<div class="box"><div class="box-title">同场景关联表达</div><ul>${ec.synonyms
          .map((s) => `<li><b>${escapeHtml(s.expr)}</b>${s.register ? `（${escapeHtml(s.register)}）` : ''}${s.note ? `：${escapeHtml(s.note)}` : ''}</li>`)
          .join('')}</ul></div>`;
      }
      if (ec.examples?.length) {
        bodyHtml += `<div class="box"><div class="box-title">例句</div><ul>${ec.examples
          .map((ex) => `<li>${escapeHtml(ex)}</li>`)
          .join('')}</ul></div>`;
      }
      if (ec.sceneTags?.length) {
        bodyHtml += `<div class="tags">${ec.sceneTags.map((tg) => `<span class="tag">#${escapeHtml(tg)}</span>`).join('')}</div>`;
      }
    } else {
      bodyHtml += `<div class="content">${escapeHtml(row.body_md)}</div>`;
    }

    if (userNote) {
      bodyHtml += `<div class="box note"><div class="box-title">📝 个人笔记</div><div class="content">${escapeHtml(userNote)}</div></div>`;
    }
    if (rejected.length > 0) {
      bodyHtml += `<div class="box rej"><div class="box-title">✕ 已否决方案及原因</div><ul>${rejected
        .map((r) => `<li>${escapeHtml(r)}</li>`)
        .join('')}</ul></div>`;
    }

    const badge = row.type === 'english_card' ? '英语词卡 2.0' : `${row.value_tier} · v${row.version}`;
    return c.html(
      renderSharePage({
        title: row.title,
        badge,
        subtitle: `${row.file_path} · 更新于 ${row.updated_at.slice(0, 16).replace('T', ' ')}`,
        bodyHtml,
        footerNote: row.id,
      })
    );
  });

  api.get('/uploads/:name', async (c) => {
    const driver = await getDriver(c);
    const stored = await readUpload(driver, safeFileName(c.req.param('name')));
    if (!stored) return c.text('Not Found', 404);
    const copy = new Uint8Array(stored.bytes.byteLength);
    copy.set(stored.bytes);
    return new Response(copy.buffer, {
      status: 200,
      headers: {
        'Content-Type': stored.mime,
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  });

  api.use('/v1/*', async (c, next) => {
    if (
      c.req.path === '/v1/auth/status' ||
      c.req.path === '/v1/auth/login' ||
      c.req.path === '/v1/auth/pair/claim'
    ) {
      return next();
    }
    const driver = await getDriver(c);
    const s = await getSettings(driver, envOf(c));
    if (!s.authToken) return next();
    if (c.req.path === '/v1/stream/events' && (c.req.query('token') || '') === s.authToken) return next();
    if ((c.req.header('Authorization') || '') === `Bearer ${s.authToken}`) return next();
    return c.json({ error: 'Unauthorized' }, 401);
  });

  /* ---------------- Auth: Password Login & 5-Min One-Time Pairing ---------------- */
  api.get('/v1/auth/status', async (c) => {
    const driver = await getDriver(c);
    const env = envOf(c);
    const s = await getSettings(driver, env);
    return c.json({
      ok: true,
      version: '2.9.4',
      authTokenEnabled: s.authToken.length > 0,
      authPasswordEnabled: s.authPasswordHash.length > 0 || Boolean((env.ADMIN_PASSWORD || '').trim()),
    });
  });

  api.post('/v1/auth/login', async (c) => {
    const driver = await getDriver(c);
    const env = envOf(c);
    const rl = await checkAuthRateLimit(driver, c);
    if (!rl.allowed) {
      return c.json(
        { error: `尝试过于频繁，请 ${rl.retryAfterSec} 秒后再试`, retryAfterSec: rl.retryAfterSec },
        429
      );
    }
    const body = z.object({ password: z.string().min(1).max(128) }).parse(await c.req.json().catch(() => ({})));
    const s = await getSettings(driver, env);
    const hasPass = s.authPasswordHash.length > 0 || Boolean((env.ADMIN_PASSWORD || '').trim());
    if (!hasPass) {
      return c.json(
        { error: '服务端尚未设置登录密码，请先在后台设置或配置 ADMIN_PASSWORD 环境变量' },
        400
      );
    }
    const ok = await verifyAdminPassword(body.password, s, env);
    if (!ok) {
      await recordAuthFailure(driver, c);
      return c.json({ error: '登录密码错误' }, 401);
    }
    await clearAuthFailure(driver, c);
    let token = s.authToken;
    if (!token) {
      token = generateSecureToken();
      await updateSettings(driver, { authToken: token }, env);
    }
    return c.json({ ok: true, authToken: token, authTokenEnabled: true });
  });

  api.post('/v1/auth/pair/create', async (c) => {
    const driver = await getDriver(c);
    const env = envOf(c);
    const s = await getSettings(driver, env);
    const pair = await createPairingCode(driver);
    return c.json({ ok: true, ...pair, authTokenEnabled: s.authToken.length > 0 });
  });

  api.post('/v1/auth/pair/claim', async (c) => {
    const driver = await getDriver(c);
    const env = envOf(c);
    const rl = await checkAuthRateLimit(driver, c);
    if (!rl.allowed) {
      return c.json(
        { error: `尝试过于频繁，请 ${rl.retryAfterSec} 秒后再试`, retryAfterSec: rl.retryAfterSec },
        429
      );
    }
    const body = z.object({ code: z.string().min(4).max(16) }).parse(await c.req.json().catch(() => ({})));
    const norm = body.code.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const key = `pair_code:${norm}`;
    const row = await driver.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]);
    const parsed = row ? safeJsonParse<{ expiresAt?: number }>(row.value, {}) : null;
    if (!row || !parsed?.expiresAt || Date.now() > parsed.expiresAt) {
      if (row) await driver.run('DELETE FROM settings WHERE key = ?', [key]);
      await recordAuthFailure(driver, c);
      return c.json({ error: '配对码无效或已过期（5 分钟有效）' }, 401);
    }
    // Strictly one-time use
    await driver.run('DELETE FROM settings WHERE key = ?', [key]);
    await clearAuthFailure(driver, c);
    const s = await getSettings(driver, env);
    return c.json({ ok: true, authToken: s.authToken, authTokenEnabled: s.authToken.length > 0 });
  });

  /* ---------------- Settings ---------------- */
  api.get('/v1/settings', async (c) => {
    const driver = await getDriver(c);
    return c.json({ settings: await getPublicSettings(driver, envOf(c)), presets: PROVIDER_PRESETS });
  });

  api.put('/v1/settings', async (c) => {
    const driver = await getDriver(c);
    const parsed = settingsPatchSchema.parse(await c.req.json());
    const env = envOf(c);
    const body = isModelSettingsLocked(env) ? stripPlatformModelPatch(parsed) : parsed;
    return c.json({ settings: await updateSettings(driver, body, env) });
  });

  api.post('/v1/settings/test', async (c) => {
    const driver = await getDriver(c);
    return c.json(await testProviderConnection(driver, envOf(c)));
  });

  api.post('/v1/settings/generate-token', async (c) => {
    const driver = await getDriver(c);
    const env = envOf(c);
    if (isModelSettingsLocked(env)) {
      return c.json({ error: '多用户模式下全局令牌已锁定，请使用管理员后台或个人令牌' }, 403);
    }
    const authToken = generateSecureToken();
    const settings = await updateSettings(driver, { authToken }, env);
    return c.json({ ok: true, authToken, settings });
  });

  /* ---------------- Independent Uploads & Files ---------------- */
  api.get('/v1/uploads', async (c) => {
    const driver = await getDriver(c);
    return c.json({ files: await listUploads(driver, 100) });
  });

  api.get('/v1/uploads/:name/text', async (c) => {
    const driver = await getDriver(c);
    const name = safeFileName(c.req.param('name'));
    const text = await readUploadText(driver, name);
    return c.json({ name, text });
  });

  api.delete('/v1/uploads/:name', async (c) => {
    const driver = await getDriver(c);
    const ok = await deleteUpload(driver, c.req.param('name'));
    return ok ? c.json({ ok: true }) : c.json({ error: 'Not found' }, 404);
  });

  api.post('/v1/assets/upload', async (c) => {
    const driver = await getDriver(c);
    const form = await c.req.parseBody();
    const file = form['file'];
    if (!(file instanceof File)) return c.json({ error: '缺少 file 字段' }, 400);

    const rawExtractedText = typeof form['extractedText'] === 'string' ? form['extractedText'].trim() : '';
    const bytes = new Uint8Array(await file.arrayBuffer());
    const rawMime = (file.type || '').toLowerCase();
    const ext = fileExt(file.name) || extFromMime(rawMime, '');
    const isImage = rawMime.startsWith('image/') || SUPPORTED_IMAGE_EXTS.has(ext);
    const isAudio = !isImage && (rawMime.startsWith('audio/') || SUPPORTED_AUDIO_EXTS.has(ext));
    const isOffice = !isImage && !isAudio && isSupportedOfficeFile(file.name, rawMime);
    const isText = !isImage && !isAudio && !isOffice && isSupportedTextFile(file.name, rawMime);

    if (!isImage && !isAudio && !isOffice && !isText) {
      return c.json(
        {
          error:
            '暂不支持该文件格式。支持 .pdf / .docx / .xlsx / .md / .txt / .csv / .json / 代码 及图片。',
        },
        415
      );
    }

    if (isText) {
      if (bytes.length > MAX_TEXT_FILE_BYTES) {
        return c.json(
          { error: '文本/代码文件超过 500KB 上限（约 15 万字），请精简或分段后上传' },
          413
        );
      }
      // Reject disguised binary files containing null bytes in the sample header
      const sampleLen = Math.min(bytes.length, 4096);
      let nullCount = 0;
      for (let i = 0; i < sampleLen; i++) {
        if (bytes[i] === 0) nullCount++;
      }
      if (nullCount > 2) {
        return c.json(
          { error: '检测到二进制内容，无法作为文本文件直读，请确认是 UTF-8 文本或代码文件。' },
          415
        );
      }
    } else if (bytes.length > MAX_UPLOAD_BYTES) {
      return c.json(
        {
          error: isOffice
            ? '文档超过 2.5MB 上限，请精简后重试（大 PDF 请在客户端提取文字后自动转存 .md）'
            : '图片/语音超过 2.5MB 上限，请压缩后重试',
        },
        413
      );
    }

    const sha = await sha256Hex(bytes, 16);
    const finalExt = ext || extFromMime(rawMime, isText ? '.txt' : '.bin');
    const fileName = `${sha}${finalExt}`;

    let mime = rawMime || (isImage ? 'image/jpeg' : isAudio ? 'audio/webm' : 'application/octet-stream');
    if (isText) {
      mime = normalizeTextFileMime(file.name, rawMime);
    } else if (finalExt === '.pdf') {
      mime = 'application/pdf';
    } else if (finalExt === '.docx') {
      mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    } else if (finalExt === '.xlsx') {
      mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    }

    await saveUpload(driver, fileName, mime, bytes);

    let extractedChars = 0;
    if (isOffice) {
      try {
        let parsed = '';
        if (finalExt === '.docx') {
          parsed = await parseDocxToMarkdown(bytes);
        } else if (finalExt === '.xlsx') {
          parsed = await parseXlsxToMarkdown(bytes);
        } else if (finalExt === '.pdf' && rawExtractedText) {
          parsed = rawExtractedText;
        }
        if (parsed.trim()) {
          await saveUploadText(driver, fileName, parsed.trim());
          extractedChars = Math.min(parsed.trim().length, 80000);
        }
      } catch (err) {
        console.warn('[docParser]', fileName, err instanceof Error ? err.message : String(err));
      }
    }

    const type: 'image' | 'audio' | 'file' = isImage ? 'image' : isAudio ? 'audio' : 'file';
    broadcastSse('upload.created', { name: fileName, type });
    return c.json({
      url: `/uploads/${fileName}`,
      type,
      mime,
      name: file.name,
      size: bytes.length,
      ...(extractedChars > 0 ? { extractedChars } : {}),
    });
  });

  /* ---------------- Visual Outline Summarizer (Free Qwen / Light Model) ---------------- */
  api.post('/v1/export/outline', async (c) => {
    const driver = await getDriver(c);
    const body = z
      .object({
        title: z.string().max(120).default('主题'),
        body: z.string().min(1).max(12000),
        kind: z.enum(['mindmap', 'diagram']),
      })
      .parse(await c.req.json());
    const result = await generateVisualOutline(driver, body, envOf(c));
    return c.json({ ok: true, ...result });
  });

  /* ---------------- AI Image Generation ---------------- */
  api.post('/v1/images/generate', async (c) => {
    const driver = await getDriver(c);
    const { prompt } = z.object({ prompt: z.string().min(1).max(1200) }).parse(await c.req.json());
    const result = await generateImageFromPrompt(driver, prompt, envOf(c));
    if (!result.ok) {
      return c.json({ ok: false, error: result.reason }, 400);
    }
    broadcastSse('upload.created', { name: result.attachment.name || '', type: 'image' });
    return c.json({
      ok: true,
      attachment: result.attachment,
      model: result.model,
      revisedPrompt: result.revisedPrompt,
    });
  });

  api.post('/v1/voice/transcribe', async (c) => {
    const driver = await getDriver(c);
    const form = await c.req.parseBody();
    const audio = form['file'];
    const durationMs = Number(form['durationMs'] || 0) || 0;
    if (!(audio instanceof File)) return c.json({ error: '缺少 file 音频字段' }, 400);

    const bytes = new Uint8Array(await audio.arrayBuffer());
    if (bytes.length > MAX_UPLOAD_BYTES) {
      return c.json({ error: '语音文件过大，请控制在 60 秒以内' }, 413);
    }

    const ext = fileExt(audio.name) || extFromMime(audio.type, '.webm');
    const fileName = `voice-${Date.now()}-${shortId('a').slice(2)}${ext}`;
    const mime = audio.type || 'audio/webm';
    await saveUpload(driver, fileName, mime, bytes);

    const result = await transcribeAudioBytes(driver, fileName, bytes, mime, envOf(c));
    broadcastSse('upload.created', { name: fileName, type: 'audio' });
    return c.json({
      audioUrl: `/uploads/${fileName}`,
      mime,
      durationMs,
      text: result.text,
      engine: result.engine,
      latencyMs: result.latencyMs,
      message: result.message || '',
    });
  });

  /* ---------------- Stream Messages & One-Pass Flow ---------------- */
  api.get('/v1/stream/messages', async (c) => {
    const driver = await getDriver(c);
    const limit = Math.min(Math.max(Number(c.req.query('limit') || 100), 1), 200);
    const rows = await driver.all<MessageRow>(
      'SELECT * FROM raw_messages ORDER BY seq DESC LIMIT ?',
      [limit]
    );
    return c.json({ messages: rows.reverse().map(hydrateMessageRow) });
  });

  api.post('/v1/stream/messages', async (c) => {
    const driver = await getDriver(c);
    const envSeed = envOf(c);
    const settings = await getSettings(driver, envSeed);
    const body = sendMessageSchema.parse(await c.req.json());
    const text = body.text.trim();
    const attachments: ChatAttachment[] = body.attachments || [];
    if (!text && attachments.length === 0) {
      return c.json({ error: '消息内容和附件不能同时为空' }, 400);
    }

    if (body.clientId) {
      const existing = await driver.get<MessageRow>(
        'SELECT * FROM raw_messages WHERE client_id = ?',
        [body.clientId]
      );
      if (existing) {
        return c.json({ deduplicated: true, userMessage: hydrateMessageRow(existing), aiMessage: null });
      }
    }

    const modalities =
      body.modalities && body.modalities.length > 0
        ? body.modalities
        : Array.from(
            new Set([
              ...(text ? ['text'] : []),
              ...attachments.map((a) => (a.type === 'audio' ? 'voice' : a.type)),
            ])
          );

    const ts = nowIso();
    const firstFile = attachments.find((a) => a.type === 'file');
    const displayContent =
      text ||
      (attachments.some((a) => a.type === 'image')
        ? '（发送了一张图片）'
        : firstFile
          ? `（发送了文件：${firstFile.name || '文档'}）`
          : '（语音记录）');
    const trimmedQuoteText = body.quoteText?.trim() || '';
    const userMeta: Record<string, unknown> = {};
    if (body.quoteSeq) userMeta.quoteSeq = body.quoteSeq;
    if (trimmedQuoteText) userMeta.quoteText = trimmedQuoteText;
    if (body.skill) userMeta.skill = { id: body.skill.id, label: body.skill.label };

    const uRes = await driver.run(
      `INSERT INTO raw_messages (role, content, modalities, attachments, client_id, meta_json, created_at)
       VALUES ('user', ?, ?, ?, ?, ?, ?)`,
      [displayContent, JSON.stringify(modalities), JSON.stringify(attachments), body.clientId || null, JSON.stringify(userMeta), ts]
    );
    const userSeq = uRes.lastInsertRowid;

    // 10-Turn Hot Window + ★ Highlights + Quote Penetration + Lazy Expansion
    const ctx = await buildSmartContext(driver, userSeq, displayContent, body.quoteSeq);
    const effectiveQuote =
      trimmedQuoteText && body.quoteSeq
        ? { seq: body.quoteSeq, content: trimmedQuoteText, isPartial: true }
        : ctx.quotedMessage;

    let replyResult: {
      text: string;
      engine: 'llm' | 'local_fallback';
      model: string;
      flowMeta: { intent: 'chat' | 'english' | 'artifact' | 'idea'; suggest: 'none' | 'card' | 'handoff'; title: string; explicitArtifact: boolean };
      inlineEnglishCard?: Awaited<ReturnType<typeof generateChatReply>>['inlineEnglishCard'];
    };
    let aiAttachments: ChatAttachment[] = [];

    if (isImageGenIntent(displayContent)) {
      const imgRes = await generateImageFromPrompt(driver, displayContent, envSeed);
      if (imgRes.ok) {
        aiAttachments = [imgRes.attachment];
        broadcastSse('upload.created', { name: imgRes.attachment.name || '', type: 'image' });
        replyResult = {
          text: `已使用 **${imgRes.model}** 生成图片并存入「📎 附件文件」独立列表，点击图片可全屏预览或保存原图。`,
          engine: 'llm',
          model: imgRes.model,
          flowMeta: { intent: 'idea', suggest: 'card', title: displayContent.slice(0, 18), explicitArtifact: false },
        };
      } else {
        replyResult = {
          text: `🎨 ${imgRes.reason}\n\n> 小提示：如果是纯文本回答，你随时可以点「⋯ 更多 → 分享/导出」一键生成 **2× 高清长图 PNG、思维导图或 PDF**。`,
          engine: 'local_fallback',
          model: 'image-guide',
          flowMeta: { intent: 'chat', suggest: 'none', title: '', explicitArtifact: false },
        };
      }
    } else {
      try {
        replyResult = await generateChatReply(
          driver,
          {
            contextMessages: ctx.contextMessages,
            userText: displayContent,
            attachments,
            relatedAssets: ctx.relatedAssets,
            userHighlights: ctx.userHighlights,
            quotedMessage: effectiveQuote,
            skill: body.skill || null,
          },
          envSeed
        );
      } catch (err) {
        replyResult = {
          text: `⚠️ 调用模型接口失败：${err instanceof Error ? err.message : String(err)}\n\n原始记录已安全保存，请检查「设置」中的 API Key、Base URL 与模型名。`,
          engine: 'local_fallback',
          model: 'error-fallback',
          flowMeta: { intent: 'chat', suggest: 'none', title: '', explicitArtifact: false },
        };
      }
    }

    const fm = replyResult.flowMeta;
    const willAutoEnglish = fm.intent === 'english' && settings.autoEnglishCard;
    const willAutoArtifact = !willAutoEnglish && fm.explicitArtifact;

    let initialPill: Record<string, unknown> | undefined;
    if (willAutoEnglish) {
      initialPill = { tier: 'pending', label: '正在生成英语词卡 2.0…' };
    } else if (willAutoArtifact) {
      initialPill = { tier: 'pending', label: '正在按指令生成卡片…' };
    } else if (fm.suggest === 'card' || fm.suggest === 'handoff') {
      // Zero extra LLM cost: lightweight suggestion button, user decides whether to save!
      initialPill = {
        tier: 'suggest',
        suggestType: fm.suggest,
        label: fm.suggest === 'handoff' ? '💡 交给电脑' : '💡 存为卡片',
      };
    }

    const aiTs = nowIso();
    const aiMeta: Record<string, unknown> = {
      engine: replyResult.engine,
      model: replyResult.model,
      userSeq,
      ...(initialPill ? { pill: initialPill } : {}),
    };
    const aiModalities = aiAttachments.length > 0 ? ['text', 'image'] : ['text'];
    const aRes = await driver.run(
      `INSERT INTO raw_messages (role, content, modalities, attachments, client_id, meta_json, created_at)
       VALUES ('ai', ?, ?, ?, NULL, ?, ?)`,
      [replyResult.text, JSON.stringify(aiModalities), JSON.stringify(aiAttachments), JSON.stringify(aiMeta), aiTs]
    );
    const aiSeq = aRes.lastInsertRowid;

    // Trigger background compile ONLY for auto-English (One-Pass 0 extra call when inlineEnglishCard present!) or explicit artifact generation (0-Token local algo!)
    if (willAutoEnglish) {
      runBackground(
        c,
        compileEnglishCard(
          driver,
          {
            userSeq,
            aiSeq,
            userText: displayContent,
            aiText: replyResult.text,
            prefilledCard: replyResult.inlineEnglishCard,
          },
          envSeed
        )
      );
    } else if (willAutoArtifact) {
      runBackground(c, compileMessageOnDemand(driver, { userSeq, aiSeq, mode: 'card', useLlm: false, envSeed }));
    }

    return c.json({
      userMessage: {
        seq: userSeq,
        role: 'user',
        content: displayContent,
        modalities,
        attachments,
        clientId: body.clientId || null,
        meta: userMeta,
        createdAt: ts,
      },
      aiMessage: {
        seq: aiSeq,
        role: 'ai',
        content: replyResult.text,
        modalities: aiModalities,
        attachments: aiAttachments,
        clientId: null,
        meta: aiMeta,
        createdAt: aiTs,
      },
    });
  });

  // On-demand save: user clicks "存为卡片" / "交给电脑"
  api.post('/v1/stream/messages/:seq/save', async (c) => {
    const driver = await getDriver(c);
    const aiSeq = Number(c.req.param('seq'));
    const body = z
      .object({
        mode: z.enum(['card', 'handoff', 'english']).optional(),
        useLlm: z.boolean().optional(),
      })
      .parse(await c.req.json().catch(() => ({})));

    const aiRow = await driver.get<MessageRow>('SELECT * FROM raw_messages WHERE seq = ?', [aiSeq]);
    if (!aiRow) return c.json({ error: 'Message not found' }, 404);
    const aiMeta = safeJsonParse<Record<string, unknown>>(aiRow.meta_json, {});
    const userSeq =
      typeof aiMeta.userSeq === 'number'
        ? aiMeta.userSeq
        : (await driver.get<{ seq: number }>(
            `SELECT seq FROM raw_messages WHERE seq < ? AND role = 'user' ORDER BY seq DESC LIMIT 1`,
            [aiSeq]
          ))?.seq || aiSeq;

    if (body.mode === 'english') {
      const userRow = await driver.get<MessageRow>('SELECT * FROM raw_messages WHERE seq = ?', [userSeq]);
      const assetId = await compileEnglishCard(
        driver,
        { userSeq, aiSeq, userText: userRow?.content || '', aiText: aiRow.content },
        envOf(c)
      );
      return c.json({ ok: true, assetId });
    }

    const res = await compileMessageOnDemand(driver, {
      userSeq,
      aiSeq,
      mode: body.mode === 'handoff' ? 'handoff' : 'card',
      useLlm: Boolean(body.useLlm),
      envSeed: envOf(c),
    });
    return c.json({ ok: true, ...res });
  });

  /* ---------------- ★ Highlights (4-layer weighting) ---------------- */
  api.get('/v1/highlights', async (c) => {
    const driver = await getDriver(c);
    return c.json({ highlights: await listHighlights(driver, 50) });
  });

  api.post('/v1/stream/messages/:seq/highlight', async (c) => {
    const driver = await getDriver(c);
    const seq = Number(c.req.param('seq'));
    const body = z.object({ quoteText: z.string().optional() }).parse(await c.req.json().catch(() => ({})));
    const row = await driver.get<MessageRow>('SELECT * FROM raw_messages WHERE seq = ?', [seq]);
    if (!row) return c.json({ error: 'Message not found' }, 404);

    const quoteText = (body.quoteText || row.content).trim().slice(0, 500);
    const existingExact = await driver.get<{ id: string }>(
      'SELECT id FROM highlights WHERE msg_seq = ? AND quote_text = ?',
      [seq, quoteText]
    );
    if (!existingExact) {
      await driver.run(
        'INSERT INTO highlights (id, msg_seq, quote_text, weight, created_at) VALUES (?, ?, ?, 1.6, ?)',
        [shortId('hl'), seq, quoteText, nowIso()]
      );
    }

    const meta = safeJsonParse<Record<string, unknown>>(row.meta_json, {});
    const prevList = Array.isArray(meta.highlights)
      ? meta.highlights.map(String)
      : typeof meta.highlightQuote === 'string' && meta.highlightQuote.trim()
        ? [meta.highlightQuote.trim()]
        : [];
    const nextList = Array.from(new Set([...prevList, quoteText]));
    meta.highlighted = true;
    meta.highlights = nextList;
    meta.highlightQuote = nextList[nextList.length - 1];
    await driver.run('UPDATE raw_messages SET meta_json = ? WHERE seq = ?', [JSON.stringify(meta), seq]);
    broadcastSse('highlight.updated', { seq, highlighted: true, quoteText, highlights: nextList });
    return c.json({ ok: true, seq, highlighted: true, quoteText, highlights: nextList });
  });

  api.delete('/v1/stream/messages/:seq/highlight', async (c) => {
    const driver = await getDriver(c);
    const seq = Number(c.req.param('seq'));
    const quoteParam = c.req.query('quote')?.trim();
    const row = await driver.get<MessageRow>('SELECT * FROM raw_messages WHERE seq = ?', [seq]);
    if (!row) return c.json({ error: 'Message not found' }, 404);

    const meta = safeJsonParse<Record<string, unknown>>(row.meta_json, {});
    if (quoteParam) {
      await driver.run('DELETE FROM highlights WHERE msg_seq = ? AND quote_text = ?', [seq, quoteParam]);
      const prevList = Array.isArray(meta.highlights)
        ? meta.highlights.map(String)
        : typeof meta.highlightQuote === 'string'
          ? [meta.highlightQuote]
          : [];
      const nextList = prevList.filter((q) => q !== quoteParam);
      if (nextList.length > 0) {
        meta.highlighted = true;
        meta.highlights = nextList;
        meta.highlightQuote = nextList[nextList.length - 1];
      } else {
        delete meta.highlighted;
        delete meta.highlights;
        delete meta.highlightQuote;
      }
      await driver.run('UPDATE raw_messages SET meta_json = ? WHERE seq = ?', [JSON.stringify(meta), seq]);
      broadcastSse('highlight.updated', { seq, highlighted: nextList.length > 0, highlights: nextList });
      return c.json({ ok: true, seq, highlighted: nextList.length > 0, highlights: nextList });
    }

    await driver.run('DELETE FROM highlights WHERE msg_seq = ?', [seq]);
    delete meta.highlighted;
    delete meta.highlights;
    delete meta.highlightQuote;
    await driver.run('UPDATE raw_messages SET meta_json = ? WHERE seq = ?', [JSON.stringify(meta), seq]);
    broadcastSse('highlight.updated', { seq, highlighted: false, highlights: [] });
    return c.json({ ok: true, seq, highlighted: false, highlights: [] });
  });

  api.get('/v1/stream/events', (c) => {
    return streamSSE(c, async (stream) => {
      const send = (event: string, data: unknown) => {
        void stream.writeSSE({ event, data: JSON.stringify(data) });
      };
      const unsubscribe = subscribeSse(send);
      await stream.writeSSE({ event: 'connected', data: JSON.stringify({ ok: true, ts: nowIso() }) });

      const pingTimer = setInterval(() => {
        void stream.writeSSE({ event: 'ping', data: JSON.stringify({ ts: nowIso() }) });
      }, 20000);

      stream.onAbort(() => {
        clearInterval(pingTimer);
        unsubscribe();
      });

      await new Promise<void>((resolve) => {
        stream.onAbort(() => resolve());
      });
    });
  });

  /* ---------------- Assets / Cards Control ---------------- */
  api.get('/v1/assets', async (c) => {
    const driver = await getDriver(c);
    const tier = c.req.query('tier') || '';
    const project = c.req.query('project') || '';
    const includeArchived = c.req.query('archived') === '1';
    const limit = Number(c.req.query('limit') || 80);
    const tiers = tier === 'L1' || tier === 'L2' ? [tier] : ['L1', 'L2'];
    return c.json({
      assets: await searchAssets(driver, { tiers, project: project || undefined, limit, includeArchived }),
    });
  });

  api.get('/v1/assets/:id', async (c) => {
    const driver = await getDriver(c);
    const row = await driver.get<AssetRow>('SELECT * FROM assets WHERE id = ?', [c.req.param('id')]);
    if (!row) return c.json({ error: 'Not found' }, 404);
    return c.json({ asset: await hydrateAsset(driver, row) });
  });

  api.post('/v1/assets', async (c) => {
    const driver = await getDriver(c);
    const body = z
      .object({
        title: z.string().min(1).max(200),
        bodyMd: z.string().default(''),
        summary: z.string().max(1000).optional(),
        project: z.string().max(100).optional(),
        type: z.enum(['knowledge_card', 'living_doc', 'english_card', 'decision_log', 'artifact']).optional(),
        valueTier: z.enum(['L1', 'L2']).optional(),
        filePath: z.string().max(260).optional(),
        status: z.enum(['active', 'archived', 'done', 'ready_for_codex']).optional(),
        syncEligible: z.boolean().optional(),
        origin: z.enum(['mobile', 'pc', 'web', 'mcp']).optional(),
      })
      .parse(await c.req.json());

    const id = shortId('ast');
    const ts = nowIso();
    const title = body.title.trim();
    const bodyMd = body.bodyMd ?? '';
    const project = body.project?.trim() || 'general';
    const valueTier = body.valueTier || 'L1';
    const assetType = body.type || (valueTier === 'L2' ? 'living_doc' : 'knowledge_card');
    const status = body.status || 'active';
    const syncEligible = body.syncEligible === false ? 0 : 1;

    const rawParts = (body.filePath || '')
      .replace(/\\/g, '/')
      .split('/')
      .map((p) => p.trim())
      .filter((p) => p && p !== '.' && p !== '..');
    let filePath = '';
    if (rawParts.length > 0 && rawParts[0].toLowerCase() !== 'local') {
      filePath = rawParts.join('/');
      if (!filePath.toLowerCase().endsWith('.md')) filePath += '.md';
    } else {
      const folder = valueTier === 'L2' ? `projects/${slugify(project, 'general')}` : 'inbox';
      filePath = `${folder}/${slugify(title, 'note')}-${id.slice(-4)}.md`;
    }

    const firstMeaningfulLine = bodyMd
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0 && !l.startsWith('---'))
      ?.replace(/^#+\s*/, '')
      .slice(0, 140);
    const summary = body.summary?.trim() || firstMeaningfulLine || title;

    await driver.run(
      `INSERT INTO assets (
         id, type, value_tier, project, file_path, title, summary, body_md,
         data_json, rejected_options, status, version, sync_eligible, attachments,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}', '[]', ?, 1, ?, '[]', ?, ?)`,
      [id, assetType, valueTier, project, filePath, title, summary, bodyMd, status, syncEligible, ts, ts]
    );

    await syncFtsForAsset(driver, { id, title, summary, body_md: bodyMd, project });
    const op = body.origin === 'pc' ? 'pc.created' : 'created';
    await recordSyncEvent(driver, id, op);
    const created = await driver.get<AssetRow>('SELECT * FROM assets WHERE id = ?', [id]);
    broadcastSse('asset.updated', { assetId: id, op, origin: body.origin || 'web', version: 1 });
    return c.json({ ok: true, asset: created ? await hydrateAsset(driver, created) : null }, 201);
  });

  api.patch('/v1/assets/:id', async (c) => {
    const driver = await getDriver(c);
    const id = c.req.param('id');
    const body = z
      .object({
        title: z.string().min(1).max(200).optional(),
        summary: z.string().max(1000).optional(),
        bodyMd: z.string().optional(),
        project: z.string().max(100).optional(),
        status: z.enum(['active', 'archived', 'done', 'ready_for_codex']).optional(),
        syncEligible: z.boolean().optional(),
        rejectedOptions: z.array(z.string()).optional(),
        userNote: z.string().max(5000).optional(),
        expectedVersion: z.number().int().positive().optional(),
        origin: z.enum(['mobile', 'pc', 'web', 'mcp']).optional(),
        englishCard: z
          .object({
            headword: z.string().optional(),
            expression: z.string().optional(),
            scenarioZh: z.string().optional(),
            collocations: z.array(z.string()).optional(),
            sceneTags: z.array(z.string()).optional(),
          })
          .optional(),
      })
      .parse(await c.req.json());

    const row = await driver.get<AssetRow>('SELECT * FROM assets WHERE id = ?', [id]);
    if (!row) return c.json({ error: 'Not found' }, 404);

    if (body.expectedVersion !== undefined && row.version !== body.expectedVersion) {
      return c.json(
        {
          error: 'Version conflict',
          code: 'VERSION_CONFLICT',
          currentVersion: row.version,
          asset: await hydrateAsset(driver, row),
        },
        409
      );
    }

    const ts = nowIso();
    const nextTitle = body.title?.trim() ?? row.title;
    const nextSummary = body.summary?.trim() ?? row.summary;
    const nextBodyMd = body.bodyMd ?? row.body_md;
    const nextProject = body.project?.trim() || row.project;
    const nextStatus = body.status ?? row.status;
    const nextSync = body.syncEligible === undefined ? row.sync_eligible : body.syncEligible ? 1 : 0;
    const nextRejected =
      body.rejectedOptions !== undefined ? JSON.stringify(body.rejectedOptions) : row.rejected_options;

    const dataObj = safeJsonParse<Record<string, unknown>>(row.data_json, {});
    if (body.userNote !== undefined) {
      dataObj.userNote = body.userNote;
    }

    let englishUpdated = false;
    let nextFront = '';
    let nextBack = '';
    let nextColls = '';
    if (body.englishCard) {
      const prevEc = (dataObj.englishCard as Record<string, unknown> | undefined) || {};
      const mergedEc: Record<string, unknown> = {
        ...prevEc,
        ...(body.englishCard.headword !== undefined ? { headword: body.englishCard.headword } : {}),
        ...(body.englishCard.expression !== undefined ? { expression: body.englishCard.expression } : {}),
        ...(body.englishCard.scenarioZh !== undefined ? { scenarioZh: body.englishCard.scenarioZh } : {}),
        ...(body.englishCard.collocations !== undefined ? { collocations: body.englishCard.collocations } : {}),
        ...(body.englishCard.sceneTags !== undefined ? { sceneTags: body.englishCard.sceneTags } : {}),
      };
      if (body.englishCard.scenarioZh !== undefined) mergedEc.front = body.englishCard.scenarioZh;
      if (body.englishCard.expression !== undefined) mergedEc.back = body.englishCard.expression;
      dataObj.englishCard = mergedEc;
      englishUpdated = true;
      nextFront = String(mergedEc.scenarioZh || '');
      nextBack = String(mergedEc.expression || '');
      nextColls = Array.isArray(mergedEc.collocations) ? mergedEc.collocations.join(' / ') : '';
    }

    const contentChanged =
      body.title !== undefined ||
      body.summary !== undefined ||
      body.bodyMd !== undefined ||
      body.project !== undefined ||
      body.rejectedOptions !== undefined ||
      body.userNote !== undefined ||
      body.englishCard !== undefined;
    const nextVersion = contentChanged ? row.version + 1 : row.version;

    await driver.run(
      `UPDATE assets
       SET title = ?, summary = ?, body_md = ?, project = ?, status = ?, sync_eligible = ?, rejected_options = ?, data_json = ?, version = ?, updated_at = ?
       WHERE id = ?`,
      [
        nextTitle,
        nextSummary,
        nextBodyMd,
        nextProject,
        nextStatus,
        nextSync,
        nextRejected,
        JSON.stringify(dataObj),
        nextVersion,
        ts,
        id,
      ]
    );

    await syncFtsForAsset(driver, {
      id,
      title: nextTitle,
      summary: nextSummary,
      body_md: nextBodyMd + (typeof dataObj.userNote === 'string' && dataObj.userNote ? `\n${dataObj.userNote}` : ''),
      project: nextProject,
    });

    if (englishUpdated) {
      await driver.run(
        `UPDATE review_states SET front = ?, back = ?, collocations = ?, updated_at = ? WHERE asset_id = ?`,
        [nextFront, nextBack, nextColls, ts, id]
      );
    }

    const op = contentChanged ? (body.origin === 'pc' ? 'pc.edited' : 'edited') : `status.${nextStatus}`;
    await recordSyncEvent(driver, id, op);
    const updated = await driver.get<AssetRow>('SELECT * FROM assets WHERE id = ?', [id]);
    broadcastSse('asset.updated', { assetId: id, op, origin: body.origin || 'web', version: nextVersion });
    return c.json({ ok: true, asset: updated ? await hydrateAsset(driver, updated) : null });
  });

  api.post('/v1/assets/:id/refine', async (c) => {
    const driver = await getDriver(c);
    const id = c.req.param('id');
    const result = await refineAssetWithLlm(driver, id, envOf(c));
    if (!result.asset) return c.json({ error: 'Not found' }, 404);
    return c.json({ ok: true, asset: result.asset, engine: result.engine });
  });

  api.delete('/v1/assets/:id', async (c) => {
    const driver = await getDriver(c);
    const id = c.req.param('id');
    const row = await driver.get<AssetRow>('SELECT id FROM assets WHERE id = ?', [id]);
    if (!row) return c.json({ error: 'Not found' }, 404);

    await driver.run('DELETE FROM assets WHERE id = ?', [id]);
    await driver.run('DELETE FROM assets_fts WHERE asset_id = ?', [id]);
    await driver.run('DELETE FROM asset_sources WHERE asset_id = ?', [id]);
    await driver.run('DELETE FROM review_states WHERE asset_id = ?', [id]);
    await driver.run('UPDATE todos SET asset_id = NULL, updated_at = ? WHERE asset_id = ?', [nowIso(), id]);
    await recordSyncEvent(driver, id, 'deleted');
    broadcastSse('asset.updated', { assetId: id, op: 'deleted' });
    return c.json({ ok: true, id });
  });

  api.get('/v1/search', async (c) => {
    const driver = await getDriver(c);
    const q = c.req.query('q') || '';
    const tier = c.req.query('tier') || '';
    const tiers = tier === 'L1' || tier === 'L2' ? [tier] : ['L1', 'L2'];
    return c.json({ query: q, hits: await searchAssets(driver, { query: q, tiers, limit: 25 }) });
  });

  /* ---------------- Decisions ---------------- */
  api.post('/v1/decisions/:id/resolve', async (c) => {
    const driver = await getDriver(c);
    const decisionId = c.req.param('id');
    const { choice } = z.object({ choice: z.string() }).parse(await c.req.json());

    const msgRows = await driver.all<{ seq: number; meta_json: string; content: string }>(
      `SELECT seq, meta_json, content FROM raw_messages WHERE role = 'pc_agent' ORDER BY seq DESC LIMIT 100`
    );
    const targetMsg = msgRows.find((r) => safeJsonParse<Record<string, unknown>>(r.meta_json, {}).decisionId === decisionId);
    if (!targetMsg) return c.json({ error: 'Decision not found' }, 404);

    const meta = safeJsonParse<Record<string, unknown>>(targetMsg.meta_json, {});
    const decision = meta.decision as {
      id: string;
      title: string;
      options: Array<{ key: string; label: string }>;
      chosen: string | null;
    };
    if (!decision) return c.json({ error: 'Invalid decision payload' }, 400);

    decision.chosen = choice;
    meta.decision = decision;
    await driver.run('UPDATE raw_messages SET meta_json = ? WHERE seq = ?', [JSON.stringify(meta), targetMsg.seq]);

    const chosenOpt = decision.options.find((o) => o.key === choice);
    const rejectedOpts = decision.options.filter((o) => o.key !== choice);
    const ts = nowIso();
    const assetId = typeof meta.assetId === 'string' ? meta.assetId : '';
    let updatedAsset = null;

    if (assetId) {
      const row = await driver.get<AssetRow>('SELECT * FROM assets WHERE id = ?', [assetId]);
      if (row) {
        const prevRejected = safeJsonParse<string[]>(row.rejected_options, []);
        const nextRejected = Array.from(new Set([...prevRejected, ...rejectedOpts.map((o) => o.label)]));
        const nextVersion = row.version + 1;
        const nextBody = `${row.body_md.trim()}\n\n## ✅ 已确认决策（v${nextVersion} · ${ts.slice(0, 16)}）\n- 采用：${
          chosenOpt?.label || choice
        }\n${rejectedOpts.map((o) => `- 否决：${o.label}`).join('\n')}`;

        await driver.run(
          `UPDATE assets SET body_md = ?, rejected_options = ?, status = 'ready_for_codex', version = ?, updated_at = ? WHERE id = ?`,
          [nextBody, JSON.stringify(nextRejected), nextVersion, ts, assetId]
        );
        await syncFtsForAsset(driver, { id: assetId, title: row.title, summary: row.summary, body_md: nextBody, project: row.project });
        const syncSeq = await recordSyncEvent(driver, assetId, 'decision.confirmed');
        const reloaded = await driver.get<AssetRow>('SELECT * FROM assets WHERE id = ?', [assetId]);
        updatedAsset = reloaded ? await hydrateAsset(driver, reloaded) : null;
        broadcastSse('asset.updated', { assetId, syncSeq, op: 'decision.confirmed' });
      }
    }

    await driver.run('UPDATE todos SET done = 1, updated_at = ? WHERE decision_id = ?', [ts, decisionId]);
    broadcastSse('decision.resolved', { seq: targetMsg.seq, decisionId, choice, meta });
    return c.json({ ok: true, decisionId, choice, asset: updatedAsset });
  });

  /* ---------------- FSRS Review (Evening-Default) ---------------- */
  api.get('/v1/review/next', async (c) => {
    const driver = await getDriver(c);
    const settings = await getSettings(driver, envOf(c));
    const reviewHour = settings.reviewHour;
    const limit = Math.min(Math.max(Number(c.req.query('limit') || 20), 1), 50);
    const nowDate = new Date();
    const now = nowDate.toISOString();
    const endOfToday = new Date(nowDate.getTime());
    endOfToday.setHours(23, 59, 59, 999);
    const isEvening = nowDate.getHours() >= reviewHour;

    const tonightRows = await driver.all<{
      asset_id: string;
      front: string;
      back: string;
      collocations: string;
      stability: number;
      difficulty: number;
      reps: number;
      lapses: number;
      due_at: string;
      last_grade: string;
      title: string;
    }>(
      `SELECT r.*, a.title
       FROM review_states r
       JOIN assets a ON a.id = r.asset_id
       WHERE r.due_at <= ?
       ORDER BY r.due_at ASC
       LIMIT ?`,
      [endOfToday.toISOString(), limit]
    );

    const tonightCards = tonightRows.map((r) => ({
      assetId: r.asset_id,
      title: r.title,
      front: r.front,
      back: r.back,
      collocations: r.collocations,
      stability: r.stability,
      difficulty: r.difficulty,
      reps: r.reps,
      lapses: r.lapses,
      dueAt: r.due_at,
      lastGrade: r.last_grade,
    }));
    const dueCards = tonightCards.filter((card) => card.dueAt <= now);
    const totalRow = await driver.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM review_states');
    return c.json({ totalCards: totalRow?.cnt ?? 0, reviewHour, isEvening, dueCards, tonightCards });
  });

  api.post('/v1/review/:assetId', async (c) => {
    const driver = await getDriver(c);
    const settings = await getSettings(driver, envOf(c));
    const assetId = c.req.param('assetId');
    const { grade } = z.object({ grade: z.number().int().min(1).max(4) }).parse(await c.req.json());
    const row = await driver.get<{ fsrs_json: string }>(
      'SELECT fsrs_json FROM review_states WHERE asset_id = ?',
      [assetId]
    );
    if (!row) return c.json({ error: 'Review card not found' }, 404);

    const next = gradeFsrsCard(row.fsrs_json, grade, new Date(), settings.reviewHour);
    await driver.run(
      `UPDATE review_states
       SET fsrs_json = ?, stability = ?, difficulty = ?, reps = ?, lapses = ?, due_at = ?, last_grade = ?, updated_at = ?
       WHERE asset_id = ?`,
      [next.fsrsJson, next.stability, next.difficulty, next.reps, next.lapses, next.dueAt, next.gradeLabel, nowIso(), assetId]
    );
    await recordSyncEvent(driver, assetId, 'review.graded');
    return c.json({
      ok: true,
      assetId,
      gradeLabel: next.gradeLabel,
      stability: next.stability,
      dueAt: next.dueAt,
      scheduledDays: next.scheduledDays,
    });
  });

  /* ---------------- Todos (User Manual/Voice + AI + PC) ---------------- */
  api.get('/v1/todos', async (c) => {
    const driver = await getDriver(c);
    const rows = await driver.all<{
      id: string;
      kind: string;
      source_kind: string;
      title: string;
      asset_id: string | null;
      decision_id: string | null;
      done: number;
      created_at: string;
    }>('SELECT * FROM todos ORDER BY done ASC, created_at DESC LIMIT 100');
    return c.json({
      todos: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        sourceKind: r.source_kind || (r.kind === 'decision' ? 'pc' : 'ai'),
        title: r.title,
        assetId: r.asset_id,
        decisionId: r.decision_id,
        done: Boolean(r.done),
        createdAt: r.created_at,
      })),
    });
  });

  api.post('/v1/todos', async (c) => {
    const driver = await getDriver(c);
    const body = z
      .object({
        title: z.string().min(1).max(200),
        kind: z.enum(['task', 'decision']).optional(),
        sourceKind: z.enum(['user', 'ai', 'pc']).optional(),
      })
      .parse(await c.req.json());

    const id = shortId('td');
    const ts = nowIso();
    const kind = body.kind || 'task';
    const sourceKind = body.sourceKind || 'user';
    await driver.run(
      `INSERT INTO todos (id, kind, source_kind, title, asset_id, decision_id, done, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, NULL, 0, ?, ?)`,
      [id, kind, sourceKind, body.title.trim(), ts, ts]
    );
    await recordSyncEvent(driver, `todo:${id}`, 'todo.created');
    broadcastSse('todo.updated', { id, op: 'created' });
    return c.json({
      ok: true,
      todo: { id, kind, sourceKind, title: body.title.trim(), assetId: null, decisionId: null, done: false, createdAt: ts },
    });
  });

  api.patch('/v1/todos/:id', async (c) => {
    const driver = await getDriver(c);
    const id = c.req.param('id');
    const body = z
      .object({
        done: z.boolean().optional(),
        title: z.string().min(1).max(200).optional(),
      })
      .parse(await c.req.json());
    const existing = await driver.get<{
      id: string;
      kind: string;
      source_kind: string;
      title: string;
      asset_id: string | null;
      decision_id: string | null;
      done: number;
      created_at: string;
    }>('SELECT * FROM todos WHERE id = ?', [id]);
    if (!existing) return c.json({ error: 'Todo not found' }, 404);

    const nextTitle = body.title !== undefined ? body.title.trim() : existing.title;
    const nextDone = body.done !== undefined ? (body.done ? 1 : 0) : existing.done;
    await driver.run('UPDATE todos SET title = ?, done = ?, updated_at = ? WHERE id = ?', [
      nextTitle,
      nextDone,
      nowIso(),
      id,
    ]);
    await recordSyncEvent(driver, `todo:${id}`, 'todo.updated');
    broadcastSse('todo.updated', { id, op: 'updated', done: Boolean(nextDone) });
    return c.json({
      ok: true,
      todo: {
        id: existing.id,
        kind: existing.kind,
        sourceKind: existing.source_kind,
        title: nextTitle,
        assetId: existing.asset_id,
        decisionId: existing.decision_id,
        done: Boolean(nextDone),
        createdAt: existing.created_at,
      },
    });
  });

  api.delete('/v1/todos/:id', async (c) => {
    const driver = await getDriver(c);
    const id = c.req.param('id');
    const existing = await driver.get<{ id: string }>('SELECT id FROM todos WHERE id = ?', [id]);
    if (!existing) return c.json({ error: 'Todo not found' }, 404);
    await driver.run('DELETE FROM todos WHERE id = ?', [id]);
    await recordSyncEvent(driver, `todo:${id}`, 'todo.deleted');
    broadcastSse('todo.updated', { id, op: 'deleted' });
    return c.json({ ok: true, id });
  });

  /* ---------------- Sync Changes & MCP Logs ---------------- */
  api.get('/v1/changes', async (c) => {
    const driver = await getDriver(c);
    const since = Number(c.req.query('since') || 0);
    const evRows = await driver.all<{ seq: number; asset_id: string; op: string; created_at: string }>(
      'SELECT seq, asset_id, op, created_at FROM sync_events WHERE seq > ? ORDER BY seq ASC LIMIT 200',
      [since]
    );
    const latestRow = await driver.get<{ max_seq: number | null }>('SELECT MAX(seq) AS max_seq FROM sync_events');
    const ids = Array.from(new Set(evRows.map((e) => e.asset_id)));
    const assetIds = ids.filter((id) => !id.startsWith('todo:'));
    const todoChanged = evRows.some((e) => e.asset_id.startsWith('todo:'));
    const deletedAssetIds = Array.from(
      new Set(evRows.filter((e) => e.op === 'deleted' && !e.asset_id.startsWith('todo:')).map((e) => e.asset_id))
    );
    const assets = [];
    for (const id of assetIds) {
      const row = await driver.get<AssetRow>('SELECT * FROM assets WHERE id = ? AND sync_eligible = 1', [id]);
      if (row) assets.push(await hydrateAsset(driver, row));
    }
    return c.json({ since, latestSeq: latestRow?.max_seq ?? since, events: evRows, assets, todoChanged, deletedAssetIds });
  });

  api.get('/v1/mcp/logs', async (c) => {
    const driver = await getDriver(c);
    return c.json({ logs: await listMcpLogs(driver, 30) });
  });

  api.get('/v1/distill/logs', async (c) => {
    const driver = await getDriver(c);
    const rows = await driver.all<{
      id: string;
      msg_seq: number;
      episode_id: string | null;
      value_tier: string;
      asset_id: string | null;
      engine: string;
      steps_json: string;
      created_at: string;
    }>('SELECT * FROM distill_logs ORDER BY created_at DESC LIMIT 20');
    return c.json({
      logs: rows.map((r) => ({
        id: r.id,
        msgSeq: r.msg_seq,
        episodeId: r.episode_id,
        valueTier: r.value_tier,
        assetId: r.asset_id,
        engine: r.engine,
        steps: safeJsonParse<Array<Record<string, unknown>>>(r.steps_json, []),
        createdAt: r.created_at,
      })),
    });
  });

  /* ---------------- MCP Streamable HTTP Endpoint ---------------- */
  const isMcpAuthorized = (c: Context, authToken: string): boolean => {
    if (!authToken) return true;
    if ((c.req.header('Authorization') || '') === `Bearer ${authToken}`) return true;
    if ((c.req.query('token') || '') === authToken) return true;
    return false;
  };

  api.get('/mcp', async (c) => {
    const driver = await getDriver(c);
    const s = await getSettings(driver, envOf(c));
    if (!isMcpAuthorized(c, s.authToken)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    return c.json({
      ok: true,
      name: 'flownote-mcp',
      transport: 'streamable-http',
      tools: ['memory_search', 'asset_get', 'handoff_get', 'progress_report', 'capture'],
    });
  });

  api.post('/mcp', async (c) => {
    const driver = await getDriver(c);
    const s = await getSettings(driver, envOf(c));
    if (!isMcpAuthorized(c, s.authToken)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const payload = await c.req.json();
    if (Array.isArray(payload)) {
      const results = [];
      for (const item of payload) {
        const out = await handleMcpRequest(driver, item as JsonRpcReq);
        if (out !== null) results.push(out);
      }
      return c.json(results);
    }
    const res = await handleMcpRequest(driver, payload as JsonRpcReq);
    if (res === null) return c.body(null, 202);
    return c.json(res);
  });

  /* ---------------- Platform Super-Admin Plane (/admin & /admin/v1/*) ---------------- */
  const isAdminRequestAuthorized = (c: Context, authToken: string): boolean => {
    const cfEmail = (c.req.header('cf-access-authenticated-user-email') || '').trim();
    if (cfEmail) return true;
    if (!authToken) return true;
    if ((c.req.header('Authorization') || '') === `Bearer ${authToken}`) return true;
    return false;
  };

  api.get('/admin/v1/overview', async (c) => {
    const driver = await getDriver(c);
    const env = envOf(c);
    const s = await getSettings(driver, env);
    if (!isAdminRequestAuthorized(c, s.authToken)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const [m, a, u, t, h, ml] = await Promise.all([
      driver.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM raw_messages'),
      driver.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM assets WHERE status != ?', ['archived']),
      driver.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM uploads'),
      driver.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM todos'),
      driver.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM highlights'),
      driver.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM mcp_logs'),
    ]);
    return c.json({
      ok: true,
      service: 'flownote-admin',
      version: '2.9.4',
      adminEmail: (c.req.header('cf-access-authenticated-user-email') || '').trim(),
      lockModelSettings: isModelSettingsLocked(env),
      stats: {
        messages: m?.cnt ?? 0,
        assets: a?.cnt ?? 0,
        uploads: u?.cnt ?? 0,
        todos: t?.cnt ?? 0,
        highlights: h?.cnt ?? 0,
        mcpLogs: ml?.cnt ?? 0,
      },
      roadmap: {
        multiUser: 'reserved (migrations/0002_multi_user.sql)',
        billingAndByok: 'reserved (platform pool + user BYOK + token metering)',
        reservedEndpoints: ['/admin/v1/users', '/admin/v1/quotas', '/admin/v1/invites', '/admin/v1/billing'],
      },
    });
  });

  api.get('/admin/v1/models', async (c) => {
    const driver = await getDriver(c);
    const env = envOf(c);
    const s = await getSettings(driver, env);
    if (!isAdminRequestAuthorized(c, s.authToken)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    return c.json({
      settings: await getPublicSettings(driver, env),
      presets: PROVIDER_PRESETS,
      lockModelSettings: isModelSettingsLocked(env),
    });
  });

  api.put('/admin/v1/models', async (c) => {
    const driver = await getDriver(c);
    const env = envOf(c);
    const s = await getSettings(driver, env);
    if (!isAdminRequestAuthorized(c, s.authToken)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const body = settingsPatchSchema.parse(await c.req.json());
    return c.json({ settings: await updateSettings(driver, body, env) });
  });

  api.post('/admin/v1/models/test', async (c) => {
    const driver = await getDriver(c);
    const env = envOf(c);
    const s = await getSettings(driver, env);
    if (!isAdminRequestAuthorized(c, s.authToken)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    return c.json(await testProviderConnection(driver, env));
  });

  api.post('/admin/v1/auth-token/generate', async (c) => {
    const driver = await getDriver(c);
    const env = envOf(c);
    const s = await getSettings(driver, env);
    if (!isAdminRequestAuthorized(c, s.authToken)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const authToken = generateSecureToken();
    const settings = await updateSettings(driver, { authToken }, env);
    return c.json({ ok: true, authToken, settings });
  });

  api.post('/admin/v1/pair/create', async (c) => {
    const driver = await getDriver(c);
    const env = envOf(c);
    const s = await getSettings(driver, env);
    if (!isAdminRequestAuthorized(c, s.authToken)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const pair = await createPairingCode(driver);
    return c.json({ ok: true, ...pair, authTokenEnabled: s.authToken.length > 0 });
  });

  api.get('/admin', async (c) => {
    const driver = await getDriver(c);
    const env = envOf(c);
    const s = await getSettings(driver, env);
    if (!isAdminRequestAuthorized(c, s.authToken)) {
      return c.text('Unauthorized', 401);
    }
    const appHostRaw = (env.APP_HOST || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    const appHref = appHostRaw ? `https://${appHostRaw}` : '/';
    const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>FlowNote 站长运营后台</title>
<style>
  :root { color-scheme: light; --bg: #f5f5f4; --card: #ffffff; --ink: #18181b; --ink-2: #52525b; --ink-3: #8a8a93; --teal: #0f766e; --teal-bg: #f0fdfa; --border: rgba(24,24,27,0.08); }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--ink); line-height: 1.6; }
  .wrap { max-width: 960px; margin: 0 auto; padding: 32px 20px 60px; }
  .head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 24px; }
  .head h1 { margin: 0; font-size: 22px; letter-spacing: -0.02em; }
  .sub { font-size: 13px; color: var(--ink-2); }
  .pill { display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 999px; background: var(--teal-bg); color: var(--teal); font-size: 12px; font-weight: 600; border: 1px solid rgba(15,118,110,0.2); }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .stat { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 16px; }
  .stat .k { font-size: 12px; color: var(--ink-3); }
  .stat .v { font-size: 26px; font-weight: 700; margin-top: 2px; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 20px; margin-bottom: 16px; }
  .card h2 { margin: 0 0 10px; font-size: 16px; }
  .row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--border); font-size: 13.5px; }
  .row:last-child { border-bottom: none; }
  .btn { display: inline-flex; align-items: center; gap: 6px; padding: 9px 16px; border-radius: 999px; border: 1px solid rgba(24,24,27,0.14); background: var(--card); color: var(--ink); font-size: 13px; font-weight: 600; cursor: pointer; text-decoration: none; }
  .btn.primary { background: var(--ink); color: #fafafa; border-color: var(--ink); }
  .muted { color: var(--ink-3); font-size: 12.5px; }
  .roadmap { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
  .rm { border: 1px dashed rgba(24,24,27,0.18); border-radius: 12px; padding: 14px; background: #fafaf9; }
  .rm h3 { margin: 0 0 4px; font-size: 14px; }
  .rm p { margin: 0; font-size: 12.5px; color: var(--ink-2); }
  #testOut { margin-top: 10px; font-size: 13px; color: var(--teal); white-space: pre-wrap; }
</style>
</head>
<body>
<div class="wrap">
  <div class="head">
    <div>
      <h1>FlowNote 站长运营后台</h1>
      <div class="sub">私有管理面（<code>/admin/v1/*</code>）· 当前身份：<strong id="adminEmail">加载中…</strong></div>
    </div>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
      <span class="pill" id="lockPill">模型锁定：检查中</span>
      <a class="btn primary" href="${escapeHtml(appHref)}" target="_blank" rel="noreferrer">打开用户端 PWA</a>
    </div>
  </div>

  <div class="grid" id="statsGrid">
    <div class="stat"><div class="k">记录消息</div><div class="v" id="sMsg">-</div></div>
    <div class="stat"><div class="k">活跃卡片</div><div class="v" id="sAsset">-</div></div>
    <div class="stat"><div class="k">上传文件</div><div class="v" id="sUpload">-</div></div>
    <div class="stat"><div class="k">待办事项</div><div class="v" id="sTodo">-</div></div>
    <div class="stat"><div class="k">标记重点</div><div class="v" id="sHl">-</div></div>
    <div class="stat"><div class="k">MCP 调用</div><div class="v" id="sMcp">-</div></div>
  </div>

  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
      <h2 style="margin:0;">全局模型池状态</h2>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn" id="pairBtn" type="button">📱 生成手机配对码</button>
        <button class="btn" id="genTokBtn" type="button">一键生成 AUTH_TOKEN</button>
        <button class="btn" id="testBtn" type="button">测试模型连通性</button>
      </div>
    </div>
    <div id="modelRows"><div class="muted">加载中…</div></div>
    <div id="testOut"></div>
  </div>

  <div class="card">
    <h2>Phase 2 预留模块（开放注册与商业化）</h2>
    <div class="roadmap">
      <div class="rm"><h3>用户管理（/admin/v1/users）</h3><p>注册用户列表、封禁/启用、角色与数据隔离（migrations/0002_multi_user.sql）。</p></div>
      <div class="rm"><h3>邀请码与配额（/admin/v1/invites, /quotas）</h3><p>内测邀请码发放、每日免费额度、单用户并发与速率限制。</p></div>
      <div class="rm"><h3>Token 计费 &amp; 用户 BYOK（/admin/v1/billing）</h3><p>官方模型池按量计费，并支持用户填写自有 API Token 走个人配额。</p></div>
    </div>
  </div>
</div>
<script>
async function load() {
  try {
    const [ovRes, mRes] = await Promise.all([fetch('/admin/v1/overview'), fetch('/admin/v1/models')]);
    const ov = await ovRes.json();
    const md = await mRes.json();
    document.getElementById('adminEmail').textContent = ov.adminEmail || 'AUTH_TOKEN 模式';
    document.getElementById('lockPill').textContent = 'LOCK_MODEL_SETTINGS: ' + (ov.lockModelSettings ? '已锁定' : '未锁定（单人模式）');
    if (ov.stats) {
      document.getElementById('sMsg').textContent = ov.stats.messages;
      document.getElementById('sAsset').textContent = ov.stats.assets;
      document.getElementById('sUpload').textContent = ov.stats.uploads;
      document.getElementById('sTodo').textContent = ov.stats.todos;
      document.getElementById('sHl').textContent = ov.stats.highlights;
      document.getElementById('sMcp').textContent = ov.stats.mcpLogs;
    }
    const st = md.settings || {};
    const rows = [
      ['主对话模型', (st.chatModel || '未配置') + ' · ' + (st.hasChatApiKey ? st.chatApiKeyMasked : '无 Key')],
      ['视觉识图模型', (st.visionModel || '跟随主模型/未配置') + (st.hasVisionApiKey ? ' · ' + st.visionApiKeyMasked : '')],
      ['导图概括模型', (st.summaryModel || '跟随主模型/未配置') + (st.hasSummaryApiKey ? ' · ' + st.summaryApiKeyMasked : '')],
      ['生图模型', (st.imageModel || '未配置') + (st.hasImageApiKey ? ' · ' + st.imageApiKeyMasked : '')],
      ['语音转写模型', (st.asrModel || '未配置') + (st.hasAsrApiKey ? ' · ' + st.asrApiKeyMasked : '')],
      ['API 门禁 AUTH_TOKEN', st.authTokenEnabled ? '已启用' : '未启用（建议配置）'],
      ['个人登录密码（远方登录）', st.authPasswordEnabled ? '已设置' : '未设置（可选）'],
    ];
    document.getElementById('modelRows').innerHTML = rows.map(([k, v]) => '<div class="row"><span>' + k + '</span><strong>' + v + '</strong></div>').join('');
  } catch (e) {
    document.getElementById('modelRows').innerHTML = '<div class="muted">加载失败：' + String(e) + '</div>';
  }
}
document.getElementById('pairBtn').addEventListener('click', async () => {
  const out = document.getElementById('testOut');
  out.textContent = '正在生成 5 分钟一次性手机配对码…';
  try {
    const r = await fetch('/admin/v1/pair/create', { method: 'POST' });
    const d = await r.json();
    if (!r.ok || !d.code) {
      out.textContent = '生成失败：' + (d.error || r.status);
      return;
    }
    const apiBase = location.origin.replace('flownote-admin.', 'flownote-api.');
    const uri = 'flownote://pair?s=' + encodeURIComponent(apiBase) + '&c=' + d.code;
    out.textContent = '手机 6 位短码（5 分钟内有效，用完即毁）：' + d.formattedCode + '\\n配对口令：' + uri;
  } catch (e) {
    out.textContent = '生成失败：' + String(e);
  }
});
document.getElementById('genTokBtn').addEventListener('click', async () => {
  const out = document.getElementById('testOut');
  out.textContent = '正在生成并写入 AUTH_TOKEN…';
  try {
    const r = await fetch('/admin/v1/auth-token/generate', { method: 'POST' });
    const d = await r.json();
    if (!r.ok || !d.authToken) {
      out.textContent = '生成失败：' + (d.error || r.status);
      return;
    }
    out.textContent = '已生成并立即生效（请立刻保存到 App「偏好」与电脑 sync.config.json）：\\n\\n' + d.authToken;
    load();
  } catch (e) {
    out.textContent = '生成失败：' + String(e);
  }
});
document.getElementById('testBtn').addEventListener('click', async () => {
  const out = document.getElementById('testOut');
  out.textContent = '正在测试模型连通性…';
  try {
    const r = await fetch('/admin/v1/models/test', { method: 'POST' });
    const d = await r.json();
    out.textContent = JSON.stringify(d, null, 2);
  } catch (e) {
    out.textContent = '测试失败：' + String(e);
  }
});
load();
</script>
</body>
</html>`;
    return c.html(html);
  });

  return api;
}
