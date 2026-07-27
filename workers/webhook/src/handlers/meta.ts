import { Context } from 'hono';

interface WebhookMessage {
  id: string;
  sender: string;
  text: string;
  timestamp: number;
  platform: string;
}

export async function handleWhatsAppWebhook(c: Context) {
  try {
    const body = await c.req.json();
    const entries = body.entry || [];

    for (const entry of entries) {
      const changes = entry.changes || [];
      for (const change of changes) {
        const value = change.value || {};
        const messages = value.messages || [];

        for (const msg of messages) {
          const from = msg.from || 'Unknown';
          const type = msg.type;
          let text = '';

          if (type === 'text') {
            text = msg.text?.body || '';
          } else {
            text = `[${type} message]`;
          }

          const message: WebhookMessage = {
            id: msg.id || `wa_${Date.now()}`,
            sender: from,
            text,
            timestamp: msg.timestamp ? parseInt(msg.timestamp) : Math.floor(Date.now() / 1000),
            platform: 'WhatsApp',
          };

          // Forward to Durable Object for WebSocket broadcast
          if (text) {
            const id = c.env.WEBHOOK_DO.idFromName('webhook-hub');
            const stub = c.env.WEBHOOK_DO.get(id);
            await stub.fetch(new Request('https://do/broadcast', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(message),
            }));
          }
        }
      }
    }

    return new Response('OK', { status: 200 });
  } catch (err) {
    console.error('WhatsApp webhook error:', err);
    return new Response('OK', { status: 200 }); // Meta expects 200
  }
}

export async function handleInstagramWebhook(c: Context) {
  try {
    const body = await c.req.json();
    const entries = body.entry || [];

    for (const entry of entries) {
      // Direct messages
      const messaging = entry.messaging || [];
      for (const msg of messaging) {
        const senderId = msg.sender?.id || 'Unknown';
        const text = msg.message?.text;

        if (text) {
          const message: WebhookMessage = {
            id: msg.message?.mid || `ig_${Date.now()}`,
            sender: senderId,
            text,
            timestamp: msg.timestamp ? parseInt(msg.timestamp) : Math.floor(Date.now() / 1000),
            platform: 'Instagram',
          };

          const id = c.env.WEBHOOK_DO.idFromName('webhook-hub');
          const stub = c.env.WEBHOOK_DO.get(id);
          await stub.fetch(new Request('https://do/broadcast', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(message),
          }));
        }
      }

      // Comments
      const changes = entry.changes || [];
      for (const change of changes) {
        if (change.field === 'comments') {
          const value = change.value || {};
          const text = value.text;
          if (text) {
            const message: WebhookMessage = {
              id: value.id || `ig_comment_${Date.now()}`,
              sender: value.from?.id || 'Unknown',
              text,
              timestamp: Math.floor(Date.now() / 1000),
              platform: 'Instagram',
            };

            const id = c.env.WEBHOOK_DO.idFromName('webhook-hub');
            const stub = c.env.WEBHOOK_DO.get(id);
            await stub.fetch(new Request('https://do/broadcast', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(message),
            }));
          }
        }
      }
    }

    return new Response('OK', { status: 200 });
  } catch (err) {
    console.error('Instagram webhook error:', err);
    return new Response('OK', { status: 200 });
  }
}
