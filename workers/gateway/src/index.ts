import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { verifyJWT, UnauthorizedError, errorHandler } from '@smms/shared';

export interface GatewayEnv {
  AUTH: Fetcher;
  SOCIAL: Fetcher;
  ADS: Fetcher;
  WEBHOOK: Fetcher;
  MEDIA: Fetcher;
  PRODUCTS: Fetcher;
  JWT_CACHE: KVNamespace;
  RATE_LIMIT: KVNamespace;
  JWT_SECRET: string;
}

const app = new Hono<{ Bindings: GatewayEnv }>();

// CORS
app.use('*', cors({
  origin: '*',
  allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization'],
}));

// Health check
app.get('/', (c) => c.json({ service: 'smms-gateway', status: 'ok' }));

// ─── Auth routes (public) ───────────────────────────
app.all('/api/v1/auth/*', async (c) => {
  const url = new URL(c.req.url);
  // Strip /api/v1/auth prefix
  url.pathname = url.pathname.replace(/^\/api\/v1\/auth/, '') || '/';
  const newReq = new Request(url.toString(), c.req.raw);
  return c.env.AUTH.fetch(newReq);
});

// ─── Protected routes ───────────────────────────────
app.use('/api/v1/social/*', authMiddleware);
app.use('/api/v1/ads/*', authMiddleware);
app.use('/api/v1/media/*', authMiddleware);
app.use('/api/v1/products', authMiddleware);
app.use('/api/v1/products/*', authMiddleware);

// ─── Service routing ────────────────────────────────
app.all('/api/v1/social/*', async (c) => {
  const url = new URL(c.req.url);
  url.pathname = url.pathname.replace(/^\/api\/v1\/social/, '') || '/';
  return c.env.SOCIAL.fetch(new Request(url.toString(), c.req.raw));
});

app.all('/api/v1/ads/*', async (c) => {
  const url = new URL(c.req.url);
  url.pathname = url.pathname.replace(/^\/api\/v1\/ads/, '') || '/';
  return c.env.ADS.fetch(new Request(url.toString(), c.req.raw));
});

app.all('/api/v1/webhook/*', async (c) => {
  const url = new URL(c.req.url);
  url.pathname = url.pathname.replace(/^\/api\/v1\/webhook/, '') || '/';
  return c.env.WEBHOOK.fetch(new Request(url.toString(), c.req.raw));
});

app.all('/api/v1/media/*', async (c) => {
  const url = new URL(c.req.url);
  url.pathname = url.pathname.replace(/^\/api\/v1\/media/, '') || '/';
  return c.env.MEDIA.fetch(new Request(url.toString(), c.req.raw));
});

function forwardWithUser(c: any, url: URL): Request {
  const req = new Request(url.toString(), c.req.raw);
  const userId = c.get('userId');
  const userEmail = c.get('userEmail');
  if (userId) req.headers.set('X-User-Id', userId);
  if (userEmail) req.headers.set('X-User-Email', userEmail);
  return req;
}

app.all('/api/v1/products', async (c) => {
  const url = new URL(c.req.url);
  url.pathname = '/products';
  return c.env.PRODUCTS.fetch(forwardWithUser(c, url));
});
app.all('/api/v1/products/contacts', async (c) => {
  const url = new URL(c.req.url);
  url.pathname = '/contacts';
  return c.env.PRODUCTS.fetch(forwardWithUser(c, url));
});
app.all('/api/v1/products/contacts/*', async (c) => {
  const url = new URL(c.req.url);
  url.pathname = url.pathname.replace(/^\/api\/v1\/products\/contacts/, '/contacts');
  return c.env.PRODUCTS.fetch(forwardWithUser(c, url));
});
app.all('/api/v1/products/checkout', async (c) => {
  const url = new URL(c.req.url);
  url.pathname = '/checkout';
  return c.env.PRODUCTS.fetch(forwardWithUser(c, url));
});
app.all('/api/v1/products/checkout/*', async (c) => {
  const url = new URL(c.req.url);
  url.pathname = url.pathname.replace(/^\/api\/v1\/products\/checkout/, '/checkout');
  return c.env.PRODUCTS.fetch(forwardWithUser(c, url));
});
app.all('/api/v1/products/*', async (c) => {
  const url = new URL(c.req.url);
  url.pathname = url.pathname.replace(/^\/api\/v1\/products/, '/products');
  return c.env.PRODUCTS.fetch(forwardWithUser(c, url));
});

// ─── 404 fallback ───────────────────────────────────
app.notFound((c) => c.json({ success: false, error: 'Not found' }, 404));

// ─── Error handler ──────────────────────────────────
app.onError((err, c) => errorHandler(err));

// ─── Auth middleware ─────────────────────────────────
async function authMiddleware(c: any, next: () => Promise<void>) {
  const authHeader = c.req.header('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    throw new UnauthorizedError('Missing or invalid Authorization header');
  }

  const token = authHeader.slice(7);
  const secret = c.env.JWT_SECRET;

  // Try KV cache first
  const cached = await c.env.JWT_CACHE.get(`jwt:${token}`);
  if (cached) {
    const claims = JSON.parse(cached);
    c.set('userId', claims.sub);
    c.set('userEmail', claims.email);
    await next();
    return;
  }

  // Verify JWT
  const claims = await verifyJWT(token, secret);
  c.set('userId', claims.sub);
  c.set('userEmail', claims.email);

  // Cache in KV (5 min TTL)
  await c.env.JWT_CACHE.put(`jwt:${token}`, JSON.stringify(claims), { expirationTtl: 300 });

  await next();
}

export default app;
