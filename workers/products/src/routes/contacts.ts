import { Hono } from 'hono';
import type { ProductsEnv } from '../index';

type Variables = { userId: string; userEmail: string };

const app = new Hono<{ Bindings: ProductsEnv; Variables: Variables }>();

// ─── List contacts ─────────────────────────────────
app.get('/', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Missing user' }, 401);

  const { results } = await c.env.DB.prepare(
    'SELECT id, name, phone, created_at FROM contacts WHERE user_id = ? ORDER BY created_at DESC'
  ).bind(userId).all();

  return c.json({ success: true, data: results });
});

// ─── Add / update contact ──────────────────────────
app.post('/', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Missing user' }, 401);

  const body = await c.req.json<{ name?: string; phone?: string }>();
  const name = (body.name || '').trim();
  const phone = (body.phone || '').trim();

  if (!name || !phone) {
    return c.json({ success: false, error: 'Both name and phone are required' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT id FROM contacts WHERE user_id = ? AND phone = ?'
  ).bind(userId, phone).first() as { id: string } | null;

  if (existing) {
    await c.env.DB.prepare(
      'UPDATE contacts SET name = ? WHERE id = ?'
    ).bind(name, existing.id).run();
    return c.json({ success: true, data: { id: existing.id, name, phone } });
  }

  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    'INSERT INTO contacts (id, user_id, name, phone) VALUES (?, ?, ?, ?)'
  ).bind(id, userId, name, phone).run();

  return c.json({ success: true, data: { id, name, phone } });
});

// ─── Delete contact by phone ───────────────────────
app.delete('/:phone', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Missing user' }, 401);

  const phone = c.req.param('phone');
  await c.env.DB.prepare(
    'DELETE FROM contacts WHERE user_id = ? AND phone = ?'
  ).bind(userId, phone).run();

  return c.json({ success: true });
});

export { app as contactsRoutes };
