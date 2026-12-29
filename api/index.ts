// Vercel Serverless Function entrypoint
// 注意：Vercel 使用 /tmp/zhitree.sqlite，适合快速在线预览；冷启动后数据可能重置。
// 长期个人持久化部署推荐使用 Cloudflare Workers + D1（deploy-cloudflare.bat）。
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { handle } from 'hono/vercel';
import { initSchema, type SqlDriver } from '../apps/server/src/db.ts';
import { createNodeSqliteDriver } from '../apps/server/src/node-driver.ts';
import { createApiApp } from '../apps/server/src/routes.ts';

let cachedDriver: SqlDriver | null = null;
let initPromise: Promise<SqlDriver> | null = null;

async function getDriver(): Promise<SqlDriver> {
  if (cachedDriver) return cachedDriver;
  if (!initPromise) {
    initPromise = (async () => {
      const driver = createNodeSqliteDriver('/tmp/zhitree.sqlite');
      await initSchema(driver);
      cachedDriver = driver;
      return driver;
    })();
  }
  return initPromise;
}

const app = new Hono();
app.use(
  '*',
  cors({
    origin: '*',
    allowHeaders: ['Content-Type', 'Authorization'],
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  })
);
app.route(
  '/',
  createApiApp(
    () => getDriver(),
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
    })
  )
);

const handler = handle(app);

export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
export default handler;
