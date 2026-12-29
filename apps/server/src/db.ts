// Pure Web-standard SQL abstraction & helpers (Zero Node.js imports — runs on Node, Cloudflare D1, and Vercel)

export type SqlDriver = {
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  run(sql: string, params?: unknown[]): Promise<{ lastInsertRowid: number }>;
};

export const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS raw_messages (
    seq          INTEGER PRIMARY KEY AUTOINCREMENT,
    role         TEXT NOT NULL,
    content      TEXT NOT NULL,
    modalities   TEXT NOT NULL DEFAULT '[]',
    attachments  TEXT NOT NULL DEFAULT '[]',
    client_id    TEXT UNIQUE,
    meta_json    TEXT NOT NULL DEFAULT '{}',
    created_at   TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS episodes (
    id             TEXT PRIMARY KEY,
    msg_seqs       TEXT NOT NULL,
    topic_summary  TEXT NOT NULL,
    value_tier     TEXT NOT NULL,
    gate_reason    TEXT NOT NULL,
    created_at     TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS assets (
    id               TEXT PRIMARY KEY,
    type             TEXT NOT NULL,
    value_tier       TEXT NOT NULL,
    project          TEXT NOT NULL DEFAULT 'general',
    file_path        TEXT NOT NULL,
    title            TEXT NOT NULL,
    summary          TEXT NOT NULL,
    body_md          TEXT NOT NULL,
    data_json        TEXT NOT NULL DEFAULT '{}',
    rejected_options TEXT NOT NULL DEFAULT '[]',
    status           TEXT NOT NULL DEFAULT 'active',
    version          INTEGER NOT NULL DEFAULT 1,
    sync_eligible    INTEGER NOT NULL DEFAULT 1,
    attachments      TEXT NOT NULL DEFAULT '[]',
    created_at       TEXT NOT NULL,
    updated_at       TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS asset_sources (
    asset_id TEXT NOT NULL,
    msg_seq  INTEGER NOT NULL,
    PRIMARY KEY (asset_id, msg_seq)
  )`,
  `CREATE TABLE IF NOT EXISTS review_states (
    asset_id       TEXT PRIMARY KEY,
    front          TEXT NOT NULL,
    back           TEXT NOT NULL,
    collocations   TEXT NOT NULL DEFAULT '',
    fsrs_json      TEXT NOT NULL,
    stability      REAL NOT NULL DEFAULT 0,
    difficulty     REAL NOT NULL DEFAULT 0,
    reps           INTEGER NOT NULL DEFAULT 0,
    lapses         INTEGER NOT NULL DEFAULT 0,
    due_at         TEXT NOT NULL,
    last_grade     TEXT NOT NULL DEFAULT '',
    updated_at     TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS todos (
    id          TEXT PRIMARY KEY,
    kind        TEXT NOT NULL DEFAULT 'task',
    source_kind TEXT NOT NULL DEFAULT 'ai',
    title       TEXT NOT NULL,
    asset_id    TEXT,
    decision_id TEXT,
    done        INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS highlights (
    id         TEXT PRIMARY KEY,
    msg_seq    INTEGER NOT NULL,
    quote_text TEXT NOT NULL,
    weight     REAL NOT NULL DEFAULT 1.6,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS mcp_logs (
    id          TEXT PRIMARY KEY,
    tool_name   TEXT NOT NULL,
    direction   TEXT NOT NULL DEFAULT 'in',
    status      TEXT NOT NULL,
    summary     TEXT NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sync_events (
    seq        INTEGER PRIMARY KEY AUTOINCREMENT,
    asset_id   TEXT NOT NULL,
    op         TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS distill_logs (
    id         TEXT PRIMARY KEY,
    msg_seq    INTEGER NOT NULL,
    episode_id TEXT,
    value_tier TEXT NOT NULL,
    asset_id   TEXT,
    engine     TEXT NOT NULL,
    steps_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS uploads (
    name       TEXT PRIMARY KEY,
    mime       TEXT NOT NULL,
    data_b64   TEXT NOT NULL,
    size       INTEGER NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS upload_texts (
    upload_name  TEXT PRIMARY KEY,
    text_content TEXT NOT NULL,
    updated_at   TEXT NOT NULL
  )`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS assets_fts USING fts5(
    asset_id UNINDEXED,
    title,
    summary,
    body_md,
    project
  )`,
];

export async function initSchema(driver: SqlDriver): Promise<void> {
  for (const stmt of SCHEMA_STATEMENTS) {
    await driver.run(stmt);
  }
  // Smooth migration for existing local SQLite databases missing todos.source_kind
  try {
    await driver.run(`ALTER TABLE todos ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'ai'`);
  } catch {
    // Column already exists
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function shortId(prefix: string): string {
  const raw = crypto.randomUUID().replace(/-/g, '').slice(0, 8);
  return `${prefix}_${raw}`;
}

export async function sha256Hex(bytes: Uint8Array, length = 16): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  const arr = new Uint8Array(digest);
  let hex = '';
  for (const b of arr) hex += b.toString(16).padStart(2, '0');
  return hex.slice(0, length);
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function safeFileName(name: string): string {
  const norm = name.replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

export function fileExt(name: string): string {
  const base = safeFileName(name);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot).toLowerCase() : '';
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export const MAX_UPLOAD_BYTES = 2621440; // ~2.5 MB (safe for SQLite / D1 inline blobs & 1024px AI images)
export const MAX_TEXT_FILE_BYTES = 512 * 1024; // 500 KB (safe for UTF-8 LLM context injection)

export const SUPPORTED_TEXT_FILE_EXTS = new Set([
  '.md', '.markdown', '.txt', '.csv', '.tsv', '.json', '.jsonl',
  '.yaml', '.yml', '.xml', '.log', '.ini', '.toml', '.sql',
  '.html', '.htm', '.css',
  '.py', '.js', '.jsx', '.ts', '.tsx', '.java', '.go', '.rs',
  '.c', '.cpp', '.h', '.hpp', '.sh', '.ps1', '.vue', '.svelte',
]);

export const SUPPORTED_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

export const SUPPORTED_AUDIO_EXTS = new Set(['.webm', '.m4a', '.mp4', '.ogg', '.wav', '.mp3', '.aac']);

export const SUPPORTED_OFFICE_EXTS = new Set(['.pdf', '.docx', '.xlsx']);

export function isSupportedOfficeFile(name: string, mime = ''): boolean {
  const ext = fileExt(name);
  if (ext && SUPPORTED_OFFICE_EXTS.has(ext)) return true;
  const m = mime.toLowerCase().split(';')[0].trim();
  return (
    m === 'application/pdf' ||
    m === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    m === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
}

export function isSupportedTextFile(name: string, mime = ''): boolean {
  const ext = fileExt(name);
  if (ext && SUPPORTED_TEXT_FILE_EXTS.has(ext)) return true;
  const m = mime.toLowerCase().split(';')[0].trim();
  if (!m) return false;
  if (m.startsWith('text/')) return true;
  return (
    m === 'application/json' ||
    m === 'application/xml' ||
    m === 'application/yaml' ||
    m === 'application/x-yaml' ||
    m === 'application/javascript' ||
    m === 'application/x-javascript'
  );
}

export function normalizeTextFileMime(name: string, rawMime = ''): string {
  const ext = fileExt(name);
  if (ext === '.md' || ext === '.markdown') return 'text/markdown; charset=utf-8';
  if (ext === '.json' || ext === '.jsonl') return 'application/json; charset=utf-8';
  if (ext === '.csv') return 'text/csv; charset=utf-8';
  if (ext === '.tsv') return 'text/tab-separated-values; charset=utf-8';
  if (ext === '.html' || ext === '.htm') return 'text/html; charset=utf-8';
  if (ext === '.css') return 'text/css; charset=utf-8';
  if (ext === '.xml') return 'application/xml; charset=utf-8';
  if (ext === '.yaml' || ext === '.yml') return 'application/yaml; charset=utf-8';
  const m = rawMime.toLowerCase().split(';')[0].trim();
  if (m.startsWith('text/') || m === 'application/json' || m === 'application/xml') {
    return `${m}; charset=utf-8`;
  }
  return 'text/plain; charset=utf-8';
}

export async function saveUpload(
  driver: SqlDriver,
  name: string,
  mime: string,
  bytes: Uint8Array
): Promise<void> {
  const b64 = bytesToBase64(bytes);
  await driver.run(
    `INSERT OR IGNORE INTO uploads (name, mime, data_b64, size, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [safeFileName(name), mime || 'application/octet-stream', b64, bytes.length, nowIso()]
  );
}

export async function readUpload(
  driver: SqlDriver,
  name: string
): Promise<{ name: string; mime: string; bytes: Uint8Array; dataB64: string; size: number } | null> {
  const clean = safeFileName(name);
  const row = await driver.get<{ name: string; mime: string; data_b64: string; size: number }>(
    'SELECT name, mime, data_b64, size FROM uploads WHERE name = ?',
    [clean]
  );
  if (!row) return null;
  return {
    name: row.name,
    mime: row.mime,
    dataB64: row.data_b64,
    bytes: base64ToBytes(row.data_b64),
    size: row.size,
  };
}

export async function listUploads(driver: SqlDriver, limit = 100) {
  const rows = await driver.all<{ name: string; mime: string; size: number; created_at: string }>(
    'SELECT name, mime, size, created_at FROM uploads ORDER BY created_at DESC LIMIT ?',
    [limit]
  );
  return rows.map((r) => ({
    name: r.name,
    url: `/uploads/${r.name}`,
    mime: r.mime,
    kind: r.mime.startsWith('image/') ? 'image' : r.mime.startsWith('audio/') ? 'audio' : 'file',
    size: r.size,
    createdAt: r.created_at,
  }));
}

export async function saveUploadText(
  driver: SqlDriver,
  uploadName: string,
  textContent: string
): Promise<void> {
  const clean = safeFileName(uploadName);
  const capped = textContent.slice(0, 80000);
  await driver.run(
    `INSERT INTO upload_texts (upload_name, text_content, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(upload_name) DO UPDATE SET text_content = excluded.text_content, updated_at = excluded.updated_at`,
    [clean, capped, nowIso()]
  );
}

export async function readUploadText(driver: SqlDriver, uploadName: string): Promise<string> {
  const clean = safeFileName(uploadName);
  const row = await driver.get<{ text_content: string }>(
    'SELECT text_content FROM upload_texts WHERE upload_name = ?',
    [clean]
  );
  return row?.text_content || '';
}

export async function deleteUpload(driver: SqlDriver, name: string): Promise<boolean> {
  const clean = safeFileName(name);
  const existing = await driver.get<{ name: string }>('SELECT name FROM uploads WHERE name = ?', [clean]);
  if (!existing) return false;
  await driver.run('DELETE FROM uploads WHERE name = ?', [clean]);
  await driver.run('DELETE FROM upload_texts WHERE upload_name = ?', [clean]);
  return true;
}

export type HighlightRow = {
  id: string;
  msg_seq: number;
  quote_text: string;
  weight: number;
  created_at: string;
};

export async function listHighlights(driver: SqlDriver, limit = 30) {
  const rows = await driver.all<HighlightRow>(
    'SELECT * FROM highlights ORDER BY created_at DESC LIMIT ?',
    [limit]
  );
  return rows.map((r) => ({
    id: r.id,
    msgSeq: r.msg_seq,
    quoteText: r.quote_text,
    weight: r.weight,
    createdAt: r.created_at,
  }));
}

export async function recordMcpLog(
  driver: SqlDriver,
  entry: { toolName: string; direction?: 'in' | 'out'; status: 'ok' | 'error'; summary: string; durationMs?: number }
): Promise<void> {
  await driver.run(
    `INSERT INTO mcp_logs (id, tool_name, direction, status, summary, duration_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      shortId('mcp'),
      entry.toolName,
      entry.direction || 'in',
      entry.status,
      entry.summary.slice(0, 220),
      Math.max(0, Math.round(entry.durationMs || 0)),
      nowIso(),
    ]
  );
}

export async function listMcpLogs(driver: SqlDriver, limit = 30) {
  const rows = await driver.all<{
    id: string;
    tool_name: string;
    direction: string;
    status: string;
    summary: string;
    duration_ms: number;
    created_at: string;
  }>('SELECT * FROM mcp_logs ORDER BY created_at DESC LIMIT ?', [limit]);
  return rows.map((r) => ({
    id: r.id,
    toolName: r.tool_name,
    direction: r.direction,
    status: r.status,
    summary: r.summary,
    durationMs: r.duration_ms,
    createdAt: r.created_at,
  }));
}

export async function syncFtsForAsset(
  driver: SqlDriver,
  asset: { id: string; title: string; summary: string; body_md: string; project: string }
): Promise<void> {
  try {
    await driver.run('DELETE FROM assets_fts WHERE asset_id = ?', [asset.id]);
    await driver.run(
      'INSERT INTO assets_fts (asset_id, title, summary, body_md, project) VALUES (?, ?, ?, ?, ?)',
      [asset.id, asset.title, asset.summary, asset.body_md, asset.project]
    );
  } catch {
    // Best-effort FTS update
  }
}

export type AssetRow = {
  id: string;
  type: string;
  value_tier: string;
  project: string;
  file_path: string;
  title: string;
  summary: string;
  body_md: string;
  data_json: string;
  rejected_options: string;
  status: string;
  version: number;
  sync_eligible: number;
  attachments: string;
  created_at: string;
  updated_at: string;
};

export async function hydrateAsset(driver: SqlDriver, row: AssetRow, includeRelated = true) {
  const sourceRows = await driver.all<{ msg_seq: number }>(
    'SELECT msg_seq FROM asset_sources WHERE asset_id = ? ORDER BY msg_seq ASC',
    [row.id]
  );
  const sources = sourceRows.map((s) => s.msg_seq);
  const data = safeJsonParse<Record<string, unknown>>(row.data_json, {});

  // Check if any source message is marked ★ Highlight
  let hasHighlight = false;
  if (sources.length > 0) {
    const ph = sources.map(() => '?').join(',');
    const hRow = await driver.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM highlights WHERE msg_seq IN (${ph})`,
      sources
    );
    hasHighlight = (hRow?.cnt ?? 0) > 0;
  }

  // English Card 2.0: auto cross-link related English cards sharing scene tags
  let relatedEnglish: Array<{ id: string; title: string; expression: string; sceneTags: string[] }> = [];
  if (includeRelated && row.type === 'english_card') {
    const engData = data.englishCard as { sceneTags?: string[] } | undefined;
    const myTags = Array.isArray(engData?.sceneTags) ? engData.sceneTags.map(String) : [];
    const others = await driver.all<{ id: string; title: string; summary: string; data_json: string }>(
      `SELECT id, title, summary, data_json FROM assets WHERE type = 'english_card' AND id != ? ORDER BY updated_at DESC LIMIT 30`,
      [row.id]
    );
    relatedEnglish = others
      .map((o) => {
        const od = safeJsonParse<{ englishCard?: { expression?: string; back?: string; sceneTags?: string[] } }>(o.data_json, {});
        const tags = Array.isArray(od.englishCard?.sceneTags) ? od.englishCard!.sceneTags!.map(String) : [];
        const overlap = myTags.filter((t) => tags.includes(t)).length;
        return {
          id: o.id,
          title: o.title,
          expression: od.englishCard?.expression || od.englishCard?.back || o.summary,
          sceneTags: tags,
          score: overlap,
        };
      })
      .filter((x) => x.score > 0 || myTags.length === 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .map(({ id, title, expression, sceneTags }) => ({ id, title, expression, sceneTags }));
  }

  return {
    id: row.id,
    type: row.type,
    valueTier: row.value_tier,
    project: row.project,
    filePath: row.file_path,
    title: row.title,
    summary: row.summary,
    bodyMd: row.body_md,
    data,
    rejectedOptions: safeJsonParse<string[]>(row.rejected_options, []),
    status: row.status,
    version: row.version,
    syncEligible: Boolean(row.sync_eligible),
    attachments: safeJsonParse<Array<Record<string, unknown>>>(row.attachments, []),
    sources,
    hasHighlight,
    relatedEnglish,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function searchAssets(
  driver: SqlDriver,
  opts: { query?: string; tiers?: string[]; project?: string; limit?: number; includeArchived?: boolean }
) {
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
  const query = (opts.query ?? '').trim();
  const tiers: string[] = (opts.tiers ?? []).filter((t) => t === 'L1' || t === 'L2');
  const project = (opts.project ?? '').trim();

  const scoreMap = new Map<string, { row: AssetRow; score: number }>();

  const matchesFilter = (row: AssetRow): boolean => {
    if (!opts.includeArchived && row.status === 'archived') return false;
    if (tiers.length > 0 && !tiers.includes(row.value_tier)) return false;
    if (project && row.project !== project) return false;
    return true;
  };

  if (!query) {
    const allRows = await driver.all<AssetRow>(
      'SELECT * FROM assets ORDER BY updated_at DESC LIMIT ?',
      [limit * 2]
    );
    const out = [];
    for (const r of allRows.filter(matchesFilter).slice(0, limit)) {
      out.push(await hydrateAsset(driver, r));
    }
    return out;
  }

  // Highlighted asset IDs receive 1.6× retrieval weight boost
  const hlAssetRows = await driver.all<{ asset_id: string }>(
    `SELECT DISTINCT s.asset_id
     FROM highlights h
     JOIN asset_sources s ON s.msg_seq = h.msg_seq`
  );
  const highlightedIds = new Set(hlAssetRows.map((x) => x.asset_id));

  // 1. FTS5 MATCH
  const ftsTokens = query
    .replace(/["'*^():\-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .slice(0, 6);

  if (ftsTokens.length > 0) {
    const ftsExpr = ftsTokens.map((t) => `"${t}"*`).join(' OR ');
    try {
      const ftsRows = await driver.all<AssetRow & { rank: number }>(
        `SELECT a.*, bm25(assets_fts) AS rank
         FROM assets_fts f
         JOIN assets a ON a.id = f.asset_id
         WHERE assets_fts MATCH ?
         ORDER BY rank ASC
         LIMIT ?`,
        [ftsExpr, limit * 2]
      );
      for (const r of ftsRows) {
        if (!matchesFilter(r)) continue;
        scoreMap.set(r.id, { row: r, score: 10 - Math.min(r.rank ?? 0, 5) });
      }
    } catch {
      // ignore FTS error
    }
  }

  // 2. Chinese-safe LIKE union & fallback
  const like = `%${query}%`;
  const likeRows = await driver.all<AssetRow>(
    `SELECT * FROM assets
     WHERE title LIKE ? OR summary LIKE ? OR body_md LIKE ? OR project LIKE ? OR rejected_options LIKE ? OR data_json LIKE ?
     ORDER BY updated_at DESC
     LIMIT ?`,
    [like, like, like, like, like, like, limit * 2]
  );

  for (const r of likeRows) {
    if (!matchesFilter(r)) continue;
    const prev = scoreMap.get(r.id);
    const titleBoost = r.title.toLowerCase().includes(query.toLowerCase()) ? 6 : 2;
    scoreMap.set(r.id, { row: r, score: (prev?.score ?? 0) + titleBoost });
  }

  if (scoreMap.size === 0) {
    const parts = query.split(/[\s,，。？?、]+/).filter((p) => p.length >= 2).slice(0, 5);
    for (const part of parts) {
      const pLike = `%${part}%`;
      const pRows = await driver.all<AssetRow>(
        `SELECT * FROM assets
         WHERE title LIKE ? OR summary LIKE ? OR body_md LIKE ? OR rejected_options LIKE ? OR data_json LIKE ?
         ORDER BY updated_at DESC
         LIMIT ?`,
        [pLike, pLike, pLike, pLike, pLike, limit]
      );
      for (const r of pRows) {
        if (!matchesFilter(r)) continue;
        const prev = scoreMap.get(r.id);
        scoreMap.set(r.id, { row: r, score: (prev?.score ?? 0) + 1 });
      }
    }
  }

  // Apply 1.6x boost to ★ highlighted assets
  const sorted = Array.from(scoreMap.values())
    .map((item) => ({
      row: item.row,
      score: highlightedIds.has(item.row.id) ? item.score * 1.6 : item.score,
    }))
    .sort((a, b) => b.score - a.score || b.row.updated_at.localeCompare(a.row.updated_at))
    .slice(0, limit);

  const out = [];
  for (const item of sorted) {
    out.push(await hydrateAsset(driver, item.row));
  }
  return out;
}

export function slugify(input: string, fallback = 'note'): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return cleaned || fallback;
}

export async function recordSyncEvent(driver: SqlDriver, assetId: string, op: string): Promise<number> {
  const res = await driver.run(
    'INSERT INTO sync_events (asset_id, op, created_at) VALUES (?, ?, ?)',
    [assetId, op, nowIso()]
  );
  return res.lastInsertRowid;
}
