// Cloudflare Workers entrypoint (Zero Node.js imports)
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { initSchema, type SqlDriver } from './db.ts';
import { createD1Driver, type D1LikeDatabase } from './d1-driver.ts';
import { createApiApp } from './routes.ts';

export type WorkerEnv = {
  DB: D1LikeDatabase;
  ASSETS?: { fetch(request: Request): Promise<Response> };
  WEB_UI_MODE?: string;
  SITE_URL?: string;
  APP_HOST?: string;
  ADMIN_HOST?: string;
  ADMIN_EMAILS?: string;
  LOCK_MODEL_SETTINGS?: string;
  OPENAI_BASE_URL?: string;
  OPENAI_API_KEY?: string;
  OPENAI_MODEL?: string;
  VISION_BASE_URL?: string;
  VISION_API_KEY?: string;
  VISION_MODEL?: string;
  SUMMARY_BASE_URL?: string;
  SUMMARY_API_KEY?: string;
  SUMMARY_MODEL?: string;
  IMAGE_BASE_URL?: string;
  IMAGE_API_KEY?: string;
  IMAGE_MODEL?: string;
  ASR_BASE_URL?: string;
  ASR_API_KEY?: string;
  ASR_MODEL?: string;
  LOCAL_ASR_URL?: string;
  AUTH_TOKEN?: string;
  ADMIN_PASSWORD?: string;
};

let schemaReady = false;

async function ensureDriver(env: WorkerEnv): Promise<SqlDriver> {
  const driver = createD1Driver(env.DB);
  if (!schemaReady) {
    await initSchema(driver);
    schemaReady = true;
  }
  return driver;
}

function getReqHost(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function isAdminEmailAllowed(env: WorkerEnv, headerEmail: string | undefined): boolean {
  const allowRaw = (env.ADMIN_EMAILS || '').trim();
  if (!allowRaw) return true;
  const email = (headerEmail || '').trim().toLowerCase();
  if (!email) return false;
  const allowList = allowRaw
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return allowList.includes(email);
}

const app = new Hono<{ Bindings: WorkerEnv }>();
app.use(
  '*',
  cors({
    origin: '*',
    allowHeaders: ['Content-Type', 'Authorization'],
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  })
);

app.use('/admin', async (c, next) => {
  const adminHost = (c.env.ADMIN_HOST || '').trim().toLowerCase();
  if (!adminHost || getReqHost(c.req.url) !== adminHost) {
    return c.json({ error: 'Not Found' }, 404);
  }
  if (!isAdminEmailAllowed(c.env, c.req.header('cf-access-authenticated-user-email'))) {
    return c.json({ error: 'Forbidden: Cloudflare Access email not authorized' }, 403);
  }
  await next();
});

app.use('/admin/*', async (c, next) => {
  const adminHost = (c.env.ADMIN_HOST || '').trim().toLowerCase();
  if (!adminHost || getReqHost(c.req.url) !== adminHost) {
    return c.json({ error: 'Not Found' }, 404);
  }
  if (!isAdminEmailAllowed(c.env, c.req.header('cf-access-authenticated-user-email'))) {
    return c.json({ error: 'Forbidden: Cloudflare Access email not authorized' }, 403);
  }
  await next();
});

const api = createApiApp(
  (c) => ensureDriver(c.env as WorkerEnv),
  (c) => {
    const env = c.env as WorkerEnv;
    return {
      OPENAI_BASE_URL: env.OPENAI_BASE_URL,
      OPENAI_API_KEY: env.OPENAI_API_KEY,
      OPENAI_MODEL: env.OPENAI_MODEL,
      VISION_BASE_URL: env.VISION_BASE_URL,
      VISION_API_KEY: env.VISION_API_KEY,
      VISION_MODEL: env.VISION_MODEL,
      SUMMARY_BASE_URL: env.SUMMARY_BASE_URL,
      SUMMARY_API_KEY: env.SUMMARY_API_KEY,
      SUMMARY_MODEL: env.SUMMARY_MODEL,
      IMAGE_BASE_URL: env.IMAGE_BASE_URL,
      IMAGE_API_KEY: env.IMAGE_API_KEY,
      IMAGE_MODEL: env.IMAGE_MODEL,
      ASR_BASE_URL: env.ASR_BASE_URL,
      ASR_API_KEY: env.ASR_API_KEY,
      ASR_MODEL: env.ASR_MODEL,
      LOCAL_ASR_URL: env.LOCAL_ASR_URL,
      AUTH_TOKEN: env.AUTH_TOKEN,
      ADMIN_PASSWORD: env.ADMIN_PASSWORD,
      APP_HOST: env.APP_HOST,
      LOCK_MODEL_SETTINGS: env.LOCK_MODEL_SETTINGS,
    };
  }
);

app.route('/', api);

app.all('*', (c) => {
  const siteUrl = (c.env.SITE_URL || 'https://flownote.zhitree.top').trim();
  const reqHost = getReqHost(c.req.url);
  const adminHost = (c.env.ADMIN_HOST || '').trim().toLowerCase();
  const appHost = (c.env.APP_HOST || '').trim().toLowerCase();
  const isAdminHost = Boolean(adminHost) && reqHost === adminHost;
  const isAppHost = Boolean(appHost) && reqHost === appHost;

  if (isAdminHost) {
    if (!isAdminEmailAllowed(c.env, c.req.header('cf-access-authenticated-user-email'))) {
      return c.json({ error: 'Forbidden: Cloudflare Access email not authorized' }, 403);
    }
    return c.redirect('/admin', 302);
  }

  if (isAppHost && c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }

  const mode = (c.env.WEB_UI_MODE || 'api-only').trim().toLowerCase();
  if (mode !== 'public' || !c.env.ASSETS) {
    if (c.req.path === '/' || c.req.path === '/index.html') {
      if ((c.req.header('accept') || '').includes('text/html')) {
        return c.redirect(siteUrl, 302);
      }
      return c.json({
        ok: true,
        service: 'flownote-api',
        version: '2.9.4',
        mode: 'api-only',
        site: siteUrl,
        endpoints: {
          health: '/health',
          api: '/v1/*',
          mcp: '/mcp',
          share: '/share/*',
        },
      });
    }
    return c.json({ error: 'Not Found', mode: 'api-only', site: siteUrl }, 404);
  }
  return c.env.ASSETS.fetch(c.req.raw);
});

export default app;
