import { Hono } from 'hono';
import { igCreateImageContainer, igCreateVideoContainer, igGetContainerStatus, igPublishContainer, igGetComments, igReplyToComment, igGetAccount, igGetMedia, igGetInsights } from '../services/meta-api';

const app = new Hono();

app.get('/account/:igUserId', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await igGetAccount(c.req.param('igUserId'), token));
});

app.get('/account/:igUserId/media', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const limit = Number(c.req.query('limit') || '20');
  return c.json(await igGetMedia(c.req.param('igUserId'), token, limit));
});

app.get('/account/:igUserId/insights', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await igGetInsights(c.req.param('igUserId'), token));
});

app.post('/container/image', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { ig_user_id, image_url, caption, publish_date } = await c.req.json();
  const containerId = await igCreateImageContainer(ig_user_id, token, image_url, caption, publish_date);
  return c.json({ id: containerId });
});

app.post('/container/video', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { ig_user_id, video_url, caption, publish_date } = await c.req.json();
  const containerId = await igCreateVideoContainer(ig_user_id, token, video_url, caption, publish_date);
  return c.json({ id: containerId });
});

app.get('/container/:containerId/status', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const status = await igGetContainerStatus(c.req.param('containerId'), token);
  return c.json({ status_code: status });
});

app.post('/container/:containerId/publish', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { ig_user_id } = await c.req.json();
  return c.json(await igPublishContainer(ig_user_id, token, c.req.param('containerId')));
});

app.get('/media/:mediaId/comments', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await igGetComments(c.req.param('mediaId'), token));
});

app.post('/comments/:commentId/reply', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { message } = await c.req.json();
  return c.json(await igReplyToComment(c.req.param('commentId'), token, message));
});

export { app as instagramRoutes };
