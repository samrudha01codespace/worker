import { Hono } from 'hono';
import { handleWhatsAppWebhook, handleInstagramWebhook } from './handlers/meta';
import { WebhookDO } from './durable-objects/webhook-do';

export { WebhookDO };

export interface WebhookEnv {
  WEBHOOK_DO: DurableObjectNamespace;
  VERIFY_TOKENS: KVNamespace;
}

const app = new Hono<{ Bindings: WebhookEnv }>();

app.get('/', (c) => c.json({ service: 'smms-webhook', status: 'ok' }));

// WhatsApp webhook verification
app.get('/whatsapp', async (c) => {
  const mode = c.req.query('hub.mode');
  const token = c.req.query('hub.verify_token');
  const challenge = c.req.query('hub.challenge');

  const verifyToken = await c.env.VERIFY_TOKENS.get('whatsapp_verify_token') || 'smms_whatsapp_webhook_secret';

  if (mode === 'subscribe' && token === verifyToken) {
    return new Response(challenge || '', { status: 200 });
  }
  return new Response('Forbidden', { status: 403 });
});

// WhatsApp webhook messages
app.post('/whatsapp', async (c) => {
  return handleWhatsAppWebhook(c);
});

// Instagram webhook verification
app.get('/instagram', async (c) => {
  const mode = c.req.query('hub.mode');
  const token = c.req.query('hub.verify_token');
  const challenge = c.req.query('hub.challenge');

  const verifyToken = await c.env.VERIFY_TOKENS.get('instagram_verify_token') || 'smms_instagram_webhook_secret';

  if (mode === 'subscribe' && token === verifyToken) {
    return new Response(challenge || '', { status: 200 });
  }
  return new Response('Forbidden', { status: 403 });
});

// Instagram webhook messages
app.post('/instagram', async (c) => {
  return handleInstagramWebhook(c);
});

export default app;
