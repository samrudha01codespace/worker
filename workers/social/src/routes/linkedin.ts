import { Hono } from 'hono';
import { liGetProfile, liGetOrganization, liGetOrganizationPosts, liPublishPost, liGetOrganizationAnalytics } from '../services/linkedin-api';

const app = new Hono();

app.get('/profile', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await liGetProfile(token));
});

app.get('/organization/:orgId', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await liGetOrganization(token, c.req.param('orgId')));
});

app.get('/organization/:orgUrn/posts', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const count = Number(c.req.query('count') || '20');
  return c.json(await liGetOrganizationPosts(token, c.req.param('orgUrn'), count));
});

app.post('/publish', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { author_urn, text, visibility } = await c.req.json();
  return c.json(await liPublishPost(token, author_urn, text, visibility));
});

app.get('/organization/:orgUrn/analytics', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await liGetOrganizationAnalytics(token, c.req.param('orgUrn')));
});

export { app as linkedinRoutes };
