// Pure Cloudflare D1 adapter (Zero Node.js imports)
import type { SqlDriver } from './db.ts';

export type D1PreparedLike = {
  bind(...values: unknown[]): D1PreparedLike;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta?: { last_row_id?: number } }>;
};

export type D1LikeDatabase = {
  prepare(query: string): D1PreparedLike;
};

export function createD1Driver(d1: D1LikeDatabase): SqlDriver {
  return {
    async all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const stmt = params.length > 0 ? d1.prepare(sql).bind(...params) : d1.prepare(sql);
      const res = await stmt.all<T>();
      return res.results ?? [];
    },
    async get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
      const stmt = params.length > 0 ? d1.prepare(sql).bind(...params) : d1.prepare(sql);
      const row = await stmt.first<T>();
      return row ?? undefined;
    },
    async run(sql: string, params: unknown[] = []): Promise<{ lastInsertRowid: number }> {
      const stmt = params.length > 0 ? d1.prepare(sql).bind(...params) : d1.prepare(sql);
      const res = await stmt.run();
      return { lastInsertRowid: Number(res.meta?.last_row_id ?? 0) };
    },
  };
}
