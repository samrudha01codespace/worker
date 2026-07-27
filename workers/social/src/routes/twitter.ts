import { Hono } from 'hono';
import { twitterGetProfile, twitterGetTweets, twitterPostTweet, twitterSearchTweets } from '../services/twitter-api';

const app = new Hono();

app.get('/profile', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await twitterGetProfile(token));
});

app.get('/tweets/:userId', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const max = Number(c.req.query('max_results') || '20');
  return c.json(await twitterGetTweets(token, c.req.param('userId'), max));
});

app.post('/tweet', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { text, reply_to_tweet_id } = await c.req.json();
  return c.json(await twitterPostTweet(token, text, reply_to_tweet_id));
});

app.get('/search', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const query = c.req.query('q');
  if (!query) return c.json({ error: 'q required' }, 400);
  const max = Number(c.req.query('max_results') || '20');
  return c.json(await twitterSearchTweets(token, query, max));
});

export { app as twitterRoutes };
