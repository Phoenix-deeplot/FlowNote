-- 知树 · Zhitree D1 / SQLite 初始化迁移脚本
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS raw_messages (
  seq          INTEGER PRIMARY KEY AUTOINCREMENT,
  role         TEXT NOT NULL,
  content      TEXT NOT NULL,
  modalities   TEXT NOT NULL DEFAULT '[]',
  attachments  TEXT NOT NULL DEFAULT '[]',
  client_id    TEXT UNIQUE,
  meta_json    TEXT NOT NULL DEFAULT '{}',
  created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS episodes (
  id             TEXT PRIMARY KEY,
  msg_seqs       TEXT NOT NULL,
  topic_summary  TEXT NOT NULL,
  value_tier     TEXT NOT NULL,
  gate_reason    TEXT NOT NULL,
  created_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assets (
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
);

CREATE TABLE IF NOT EXISTS asset_sources (
  asset_id TEXT NOT NULL,
  msg_seq  INTEGER NOT NULL,
  PRIMARY KEY (asset_id, msg_seq)
);

CREATE TABLE IF NOT EXISTS review_states (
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
);

CREATE TABLE IF NOT EXISTS todos (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL DEFAULT 'task',
  source_kind TEXT NOT NULL DEFAULT 'ai',
  title       TEXT NOT NULL,
  asset_id    TEXT,
  decision_id TEXT,
  done        INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS highlights (
  id         TEXT PRIMARY KEY,
  msg_seq    INTEGER NOT NULL,
  quote_text TEXT NOT NULL,
  weight     REAL NOT NULL DEFAULT 1.6,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mcp_logs (
  id          TEXT PRIMARY KEY,
  tool_name   TEXT NOT NULL,
  direction   TEXT NOT NULL DEFAULT 'in',
  status      TEXT NOT NULL,
  summary     TEXT NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_events (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id   TEXT NOT NULL,
  op         TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS distill_logs (
  id         TEXT PRIMARY KEY,
  msg_seq    INTEGER NOT NULL,
  episode_id TEXT,
  value_tier TEXT NOT NULL,
  asset_id   TEXT,
  engine     TEXT NOT NULL,
  steps_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS uploads (
  name       TEXT PRIMARY KEY,
  mime       TEXT NOT NULL,
  data_b64   TEXT NOT NULL,
  size       INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS upload_texts (
  upload_name  TEXT PRIMARY KEY,
  text_content TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS assets_fts USING fts5(
  asset_id UNINDEXED,
  title,
  summary,
  body_md,
  project
);
