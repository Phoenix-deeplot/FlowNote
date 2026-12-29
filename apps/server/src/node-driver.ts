import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import type { SqlDriver } from './db.ts';

export function createNodeSqliteDriver(dbPath: string): SqlDriver {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');

  return {
    async all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      return db.prepare(sql).all(...(params as SQLInputValue[])) as T[];
    },
    async get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
      return db.prepare(sql).get(...(params as SQLInputValue[])) as T | undefined;
    },
    async run(sql: string, params: unknown[] = []): Promise<{ lastInsertRowid: number }> {
      const res = db.prepare(sql).run(...(params as SQLInputValue[]));
      return { lastInsertRowid: Number(res.lastInsertRowid) };
    },
  };
}
