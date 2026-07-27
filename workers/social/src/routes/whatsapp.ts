import { Hono } from 'hono';
import { waGetPhoneNumber, waSendText, waSendTemplate, waSendImage, waSendVideo, waGetTemplates, waGetPhoneNumbers } from '../services/meta-api';

const app = new Hono();

app.get('/phone-number/:phoneNumberId', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await waGetPhoneNumber(c.req.param('phoneNumberId'), token));
});

app.get('/phone-numbers/:wabaId', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await waGetPhoneNumbers(c.req.param('wabaId'), token));
});

app.get('/templates/:wabaId', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await waGetTemplates(c.req.param('wabaId'), token));
});

app.post('/send/text', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { phone_number_id, to, message } = await c.req.json();
  return c.json(await waSendText(phone_number_id, token, to, message));
});

app.post('/send/template', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { phone_number_id, to, template_name, language_code, variables } = await c.req.json();
  return c.json(await waSendTemplate(phone_number_id, token, to, template_name, language_code, variables));
});

app.post('/send/image', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { phone_number_id, to, image_url, caption } = await c.req.json();
  return c.json(await waSendImage(phone_number_id, token, to, image_url, caption));
});

app.post('/send/video', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { phone_number_id, to, video_url, caption } = await c.req.json();
  return c.json(await waSendVideo(phone_number_id, token, to, video_url, caption));
});

export { app as whatsappRoutes };
