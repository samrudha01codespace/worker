import { Hono } from 'hono';
import { registerHandler } from './routes/register';
import { loginHandler } from './routes/login';
import { getOAuthTokensHandler, saveOAuthTokenHandler, deleteOAuthTokenHandler } from './routes/tokens';

export interface AuthEnv {
  DB: D1Database;
  SESSIONS: KVNamespace;
  JWT_SECRET: string;
}

const app = new Hono<{ Bindings: AuthEnv }>();

// Health check
app.get('/', (c) => c.json({ service: 'smms-auth', status: 'ok' }));

// Auth routes
app.post('/register', registerHandler);
app.post('/login', loginHandler);

// OAuth token management (called by gateway after JWT validation)
app.get('/tokens/:userId/:platform', getOAuthTokensHandler);
app.post('/tokens', saveOAuthTokenHandler);
app.delete('/tokens/:userId/:platform', deleteOAuthTokenHandler);

// User lookup (internal service call)
app.get('/user/:id', async (c) => {
  const user = await c.env.DB.prepare('SELECT id, email, created_at FROM users WHERE id = ?')
    .bind(c.req.param('id'))
    .first();
  if (!user) return c.json({ error: 'User not found' }, 404);
  return c.json({ success: true, data: user });
});

export default app;
