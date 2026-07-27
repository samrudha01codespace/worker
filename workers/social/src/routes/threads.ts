import { Hono } from 'hono';
import { threadsGetProfile, threadsGetMedia } from '../services/meta-api';

const app = new Hono();

app.get('/profile', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await threadsGetProfile(token));
});

app.get('/media', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const limit = Number(c.req.query('limit') || '20');
  return c.json(await threadsGetMedia(token, limit));
});

export { app as threadsRoutes };
