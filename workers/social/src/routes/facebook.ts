import { Hono } from 'hono';
import { fbGetPages, fbPublishPost, fbSchedulePost, fbPublishImage, fbPublishVideo, fbGetComments, fbReplyToComment, fbGetPostInsights, fbGetPageDetails } from '../services/meta-api';

const app = new Hono();

app.get('/pages', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await fbGetPages(token));
});

app.get('/pages/:pageId', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await fbGetPageDetails(c.req.param('pageId'), token));
});

app.post('/publish', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { page_id, content, media_url } = await c.req.json();
  if (media_url) {
    return c.json(await fbPublishImage(page_id, token, media_url, content));
  }
  return c.json(await fbPublishPost(page_id, token, content));
});

app.post('/schedule', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { page_id, content, scheduled_at, media_url } = await c.req.json();
  return c.json(await fbSchedulePost(page_id, token, content, scheduled_at, media_url));
});

app.post('/video', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { page_id, video_url, description } = await c.req.json();
  return c.json(await fbPublishVideo(page_id, token, video_url, description));
});

app.get('/posts/:postId/comments', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await fbGetComments(c.req.param('postId'), token));
});

app.post('/comments/:commentId/reply', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { message } = await c.req.json();
  return c.json(await fbReplyToComment(c.req.param('commentId'), token, message));
});

app.get('/posts/:postId/insights', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await fbGetPostInsights(c.req.param('postId'), token));
});

export { app as facebookRoutes };
