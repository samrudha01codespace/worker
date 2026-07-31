import { Hono } from 'hono';
import type { ProductsEnv } from '../index';

type Variables = { userId: string; userEmail: string };

const app = new Hono<{ Bindings: ProductsEnv; Variables: Variables }>();

// POST /checkout - Process a checkout
app.post('/', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const body = await c.req.json() as {
    phone: string;
    customerName?: string;
    products: Array<{
      id: string;
      name: string;
      price: number;
      quantity: number;
      attributes?: Record<string, string>;
    }>;
    pointsRedeemed?: number;
  };

  if (!body.phone) return c.json({ success: false, error: 'phone is required' }, 400);
  if (!body.products || body.products.length === 0) {
    return c.json({ success: false, error: 'At least one product is required' }, 400);
  }

  // Step 1: Read current loyalty points
  const loyalty = await c.env.DB.prepare(
    'SELECT id, total_points FROM customer_loyalty WHERE user_id = ? AND phone = ?'
  ).bind(userId, body.phone).first() as { id: string; total_points: number } | null;

  const currentPoints = loyalty?.total_points || 0;

  // Step 2: Calculate totals
  const requestedRedeem = body.pointsRedeemed || 0;
  const redeemed = Math.min(requestedRedeem, currentPoints);

  let totalPointsEarned = 0;
  let grossPrice = 0;

  for (const product of body.products) {
    grossPrice += product.price * product.quantity;

    // Extract points from attributes (any key containing "points")
    const pointsEntry = product.attributes
      ? Object.entries(product.attributes).find(([k]) => k.toLowerCase().includes('points'))
      : undefined;
    const pointsPerItem = pointsEntry
      ? parseFloat(pointsEntry[1].replace(/[^0-9.]/g, '')) || 0
      : 0;
    totalPointsEarned += pointsPerItem * product.quantity;
  }

  const newTotalPoints = Math.max(currentPoints - redeemed + totalPointsEarned, 0);
  const totalPrice = Math.max(grossPrice - redeemed, 0);
  const timestamp = Date.now();

  // Step 3: Upsert loyalty points
  if (loyalty) {
    await c.env.DB.prepare(
      "UPDATE customer_loyalty SET total_points = ?, name = COALESCE(?, name), updated_at = datetime('now') WHERE id = ?"
    ).bind(newTotalPoints, body.customerName || null, loyalty.id).run();
  } else {
    await c.env.DB.prepare(
      'INSERT INTO customer_loyalty (id, user_id, phone, name, total_points) VALUES (?, ?, ?, ?, ?)'
    ).bind(crypto.randomUUID(), userId, body.phone, body.customerName || null, newTotalPoints).run();
  }

  // Step 4: Save checkout record
  const checkoutId = crypto.randomUUID();
  await c.env.DB.prepare(
    'INSERT INTO checkout_records (id, user_id, contact_id, items, gross_price, total_price, points_earned, points_redeemed) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(
    checkoutId,
    userId,
    body.phone,
    JSON.stringify(body.products.map(p => {
      const entry = p.attributes ? Object.entries(p.attributes).find(([k]) => k.toLowerCase().includes('points')) : undefined;
      const points = entry ? (parseFloat(entry[1].replace(/[^0-9.]/g, '')) || 0) * p.quantity : 0;
      return {
        name: p.name,
        price: p.price,
        quantity: p.quantity,
        category: '',
        description: '',
        attributes: p.attributes || {},
        totalPoints: points,
      };
    })),
    grossPrice,
    totalPrice,
    totalPointsEarned,
    redeemed
  ).run();

  // Step 5: Decrement inventory
  const inventoryStmts: D1PreparedStatement[] = [];
  for (const product of body.products) {
    inventoryStmts.push(
      c.env.DB.prepare(
        'UPDATE products SET quantity = MAX(quantity - ?, 0) WHERE id = ? AND user_id = ?'
      ).bind(product.quantity, product.id, userId)
    );
  }

  if (inventoryStmts.length > 0) {
    await c.env.DB.batch(inventoryStmts);
  }

  return c.json({
    success: true,
    checkout: {
      id: checkoutId,
      timestamp,
      grossPrice,
      totalPrice,
      pointsEarned: totalPointsEarned,
      pointsRedeemed: redeemed,
      newTotalPoints,
    },
  });
});

// GET /checkout/points - Fetch customer loyalty points
app.get('/points', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const phone = c.req.query('phone');
  if (!phone) return c.json({ success: false, error: 'phone query param required' }, 400);

  const loyalty = await c.env.DB.prepare(
    'SELECT total_points FROM customer_loyalty WHERE user_id = ? AND phone = ?'
  ).bind(userId, phone).first() as { total_points: number } | null;

  return c.json({ success: true, points: loyalty?.total_points || 0 });
});

// GET /checkout/history - Get checkout history for a customer
app.get('/history', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const phone = c.req.query('phone');
  if (!phone) return c.json({ success: false, error: 'phone query param required' }, 400);

  const { results } = await c.env.DB.prepare(
    'SELECT id, items, gross_price, total_price, points_earned, points_redeemed, created_at FROM checkout_records WHERE user_id = ? AND contact_id = ? ORDER BY created_at DESC LIMIT 50'
  ).bind(userId, phone).all();

  const records = results.map((row: any) => ({
    id: row.id,
    items: JSON.parse(row.items),
    grossPrice: row.gross_price,
    totalPrice: row.total_price,
    pointsEarned: row.points_earned,
    pointsRedeemed: row.points_redeemed,
    createdAt: row.created_at,
  }));

  return c.json({ success: true, data: records });
});

// GET /checkout/all - Get all customers with loyalty
app.get('/all', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const { results } = await c.env.DB.prepare(
    'SELECT phone, name, total_points, created_at, updated_at FROM customer_loyalty WHERE user_id = ? ORDER BY total_points DESC'
  ).bind(userId).all();

  return c.json({ success: true, data: results });
});

export { app as checkoutRoutes };
