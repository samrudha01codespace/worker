import { Hono } from 'hono';
import type { ProductsEnv } from '../index';
import { createCatalog, addProductToCatalog, updateProduct as metaUpdateProduct, deleteProduct as metaDeleteProduct, buildMetaProduct, MetaCommerceError } from '../services/meta-commerce';

type Variables = { userId: string; userEmail: string };

const app = new Hono<{ Bindings: ProductsEnv; Variables: Variables }>();

// ─── Sync Helpers ──────────────────────────────────

async function getShopConfig(db: D1Database, userId: string) {
  return db.prepare(
    'SELECT id, user_id, meta_business_id, meta_catalog_id, ig_user_id, page_id, page_access_token FROM user_shop_config WHERE user_id = ?'
  ).bind(userId).first() as {
    id: string; user_id: string; meta_business_id: string | null;
    meta_catalog_id: string | null; ig_user_id: string | null;
    page_id: string | null; page_access_token: string | null;
  } | null;
}

async function syncProductToMeta(
  db: D1Database,
  userId: string,
  product: { id: string; name: string; price: number; quantity: number; category?: string; description?: string; attributes?: Record<string, string>; image_url?: string; meta_product_id?: string | null; meta_catalog_id?: string | null }
): Promise<{ meta_product_id: string; meta_catalog_id: string } | null> {
  const config = await getShopConfig(db, userId);
  if (!config?.meta_catalog_id || !config?.page_access_token) {
    return null; // No catalog configured, skip sync
  }

  const catalogId = product.meta_catalog_id || config.meta_catalog_id;
  const accessToken = config.page_access_token;
  const metaProduct = buildMetaProduct(product);

  try {
    if (product.meta_product_id) {
      // Update existing product in Meta
      await metaUpdateProduct(product.meta_product_id, metaProduct, accessToken);
      return { meta_product_id: product.meta_product_id, meta_catalog_id: catalogId };
    } else {
      // Add new product to Meta
      const metaProductId = await addProductToCatalog(catalogId, metaProduct, accessToken);
      return { meta_product_id: metaProductId, meta_catalog_id: catalogId };
    }
  } catch (err) {
    const errorMsg = err instanceof MetaCommerceError ? err.message : err instanceof Error ? err.message : 'Unknown error';
    // Update product with sync error
    await db.prepare(
      "UPDATE products SET sync_status = 'failed', sync_error = ? WHERE id = ? AND user_id = ?"
    ).bind(errorMsg, product.id, userId).run();
    return null;
  }
}

// ─── Catalog Setup ─────────────────────────────────

// POST /products/catalog/setup - Link existing catalog or auto-create
app.post('/catalog/setup', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const body = await c.req.json() as {
    meta_business_id?: string;
    meta_catalog_id?: string;
    ig_user_id?: string;
    page_id?: string;
    page_access_token?: string;
    auto_create_catalog?: boolean;
    catalog_name?: string;
  };

  // Get existing config
  const existing = await getShopConfig(c.env.DB, userId);

  let catalogId = body.meta_catalog_id || existing?.meta_catalog_id || null;
  let businessId = body.meta_business_id || existing?.meta_business_id || null;
  const igUserId = body.ig_user_id || existing?.ig_user_id || null;
  const pageId = body.page_id || existing?.page_id || null;
  const pageAccessToken = body.page_access_token || existing?.page_access_token || null;

  // Auto-create catalog if requested and no catalog ID provided
  if (body.auto_create_catalog && !catalogId && businessId && pageAccessToken) {
    try {
      const catalogName = body.catalog_name || 'SMMS Shop - Products';
      catalogId = await createCatalog(businessId, catalogName, pageAccessToken);
    } catch (err) {
      const msg = err instanceof MetaCommerceError ? err.message : 'Failed to create catalog';
      return c.json({ success: false, error: msg }, 500);
    }
  }

  if (!catalogId) {
    return c.json({ success: false, error: 'meta_catalog_id is required (or set auto_create_catalog: true)' }, 400);
  }

  // Upsert shop config
  if (existing) {
    await c.env.DB.prepare(
      "UPDATE user_shop_config SET meta_business_id = COALESCE(?, meta_business_id), meta_catalog_id = ?, ig_user_id = COALESCE(?, ig_user_id), page_id = COALESCE(?, page_id), page_access_token = COALESCE(?, page_access_token), updated_at = datetime('now') WHERE user_id = ?"
    ).bind(businessId, catalogId, igUserId, pageId, pageAccessToken, userId).run();
  } else {
    await c.env.DB.prepare(
      'INSERT INTO user_shop_config (id, user_id, meta_business_id, meta_catalog_id, ig_user_id, page_id, page_access_token) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(crypto.randomUUID(), userId, businessId, catalogId, igUserId, pageId, pageAccessToken).run();
  }

  return c.json({ success: true, meta_catalog_id: catalogId, message: 'Shop catalog configured' });
});

// GET /products/catalog/setup - Get current shop config
app.get('/catalog/setup', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const config = await getShopConfig(c.env.DB, userId);
  if (!config) {
    return c.json({ success: true, configured: false });
  }

  return c.json({
    success: true,
    configured: true,
    meta_business_id: config.meta_business_id,
    meta_catalog_id: config.meta_catalog_id,
    ig_user_id: config.ig_user_id,
    page_id: config.page_id,
  });
});

// ─── Product Sync ──────────────────────────────────

// POST /products/sync - Sync all pending/failed products
app.post('/sync', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const config = await getShopConfig(c.env.DB, userId);
  if (!config?.meta_catalog_id || !config?.page_access_token) {
    return c.json({ success: false, error: 'Shop catalog not configured. Call POST /products/catalog/setup first.' }, 400);
  }

  // Get all products that need syncing
  const { results } = await c.env.DB.prepare(
    "SELECT id, name, price, quantity, category, description, attributes, image_url, meta_product_id, meta_catalog_id, sync_status FROM products WHERE user_id = ? AND (sync_status = 'not_synced' OR sync_status = 'failed' OR sync_status IS NULL)"
  ).bind(userId).all();

  if (results.length === 0) {
    return c.json({ success: true, message: 'All products already synced', synced: 0, failed: 0 });
  }

  let synced = 0;
  let failed = 0;

  for (const row of results) {
    const product = {
      id: row.id as string,
      name: row.name as string,
      price: row.price as number,
      quantity: row.quantity as number,
      category: (row.category as string) || undefined,
      description: (row.description as string) || undefined,
      attributes: row.attributes ? JSON.parse(row.attributes as string) : undefined,
      image_url: (row.image_url as string) || undefined,
      meta_product_id: row.meta_product_id as string | null,
      meta_catalog_id: row.meta_catalog_id as string | null,
    };

    // Update status to pending
    await c.env.DB.prepare(
      "UPDATE products SET sync_status = 'pending', sync_error = NULL WHERE id = ? AND user_id = ?"
    ).bind(product.id, userId).run();

    const result = await syncProductToMeta(c.env.DB, userId, product);

    if (result) {
      await c.env.DB.prepare(
        "UPDATE products SET sync_status = 'synced', meta_product_id = ?, meta_catalog_id = ?, last_synced_at = datetime('now'), sync_error = NULL WHERE id = ? AND user_id = ?"
      ).bind(result.meta_product_id, result.meta_catalog_id, product.id, userId).run();
      synced++;
    } else {
      failed++;
    }
  }

  return c.json({ success: true, message: `Sync complete: ${synced} synced, ${failed} failed`, synced, failed });
});

// POST /products/:id/sync - Sync single product
app.post('/:id/sync', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const id = c.req.param('id');
  const row = await c.env.DB.prepare(
    'SELECT id, name, price, quantity, category, description, attributes, image_url, meta_product_id, meta_catalog_id FROM products WHERE id = ? AND user_id = ?'
  ).bind(id, userId).first();

  if (!row) return c.json({ success: false, error: 'Product not found' }, 404);

  // Update status to pending
  await c.env.DB.prepare(
    "UPDATE products SET sync_status = 'pending', sync_error = NULL WHERE id = ? AND user_id = ?"
  ).bind(id, userId).run();

  const product = {
    id: row.id as string,
    name: row.name as string,
    price: row.price as number,
    quantity: row.quantity as number,
    category: (row.category as string) || undefined,
    description: (row.description as string) || undefined,
    attributes: row.attributes ? JSON.parse(row.attributes as string) : undefined,
    image_url: (row.image_url as string) || undefined,
    meta_product_id: row.meta_product_id as string | null,
    meta_catalog_id: row.meta_catalog_id as string | null,
  };

  const result = await syncProductToMeta(c.env.DB, userId, product);

  if (result) {
    await c.env.DB.prepare(
      "UPDATE products SET sync_status = 'synced', meta_product_id = ?, meta_catalog_id = ?, last_synced_at = datetime('now'), sync_error = NULL WHERE id = ? AND user_id = ?"
    ).bind(result.meta_product_id, result.meta_catalog_id, id, userId).run();

    return c.json({ success: true, message: 'Product synced', meta_product_id: result.meta_product_id });
  } else {
    const updated = await c.env.DB.prepare(
      'SELECT sync_error FROM products WHERE id = ? AND user_id = ?'
    ).bind(id, userId).first() as { sync_error: string | null } | null;

    return c.json({ success: false, error: 'Sync failed', sync_error: updated?.sync_error || 'Unknown error' }, 500);
  }
});

// ─── Product CRUD (with sync) ──────────────────────

// GET /products - Fetch all products
app.get('/', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const { results } = await c.env.DB.prepare(
    'SELECT id, name, price, quantity, category, description, attributes, image_url, meta_catalog_id, meta_product_id, sync_status, last_synced_at, sync_error, created_at FROM products WHERE user_id = ? ORDER BY created_at DESC'
  ).bind(userId).all();

  const products = results.map((row: any) => ({
    id: row.id,
    name: row.name,
    price: row.price,
    quantity: row.quantity,
    category: row.category || '',
    description: row.description || '',
    attributes: row.attributes ? JSON.parse(row.attributes) : {},
    image_url: row.image_url || '',
    meta_catalog_id: row.meta_catalog_id,
    meta_product_id: row.meta_product_id,
    sync_status: row.sync_status || 'not_synced',
    last_synced_at: row.last_synced_at,
    sync_error: row.sync_error,
    created_at: row.created_at,
  }));

  return c.json({ success: true, data: products });
});

// GET /products/categories - Get all unique categories
app.get('/categories', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const { results } = await c.env.DB.prepare(
    'SELECT DISTINCT category FROM products WHERE user_id = ? AND category != "" ORDER BY category'
  ).bind(userId).all();

  return c.json({ success: true, data: results.map((r: any) => r.category) });
});

// GET /products/search - Search products
app.get('/search', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const q = c.req.query('q') || '';
  const category = c.req.query('category');

  let query = 'SELECT id, name, price, quantity, category, description, attributes, image_url, meta_catalog_id, meta_product_id, sync_status, last_synced_at, sync_error, created_at FROM products WHERE user_id = ?';
  const params: any[] = [userId];

  if (q) {
    query += ' AND (name LIKE ? OR description LIKE ? OR category LIKE ?)';
    const like = `%${q}%`;
    params.push(like, like, like);
  }

  if (category) {
    query += ' AND category = ?';
    params.push(category);
  }

  query += ' ORDER BY created_at DESC';

  const { results } = await c.env.DB.prepare(query).bind(...params).all();

  const products = results.map((row: any) => ({
    id: row.id,
    name: row.name,
    price: row.price,
    quantity: row.quantity,
    category: row.category || '',
    description: row.description || '',
    attributes: row.attributes ? JSON.parse(row.attributes) : {},
    image_url: row.image_url || '',
    meta_catalog_id: row.meta_catalog_id,
    meta_product_id: row.meta_product_id,
    sync_status: row.sync_status || 'not_synced',
    last_synced_at: row.last_synced_at,
    sync_error: row.sync_error,
    created_at: row.created_at,
  }));

  return c.json({ success: true, data: products });
});

// GET /products/:id - Fetch single product
app.get('/:id', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const id = c.req.param('id');
  const row = await c.env.DB.prepare(
    'SELECT id, name, price, quantity, category, description, attributes, image_url, meta_catalog_id, meta_product_id, sync_status, last_synced_at, sync_error, created_at FROM products WHERE id = ? AND user_id = ?'
  ).bind(id, userId).first();

  if (!row) return c.json({ success: false, error: 'Product not found' }, 404);

  return c.json({
    success: true,
    data: {
      id: row.id,
      name: row.name,
      price: row.price,
      quantity: row.quantity,
      category: row.category || '',
      description: row.description || '',
      attributes: row.attributes ? JSON.parse(row.attributes as string) : {},
      image_url: row.image_url || '',
      meta_catalog_id: row.meta_catalog_id,
      meta_product_id: row.meta_product_id,
      sync_status: row.sync_status || 'not_synced',
      last_synced_at: row.last_synced_at,
      sync_error: row.sync_error,
      created_at: row.created_at,
    },
  });
});

// PUT /products - Replace entire inventory
app.put('/', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const { products } = await c.req.json() as { products: Array<{
    id?: string;
    name: string;
    price: number;
    quantity: number;
    category?: string;
    description?: string;
    attributes?: Record<string, string>;
    image_url?: string;
  }> };

  if (!Array.isArray(products)) {
    return c.json({ success: false, error: 'products must be an array' }, 400);
  }

  // Delete existing products for this user
  await c.env.DB.prepare('DELETE FROM products WHERE user_id = ?').bind(userId).run();

  // Insert new products
  const stmts: D1PreparedStatement[] = [];
  for (const p of products) {
    const id = p.id || crypto.randomUUID();
    stmts.push(
      c.env.DB.prepare(
        'INSERT INTO products (id, user_id, name, price, quantity, category, description, attributes, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(
        id, userId, p.name, p.price, p.quantity || 0, p.category || '',
        p.description || '', JSON.stringify(p.attributes || {}), p.image_url || ''
      )
    );
  }

  for (let i = 0; i < stmts.length; i += 50) {
    await c.env.DB.batch(stmts.slice(i, i + 50));
  }

  return c.json({ success: true, message: `${products.length} products saved` });
});

// POST /products - Create single product (auto-syncs)
app.post('/', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const body = await c.req.json() as {
    name: string;
    price: number;
    quantity?: number;
    category?: string;
    description?: string;
    attributes?: Record<string, string>;
    image_url?: string;
  };

  if (!body.name) return c.json({ success: false, error: 'name is required' }, 400);
  if (body.price === undefined || body.price < 0) return c.json({ success: false, error: 'price is required and must be >= 0' }, 400);

  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    'INSERT INTO products (id, user_id, name, price, quantity, category, description, attributes, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(
    id, userId, body.name, body.price, body.quantity || 0, body.category || '',
    body.description || '', JSON.stringify(body.attributes || {}), body.image_url || ''
  ).run();

  // Auto-sync to Meta if catalog is configured
  const syncResult = await syncProductToMeta(c.env.DB, userId, {
    id, name: body.name, price: body.price, quantity: body.quantity || 0,
    category: body.category, description: body.description,
    attributes: body.attributes, image_url: body.image_url,
  });

  if (syncResult) {
    await c.env.DB.prepare(
      "UPDATE products SET sync_status = 'synced', meta_product_id = ?, meta_catalog_id = ?, last_synced_at = datetime('now') WHERE id = ? AND user_id = ?"
    ).bind(syncResult.meta_product_id, syncResult.meta_catalog_id, id, userId).run();
  }

  return c.json({ success: true, data: { id, ...body, sync_status: syncResult ? 'synced' : 'not_synced' } }, 201);
});

// PUT /products/:id - Update single product (auto-syncs)
app.put('/:id', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const id = c.req.param('id');
  const body = await c.req.json() as {
    name?: string;
    price?: number;
    quantity?: number;
    category?: string;
    description?: string;
    attributes?: Record<string, string>;
    image_url?: string;
  };

  const existing = await c.env.DB.prepare(
    'SELECT id, name, price, quantity, category, description, attributes, image_url, meta_product_id, meta_catalog_id FROM products WHERE id = ? AND user_id = ?'
  ).bind(id, userId).first() as any;
  if (!existing) return c.json({ success: false, error: 'Product not found' }, 404);

  const updates: string[] = [];
  const values: any[] = [];

  if (body.name !== undefined) { updates.push('name = ?'); values.push(body.name); }
  if (body.price !== undefined) { updates.push('price = ?'); values.push(body.price); }
  if (body.quantity !== undefined) { updates.push('quantity = ?'); values.push(body.quantity); }
  if (body.category !== undefined) { updates.push('category = ?'); values.push(body.category); }
  if (body.description !== undefined) { updates.push('description = ?'); values.push(body.description); }
  if (body.attributes !== undefined) { updates.push('attributes = ?'); values.push(JSON.stringify(body.attributes)); }
  if (body.image_url !== undefined) { updates.push('image_url = ?'); values.push(body.image_url); }

  if (updates.length === 0) return c.json({ success: false, error: 'No fields to update' }, 400);

  // Mark as pending sync if relevant fields changed
  const syncFieldsChanged = body.name !== undefined || body.price !== undefined || body.image_url !== undefined || body.description !== undefined;
  if (syncFieldsChanged && existing.meta_product_id) {
    updates.push("sync_status = 'pending'");
  }

  values.push(id, userId);
  await c.env.DB.prepare(`UPDATE products SET ${updates.join(', ')} WHERE id = ? AND user_id = ?`).bind(...values).run();

  // Auto-sync if meta_product_id exists
  if (existing.meta_product_id) {
    const updatedProduct = {
      id, name: body.name ?? existing.name, price: body.price ?? existing.price,
      quantity: body.quantity ?? existing.quantity, category: body.category ?? existing.category,
      description: body.description ?? existing.description,
      attributes: body.attributes ?? (existing.attributes ? JSON.parse(existing.attributes) : undefined),
      image_url: body.image_url ?? existing.image_url,
      meta_product_id: existing.meta_product_id, meta_catalog_id: existing.meta_catalog_id,
    };

    const syncResult = await syncProductToMeta(c.env.DB, userId, updatedProduct);
    if (syncResult) {
      await c.env.DB.prepare(
        "UPDATE products SET sync_status = 'synced', last_synced_at = datetime('now'), sync_error = NULL WHERE id = ? AND user_id = ?"
      ).bind(id, userId).run();
    }
  }

  return c.json({ success: true, message: 'Product updated' });
});

// DELETE /products/:id - Delete single product (removes from Meta)
app.delete('/:id', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const id = c.req.param('id');
  const row = await c.env.DB.prepare(
    'SELECT id, meta_product_id FROM products WHERE id = ? AND user_id = ?'
  ).bind(id, userId).first() as { id: string; meta_product_id: string | null } | null;

  if (!row) return c.json({ success: false, error: 'Product not found' }, 404);

  // Delete from Meta if synced
  if (row.meta_product_id) {
    const config = await getShopConfig(c.env.DB, userId);
    if (config?.page_access_token) {
      try {
        await metaDeleteProduct(row.meta_product_id, config.page_access_token);
      } catch {
        // Log but don't fail local delete
        console.error('Failed to delete product from Meta catalog');
      }
    }
  }

  const result = await c.env.DB.prepare('DELETE FROM products WHERE id = ? AND user_id = ?').bind(id, userId).run();
  if (result.meta.changes === 0) return c.json({ success: false, error: 'Product not found' }, 404);

  return c.json({ success: true, message: 'Product deleted' });
});

// POST /products/bulk - Bulk create products
app.post('/bulk', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const { products } = await c.req.json() as { products: Array<{
    name: string;
    price: number;
    quantity?: number;
    category?: string;
    description?: string;
    attributes?: Record<string, string>;
    image_url?: string;
  }> };

  if (!Array.isArray(products) || products.length === 0) {
    return c.json({ success: false, error: 'products array is required' }, 400);
  }

  const stmts: D1PreparedStatement[] = [];
  for (const p of products) {
    const id = crypto.randomUUID();
    stmts.push(
      c.env.DB.prepare(
        'INSERT INTO products (id, user_id, name, price, quantity, category, description, attributes, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(
        id, userId, p.name, p.price, p.quantity || 0, p.category || '',
        p.description || '', JSON.stringify(p.attributes || {}), p.image_url || ''
      )
    );
  }

  for (let i = 0; i < stmts.length; i += 50) {
    await c.env.DB.batch(stmts.slice(i, i + 50));
  }

  return c.json({ success: true, message: `${products.length} products created` }, 201);
});

export { app as productsRoutes };
