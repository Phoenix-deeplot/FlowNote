import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serve } from '@hono/node-server';
import { initSchema } from './db.ts';
import { createNodeSqliteDriver } from './node-driver.ts';
import { createApiApp } from './routes.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Zero-dep .env loader (existing process.env vars always take priority)
function loadDotEnv() {
  const candidates = [path.resolve(process.cwd(), '.env'), path.resolve(__dirname, '../../../.env')];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    const raw = fs.readFileSync(file, 'utf-8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined && val !== '') {
        process.env[key] = val;
      }
    }
    break;
  }
}
loadDotEnv();

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
const DB_PATH = path.join(DATA_DIR, 'zhitree.sqlite');
const WEB_DIST = path.resolve(__dirname, '../../web/dist');
const ARCH_HTML = path.resolve(__dirname, '../../../../demo/zhitree-architecture.html');
const ARCH_DOCS_HTML = path.resolve(__dirname, '../../../docs/architecture.html');

const driver = createNodeSqliteDriver(DB_PATH);
await initSchema(driver);

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.webm': 'audio/webm',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
};

const app = new Hono();
app.use(
  '*',
  cors({
    origin: '*',
    allowHeaders: ['Content-Type', 'Authorization'],
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  })
);

app.get('/architecture', (c) => {
  const target = fs.existsSync(ARCH_HTML) ? ARCH_HTML : ARCH_DOCS_HTML;
  if (!fs.existsSync(target)) return c.text('Architecture showcase file not found.', 404);
  return c.html(fs.readFileSync(target, 'utf-8'));
});

app.route(
  '/',
  createApiApp(
    () => driver,
    () => ({
      OPENAI_BASE_URL: process.env.OPENAI_BASE_URL,
      OPENAI_API_KEY: process.env.OPENAI_API_KEY,
      OPENAI_MODEL: process.env.OPENAI_MODEL,
      VISION_BASE_URL: process.env.VISION_BASE_URL,
      VISION_API_KEY: process.env.VISION_API_KEY,
      VISION_MODEL: process.env.VISION_MODEL,
      SUMMARY_BASE_URL: process.env.SUMMARY_BASE_URL,
      SUMMARY_API_KEY: process.env.SUMMARY_API_KEY,
      SUMMARY_MODEL: process.env.SUMMARY_MODEL,
      IMAGE_BASE_URL: process.env.IMAGE_BASE_URL,
      IMAGE_API_KEY: process.env.IMAGE_API_KEY,
      IMAGE_MODEL: process.env.IMAGE_MODEL,
      ASR_BASE_URL: process.env.ASR_BASE_URL,
      ASR_API_KEY: process.env.ASR_API_KEY,
      ASR_MODEL: process.env.ASR_MODEL,
      LOCAL_ASR_URL: process.env.LOCAL_ASR_URL,
      AUTH_TOKEN: process.env.AUTH_TOKEN,
      ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    })
  )
);

app.get('*', (c) => {
  if (!fs.existsSync(WEB_DIST)) {
    return c.text('Zhitree API 运行中。请先运行 `npm run build` 构建前端界面。', 200);
  }
  const reqPath = c.req.path === '/' ? '/index.html' : c.req.path;
  const candidate = path.resolve(WEB_DIST, `.${reqPath}`);
  if (candidate.startsWith(WEB_DIST) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    const ext = path.extname(candidate).toLowerCase();
    return c.body(fs.readFileSync(candidate), 200, {
      'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
    });
  }
  const indexFile = path.join(WEB_DIST, 'index.html');
  if (fs.existsSync(indexFile)) {
    return c.html(fs.readFileSync(indexFile, 'utf-8'));
  }
  return c.text('Not Found', 404);
});

const port = Number(process.env.PORT || 3080);
const hostname = process.env.HOST || '0.0.0.0';

serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`\n  🌿 流记 · FlowNote 服务已启动`);
  console.log(`  ➜  本地访问: http://localhost:${info.port}`);
  console.log(`  ➜  架构演示: http://localhost:${info.port}/architecture`);
  console.log(`  ➜  MCP 端点: http://127.0.0.1:${info.port}/mcp`);
  console.log(`  ➜  同步接口: http://127.0.0.1:${info.port}/v1/changes?since=0\n`);
});
