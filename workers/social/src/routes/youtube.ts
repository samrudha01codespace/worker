import { Hono } from 'hono';
import { ytGetMyChannel, ytGetChannelVideos, ytGetVideoDetails, ytGetChannelAnalytics, ytGetVideoComments } from '../services/youtube-api';

const app = new Hono();

app.get('/channel', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await ytGetMyChannel(token));
});

app.get('/channel/:channelId/videos', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const max = Number(c.req.query('max_results') || '20');
  return c.json(await ytGetChannelVideos(token, c.req.param('channelId'), max));
});

app.get('/videos', async (c) => {
  const token = c.req.query('access_token');
  const ids = c.req.query('ids');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  if (!ids) return c.json({ error: 'ids required' }, 400);
  return c.json(await ytGetVideoDetails(token, ids));
});

app.get('/channel/:channelId/analytics', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const startDate = c.req.query('start_date') || '2024-01-01';
  const endDate = c.req.query('end_date') || '2024-12-31';
  return c.json(await ytGetChannelAnalytics(token, c.req.param('channelId'), startDate, endDate));
});

app.get('/videos/:videoId/comments', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await ytGetVideoComments(token, c.req.param('videoId')));
});

export { app as youtubeRoutes };
