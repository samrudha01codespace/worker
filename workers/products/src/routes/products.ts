import { Hono } from 'hono';
import type { ProductsEnv } from '../index';
import { createCatalog, addProductToCatalog, addProductsBatchToCatalog, deleteProduct as metaDeleteProduct, buildMetaProduct, MetaCommerceError, getUserInfo, getUserBusinesses, getUserPages, getCatalogs, getCatalogProductUrls, retryWithBackoff, isRateLimitError, checkBatchRequestStatus, createProductSet, getProductSets, deleteProductSet } from '../services/meta-commerce';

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

async function getFacebookToken(db: D1Database, userId: string, fallback?: string | null): Promise<string | null> {
  const tokenRow = await db.prepare(
    'SELECT access_token FROM oauth_tokens WHERE user_id = ? AND platform = ?'
  ).bind(userId, 'facebook').first() as { access_token: string } | null;
  return tokenRow?.access_token || fallback || null;
}

async function ensureBusinessId(
  db: D1Database,
  userId: string,
  config: { meta_business_id: string | null } | null,
  accessToken: string
): Promise<string | null> {
  if (config?.meta_business_id) return config.meta_business_id;

  const userInfo = await getUserInfo(accessToken);
  const businesses = await getUserBusinesses(userInfo.id, accessToken);
  if (businesses.length === 0) return null;

  const businessId = businesses[0].id;
  if (config) {
    await db.prepare(
      "UPDATE user_shop_config SET meta_business_id = ?, updated_at = datetime('now') WHERE user_id = ?"
    ).bind(businessId, userId).run();
  } else {
    await db.prepare(
      'INSERT INTO user_shop_config (id, user_id, meta_business_id) VALUES (?, ?, ?)'
    ).bind(crypto.randomUUID(), userId, businessId).run();
  }
  return businessId;
}

async function syncProductToMeta(
  db: D1Database,
  userId: string,
  product: {
    id: string; name: string; price: number; quantity: number; category?: string; description?: string;
    attributes?: Record<string, string>; image_url?: string; product_url?: string; meta_product_id?: string | null; meta_catalog_id?: string | null;
    sale_price?: number | null; sale_price_start?: string | null; sale_price_end?: string | null;
  }
): Promise<{ meta_product_id: string; meta_catalog_id: string } | null> {
  try {
    const config = await getShopConfig(db, userId);
    if (!config?.meta_catalog_id) {
      console.log(`[Sync] No catalog configured for user ${userId}`);
      await db.prepare(
        "UPDATE products SET sync_status = 'failed', sync_error = ? WHERE id = ? AND user_id = ?"
      ).bind('No catalog configured', product.id, userId).run();
      return null;
    }

    // Get user's Facebook access token for catalog management
    const tokenRow = await db.prepare(
      'SELECT access_token FROM oauth_tokens WHERE user_id = ? AND platform = ?'
    ).bind(userId, 'facebook').first() as { access_token: string } | null;

    const accessToken = tokenRow?.access_token || config.page_access_token;
    if (!accessToken) {
      console.log(`[Sync] No access token available for user ${userId}`);
      await db.prepare(
        "UPDATE products SET sync_status = 'failed', sync_error = ? WHERE id = ? AND user_id = ?"
      ).bind('No access token available', product.id, userId).run();
      return null;
    }

    const catalogId = product.meta_catalog_id || config.meta_catalog_id;

    // Backfill product_url from the existing FB catalog item (e.g. set via Commerce Manager)
    // so sync doesn't overwrite a real link with the placeholder.
    if (!product.product_url) {
      try {
        const catalogUrls = await getCatalogProductUrls(catalogId, accessToken);
        const existingUrl = catalogUrls[product.id];
        if (existingUrl) {
          product.product_url = existingUrl;
          await db.prepare(
            'UPDATE products SET product_url = ? WHERE id = ? AND user_id = ?'
          ).bind(existingUrl, product.id, userId).run();
        }
      } catch (e) {
        console.log('[Sync] Could not backfill product_url from catalog:', e instanceof Error ? e.message : e);
      }
    }

    const metaProduct = buildMetaProduct(product);

    console.log(`[Sync] Syncing product ${product.name} to catalog ${catalogId}`);

    // items_batch UPDATE is an upsert: it creates new items and updates existing ones.
    // The retailer id (our product id) identifies the item in the catalog.
    const handle = await addProductToCatalog(catalogId, metaProduct, accessToken);
    if (!handle) {
      throw new Error('No batch handle returned from Meta API');
    }
    return { meta_product_id: product.id, meta_catalog_id: catalogId };
  } catch (err) {
    const errorMsg = err instanceof MetaCommerceError
      ? `[${err.type} code=${err.code}] ${err.message}`
      : err instanceof Error ? err.message : 'Unknown error';
    console.error(`[Sync] Failed to sync product ${product.name}: ${errorMsg}`);
    // Update product with sync error
    await db.prepare(
      "UPDATE products SET sync_status = 'failed', sync_error = ? WHERE id = ? AND user_id = ?"
    ).bind(errorMsg, product.id, userId).run();
    return null;
  }
}

// ─── Catalog Setup ─────────────────────────────────

// POST /products/catalog/setup - Auto-configure catalog from connected Meta account
app.post('/catalog/setup', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const body = await c.req.json() as {
    catalog_name?: string;
    meta_catalog_id?: string;
    meta_business_id?: string;
    page_id?: string;
  };

  // Get existing config
  const existing = await getShopConfig(c.env.DB, userId);

  // If already configured, return existing config
  if (existing?.meta_catalog_id) {
    return c.json({
      success: true,
      configured: true,
      meta_business_id: existing.meta_business_id,
      meta_catalog_id: existing.meta_catalog_id,
      ig_user_id: existing.ig_user_id,
      page_id: existing.page_id,
      message: 'Shop catalog already configured'
    });
  }

  // Manual mode: if meta_catalog_id is provided directly, save it and skip auto-detect
  if (body.meta_catalog_id) {
    const businessId = body.meta_business_id || existing?.meta_business_id || null;
    const pageId = body.page_id || existing?.page_id || null;

    if (existing) {
      await c.env.DB.prepare(
        "UPDATE user_shop_config SET meta_business_id = COALESCE(?, meta_business_id), meta_catalog_id = ?, page_id = COALESCE(?, page_id), updated_at = datetime('now') WHERE user_id = ?"
      ).bind(businessId, body.meta_catalog_id, pageId, userId).run();
    } else {
      await c.env.DB.prepare(
        'INSERT INTO user_shop_config (id, user_id, meta_business_id, meta_catalog_id, page_id) VALUES (?, ?, ?, ?, ?)'
      ).bind(crypto.randomUUID(), userId, businessId, body.meta_catalog_id, pageId).run();
    }

    return c.json({
      success: true,
      configured: true,
      meta_business_id: businessId,
      meta_catalog_id: body.meta_catalog_id,
      page_id: pageId,
      message: 'Shop catalog configured manually'
    });
  }

  // Auto-detect mode
  const catalogName = body.catalog_name || 'SMMS Shop - Products';

  // Fetch user's Facebook access token from oauth_tokens table
  const tokenRow = await c.env.DB.prepare(
    'SELECT access_token FROM oauth_tokens WHERE user_id = ? AND platform = ?'
  ).bind(userId, 'facebook').first() as { access_token: string } | null;

  if (!tokenRow?.access_token) {
    return c.json({ success: false, error: 'Facebook account not connected. Please connect Meta first in Setup.' }, 400);
  }

  const fbToken = tokenRow.access_token;

  try {
    // Step 1: Get user info
    const userInfo = await getUserInfo(fbToken);
    console.log(`[CatalogSetup] User: ${userInfo.name} (${userInfo.id})`);

    // Step 2: Get user's businesses
    const businesses = await getUserBusinesses(userInfo.id, fbToken);
    console.log(`[CatalogSetup] Found ${businesses.length} businesses:`, businesses);
    
    if (businesses.length === 0) {
      return c.json({ 
        success: false, 
        error: 'No Meta Business Account found. Please create a Business Account in Meta Business Suite (https://business.facebook.com) first, then try again.' 
      }, 400);
    }
    const businessId = businesses[0].id;
    const businessName = businesses[0].name;
    console.log(`[CatalogSetup] Business: ${businessName} (${businessId})`);

    // Step 3: Get user's pages with Instagram accounts
    const pages = await getUserPages(fbToken);
    if (pages.length === 0) {
      return c.json({ success: false, error: 'No Facebook Page found. Please create a Facebook Page first.' }, 400);
    }

    // Find page with Instagram account, or use first page
    const pageWithIg = pages.find(p => p.instagram_business_account);
    const selectedPage = pageWithIg || pages[0];
    const pageId = selectedPage.id;
    const pageAccessToken = selectedPage.access_token;
    const igUserId = selectedPage.instagram_business_account?.id || null;
    console.log(`[CatalogSetup] Page: ${selectedPage.name} (${pageId}), Instagram: ${igUserId || 'none'}`);

    // Step 4: Check for existing catalogs first
    let catalogId: string;
    try {
      // Use fbToken (user token) to list catalogs, not pageAccessToken
      const existingCatalogs = await getCatalogs(businessId, fbToken);
      console.log(`[CatalogSetup] Found ${existingCatalogs.length} existing catalogs`);
      
      if (existingCatalogs.length > 0) {
        // Use the first existing catalog
        catalogId = existingCatalogs[0].id;
        console.log(`[CatalogSetup] Using existing catalog: ${catalogId} (${existingCatalogs[0].name})`);
      } else {
        // Create a new catalog
        catalogId = await createCatalog(businessId, catalogName, pageAccessToken);
        console.log(`[CatalogSetup] Created new catalog: ${catalogId}`);
      }
    } catch (err) {
      console.error('[CatalogSetup] Catalog operation error:', err);
      const msg = err instanceof MetaCommerceError ? err.message : 'Failed to setup catalog';
      
      // Provide more helpful error message
      if (msg.includes('does not exist') || msg.includes('missing permissions')) {
        return c.json({ 
          success: false, 
          error: `Failed to setup catalog. This usually means:\n1. Your Facebook account doesn't have a Business Manager account\n2. Your app doesn't have catalog_management permission\n\nPlease ensure you have:\n- Created a Business Account at https://business.facebook.com\n- Enabled "Manage products with Catalog API" in your Meta App's Use Cases\n- Reconnect your Meta account to get fresh permissions`
        }, 500);
      }
      return c.json({ success: false, error: `Failed to setup catalog: ${msg}` }, 500);
    }

    // Step 5: Save config
    if (existing) {
      await c.env.DB.prepare(
        "UPDATE user_shop_config SET meta_business_id = ?, meta_catalog_id = ?, ig_user_id = ?, page_id = ?, page_access_token = ?, updated_at = datetime('now') WHERE user_id = ?"
      ).bind(businessId, catalogId, igUserId, pageId, pageAccessToken, userId).run();
    } else {
      await c.env.DB.prepare(
        'INSERT INTO user_shop_config (id, user_id, meta_business_id, meta_catalog_id, ig_user_id, page_id, page_access_token) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).bind(crypto.randomUUID(), userId, businessId, catalogId, igUserId, pageId, pageAccessToken).run();
    }

    return c.json({
      success: true,
      configured: true,
      meta_business_id: businessId,
      meta_catalog_id: catalogId,
      ig_user_id: igUserId,
      page_id: pageId,
      message: 'Shop catalog configured successfully'
    });
  } catch (err) {
    console.error('[CatalogSetup] Error:', err);
    const msg = err instanceof Error ? err.message : 'Failed to auto-configure catalog';
    return c.json({ success: false, error: msg }, 500);
  }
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

// ─── Multi-Catalog ─────────────────────────────────

// GET /products/catalog/list - List Meta catalogs for the user's business
app.get('/catalog/list', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const config = await getShopConfig(c.env.DB, userId);
  const accessToken = await getFacebookToken(c.env.DB, userId, config?.page_access_token);
  if (!accessToken) {
    return c.json({ success: false, error: 'Facebook account not connected. Please connect Meta first in Setup.' }, 400);
  }

  try {
    const businessId = await ensureBusinessId(c.env.DB, userId, config, accessToken);
    if (!businessId) {
      return c.json({
        success: false,
        error: 'No Meta Business Account found. Please create a Business Account in Meta Business Suite first.',
      }, 400);
    }

    const catalogs = await getCatalogs(businessId, accessToken);
    const activeCatalogId = config?.meta_catalog_id || null;

    return c.json({
      success: true,
      catalogs: catalogs.map((cat) => ({
        id: cat.id,
        name: cat.name,
        product_count: cat.product_count ?? 0,
        is_active: cat.id === activeCatalogId,
      })),
    });
  } catch (err) {
    const msg = err instanceof MetaCommerceError ? err.message : err instanceof Error ? err.message : 'Failed to list catalogs';
    return c.json({ success: false, error: msg }, 500);
  }
});

// POST /products/catalog/create - Create a new Meta catalog
app.post('/catalog/create', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const body = await c.req.json() as { name?: string; set_active?: boolean };
  if (!body.name) {
    return c.json({ success: false, error: 'name is required' }, 400);
  }

  const config = await getShopConfig(c.env.DB, userId);
  const accessToken = await getFacebookToken(c.env.DB, userId, config?.page_access_token);
  if (!accessToken) {
    return c.json({ success: false, error: 'Facebook account not connected. Please connect Meta first in Setup.' }, 400);
  }

  try {
    const businessId = await ensureBusinessId(c.env.DB, userId, config, accessToken);
    if (!businessId) {
      return c.json({
        success: false,
        error: 'No Meta Business Account found. Please create a Business Account in Meta Business Suite first.',
      }, 400);
    }

    const catalogId = await createCatalog(businessId, body.name, accessToken);

    if (body.set_active) {
      const existing = await getShopConfig(c.env.DB, userId);
      if (existing) {
        await c.env.DB.prepare(
          "UPDATE user_shop_config SET meta_catalog_id = ?, updated_at = datetime('now') WHERE user_id = ?"
        ).bind(catalogId, userId).run();
      } else {
        await c.env.DB.prepare(
          'INSERT INTO user_shop_config (id, user_id, meta_business_id, meta_catalog_id) VALUES (?, ?, ?, ?)'
        ).bind(crypto.randomUUID(), userId, businessId, catalogId).run();
      }
    }

    return c.json({ success: true, catalog_id: catalogId, name: body.name });
  } catch (err) {
    const msg = err instanceof MetaCommerceError ? err.message : err instanceof Error ? err.message : 'Failed to create catalog';
    return c.json({ success: false, error: msg }, 500);
  }
});

// POST /products/catalog/select - Set active Meta catalog
app.post('/catalog/select', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const body = await c.req.json() as { catalog_id?: string };
  if (!body.catalog_id) {
    return c.json({ success: false, error: 'catalog_id is required' }, 400);
  }

  const existing = await getShopConfig(c.env.DB, userId);
  if (existing) {
    await c.env.DB.prepare(
      "UPDATE user_shop_config SET meta_catalog_id = ?, updated_at = datetime('now') WHERE user_id = ?"
    ).bind(body.catalog_id, userId).run();
  } else {
    await c.env.DB.prepare(
      'INSERT INTO user_shop_config (id, user_id, meta_catalog_id) VALUES (?, ?, ?)'
    ).bind(crypto.randomUUID(), userId, body.catalog_id).run();
  }

  return c.json({ success: true, meta_catalog_id: body.catalog_id });
});

// ─── Meta Product Sets ─────────────────────────────

// GET /products/sets - List product sets on active catalog
app.get('/sets', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const config = await getShopConfig(c.env.DB, userId);
  if (!config?.meta_catalog_id) {
    return c.json({ success: false, error: 'Shop catalog not configured. Call POST /products/catalog/setup first.' }, 400);
  }

  const accessToken = await getFacebookToken(c.env.DB, userId, config.page_access_token);
  if (!accessToken) {
    return c.json({ success: false, error: 'No access token available' }, 400);
  }

  try {
    const sets = await getProductSets(config.meta_catalog_id, accessToken);
    return c.json({
      success: true,
      sets: sets.map((s) => ({
        id: s.id,
        name: s.name,
        product_count: s.product_count ?? 0,
      })),
    });
  } catch (err) {
    const msg = err instanceof MetaCommerceError ? err.message : err instanceof Error ? err.message : 'Failed to list product sets';
    return c.json({ success: false, error: msg }, 500);
  }
});

// POST /products/sets - Create product set from product retailer ids
app.post('/sets', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const body = await c.req.json() as { name?: string; product_ids?: string[] };
  if (!body.name || !Array.isArray(body.product_ids) || body.product_ids.length === 0) {
    return c.json({ success: false, error: 'name and product_ids are required' }, 400);
  }

  const config = await getShopConfig(c.env.DB, userId);
  if (!config?.meta_catalog_id) {
    return c.json({ success: false, error: 'Shop catalog not configured. Call POST /products/catalog/setup first.' }, 400);
  }

  const accessToken = await getFacebookToken(c.env.DB, userId, config.page_access_token);
  if (!accessToken) {
    return c.json({ success: false, error: 'No access token available' }, 400);
  }

  try {
    const setId = await createProductSet(config.meta_catalog_id, body.name, body.product_ids, accessToken);
    return c.json({ success: true, set_id: setId, name: body.name });
  } catch (err) {
    const msg = err instanceof MetaCommerceError ? err.message : err instanceof Error ? err.message : 'Failed to create product set';
    return c.json({ success: false, error: msg }, 500);
  }
});

// DELETE /products/sets/:id - Delete a product set
app.delete('/sets/:id', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const setId = c.req.param('id');
  const config = await getShopConfig(c.env.DB, userId);
  const accessToken = await getFacebookToken(c.env.DB, userId, config?.page_access_token);
  if (!accessToken) {
    return c.json({ success: false, error: 'No access token available' }, 400);
  }

  try {
    await deleteProductSet(setId, accessToken);
    return c.json({ success: true });
  } catch (err) {
    const msg = err instanceof MetaCommerceError ? err.message : err instanceof Error ? err.message : 'Failed to delete product set';
    return c.json({ success: false, error: msg }, 500);
  }
});

// ─── Offers (sale price) ───────────────────────────

// POST /products/offers - Set or clear sale prices on products
app.post('/offers', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const body = await c.req.json() as {
    product_ids?: string[];
    sale_price?: number;
    discount_percent?: number;
    start_date?: string;
    end_date?: string;
    clear?: boolean;
  };

  if (!Array.isArray(body.product_ids) || body.product_ids.length === 0) {
    return c.json({ success: false, error: 'product_ids is required' }, 400);
  }

  const placeholders = body.product_ids.map(() => '?').join(',');
  const { results } = await c.env.DB.prepare(
    `SELECT id, price FROM products WHERE user_id = ? AND id IN (${placeholders})`
  ).bind(userId, ...body.product_ids).all();

  let updated = 0;
  for (const row of results) {
    if (body.clear) {
      await c.env.DB.prepare(
        "UPDATE products SET sale_price = NULL, sale_price_start = NULL, sale_price_end = NULL, sync_status = 'not_synced' WHERE id = ? AND user_id = ?"
      ).bind(row.id, userId).run();
    } else {
      let salePrice: number | null = null;
      if (body.sale_price != null) {
        salePrice = Math.round(body.sale_price * 100) / 100;
      } else if (body.discount_percent != null) {
        const price = row.price as number;
        salePrice = Math.round(price * (1 - body.discount_percent / 100) * 100) / 100;
      }

      await c.env.DB.prepare(
        "UPDATE products SET sale_price = ?, sale_price_start = ?, sale_price_end = ?, sync_status = 'not_synced' WHERE id = ? AND user_id = ?"
      ).bind(
        salePrice,
        body.start_date || null,
        body.end_date || null,
        row.id,
        userId
      ).run();
    }
    updated++;
  }

  return c.json({ success: true, updated });
});

// ─── Bulk Edit ─────────────────────────────────────

// POST /products/bulk-edit - Bulk update product fields
app.post('/bulk-edit', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const body = await c.req.json() as {
    product_ids?: string[];
    price?: number;
    price_change_percent?: number;
    quantity?: number;
    category?: string;
  };

  if (!Array.isArray(body.product_ids) || body.product_ids.length === 0) {
    return c.json({ success: false, error: 'product_ids is required' }, 400);
  }

  const placeholders = body.product_ids.map(() => '?').join(',');
  const { results } = await c.env.DB.prepare(
    `SELECT id, price FROM products WHERE user_id = ? AND id IN (${placeholders})`
  ).bind(userId, ...body.product_ids).all();

  let updated = 0;
  for (const row of results) {
    let newPrice: number | null = null;
    if (body.price != null) {
      newPrice = Math.round(body.price * 100) / 100;
    } else if (body.price_change_percent != null) {
      const price = row.price as number;
      newPrice = Math.round(price * (1 + body.price_change_percent / 100) * 100) / 100;
    }

    const sets: string[] = ["sync_status = 'not_synced'"];
    const params: any[] = [];

    if (newPrice != null) {
      sets.push('price = ?');
      params.push(newPrice);
    }
    if (body.quantity != null) {
      sets.push('quantity = ?');
      params.push(body.quantity);
    }
    if (body.category != null) {
      sets.push('category = ?');
      params.push(body.category);
    }

    params.push(row.id, userId);
    await c.env.DB.prepare(
      `UPDATE products SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`
    ).bind(...params).run();
    updated++;
  }

  return c.json({ success: true, updated });
});

// ─── Product Sync ──────────────────────────────────

// POST /products/sync - Sync all pending/failed products
app.post('/sync', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  try {
    const config = await getShopConfig(c.env.DB, userId);
    if (!config?.meta_catalog_id) {
      return c.json({ success: false, error: 'Shop catalog not configured. Call POST /products/catalog/setup first.' }, 400);
    }

    console.log(`[Sync] Config: catalog=${config.meta_catalog_id}, page=${config.page_id}`);

    // Get ALL products that need syncing
    const { results } = await c.env.DB.prepare(
      "SELECT id, name, price, quantity, category, description, attributes, image_url, product_url, meta_product_id, meta_catalog_id, sync_status, sale_price, sale_price_start, sale_price_end FROM products WHERE user_id = ? AND (sync_status = 'not_synced' OR sync_status = 'failed' OR sync_status IS NULL)"
    ).bind(userId).all();

    if (results.length === 0) {
      return c.json({ success: true, message: 'All products already synced', synced: 0, failed: 0 });
    }

    console.log(`[Sync] Found ${results.length} products to sync`);

    let synced = 0;
    let failed = 0;
    const errors: string[] = [];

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
        product_url: (row.product_url as string) || undefined,
        meta_product_id: row.meta_product_id as string | null,
        meta_catalog_id: row.meta_catalog_id as string | null,
        sale_price: row.sale_price as number | null,
        sale_price_start: row.sale_price_start as string | null,
        sale_price_end: row.sale_price_end as string | null,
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
        // Get the error message from the product
        const errRow = await c.env.DB.prepare(
          'SELECT sync_error FROM products WHERE id = ? AND user_id = ?'
        ).bind(product.id, userId).first() as { sync_error: string | null } | null;
        const errMsg = errRow?.sync_error || 'Unknown error';
        errors.push(`${product.name}: ${errMsg}`);
        failed++;
      }
    }

    const errorMsg = errors.length > 0 ? ` Errors: ${errors.slice(0, 3).join('; ')}` : '';
    return c.json({ 
      success: synced > 0 || failed === 0, 
      message: `Synced ${synced} products, ${failed} failed${errorMsg}`, 
      synced, 
      failed,
      remaining: 0
    });
  } catch (err) {
    console.error('[Sync] Unexpected error:', err);
    return c.json({ 
      success: false, 
      error: err instanceof Error ? err.message : 'Unknown sync error' 
    }, 500);
  }
});

// POST /products/sync/batch - Sync a batch of products using true batching
app.post('/sync/batch', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  try {
    const config = await getShopConfig(c.env.DB, userId);
    if (!config?.meta_catalog_id) {
      return c.json({ success: false, error: 'Shop catalog not configured. Call POST /products/catalog/setup first.' }, 400);
    }

    const body = await c.req.json() as { product_ids?: string[]; batch_size?: number };
    const batchSize = Math.min(body.batch_size || 50, 100); // Default 50, max 100

    console.log(`[SyncBatch] Config: catalog=${config.meta_catalog_id}, batch_size=${batchSize}`);

    // Get products to sync - either specific IDs or all pending/failed
    let query = 'SELECT id, name, price, quantity, category, description, attributes, image_url, product_url, meta_product_id, meta_catalog_id, sync_status, sale_price, sale_price_start, sale_price_end FROM products WHERE user_id = ?';
    const params: any[] = [userId];

    if (body.product_ids && body.product_ids.length > 0) {
      const placeholders = body.product_ids.map(() => '?').join(',');
      query += ` AND id IN (${placeholders})`;
      params.push(...body.product_ids);
    } else {
      query += " AND (sync_status = 'not_synced' OR sync_status = 'failed' OR sync_status IS NULL)";
    }

    query += ` LIMIT ${batchSize}`;

    const { results } = await c.env.DB.prepare(query).bind(...params).all();

    if (results.length === 0) {
      return c.json({ success: true, message: 'No products to sync', synced: 0, failed: 0, remaining: 0 });
    }

    console.log(`[SyncBatch] Found ${results.length} products to sync`);

    // Mark all as pending
    for (const row of results) {
      await c.env.DB.prepare(
        "UPDATE products SET sync_status = 'pending', sync_error = NULL WHERE id = ? AND user_id = ?"
      ).bind(row.id, userId).run();
    }

    // Get access token
    const tokenRow = await c.env.DB.prepare(
      'SELECT access_token FROM oauth_tokens WHERE user_id = ? AND platform = ?'
    ).bind(userId, 'facebook').first() as { access_token: string } | null;
    const accessToken = tokenRow?.access_token || config.page_access_token;

    if (!accessToken) {
      return c.json({ success: false, error: 'No access token available' }, 400);
    }

    const catalogId = config.meta_catalog_id;

    // Backfill missing product_urls from the existing FB catalog items so sync
    // doesn't overwrite real links with the placeholder.
    if (results.some((row) => !row.product_url)) {
      try {
        const catalogUrls = await getCatalogProductUrls(catalogId, accessToken);
        for (const row of results) {
          if (!row.product_url && catalogUrls[row.id as string]) {
            row.product_url = catalogUrls[row.id as string];
            await c.env.DB.prepare(
              'UPDATE products SET product_url = ? WHERE id = ? AND user_id = ?'
            ).bind(row.product_url, row.id, userId).run();
          }
        }
      } catch (e) {
        console.log('[SyncBatch] Could not backfill product_urls from catalog:', e instanceof Error ? e.message : e);
      }
    }

    // items_batch UPDATE is an upsert: it creates new items and updates existing ones,
    // so all products go through the same batch call.
    const newProducts: typeof results = results;

    let totalSynced = 0;
    let totalFailed = 0;
    const errors: string[] = [];

    // Batch add new products (true batching via items_batch)
    let rateLimited = false;
    if (newProducts.length > 0) {
      const metaProducts = newProducts.map((row) => buildMetaProduct({
        id: row.id as string,
        name: row.name as string,
        price: row.price as number,
        quantity: row.quantity as number,
        category: (row.category as string) || undefined,
        description: (row.description as string) || undefined,
        attributes: row.attributes ? JSON.parse(row.attributes as string) : undefined,
        image_url: (row.image_url as string) || undefined,
        product_url: (row.product_url as string) || undefined,
        sale_price: row.sale_price as number | null,
        sale_price_start: row.sale_price_start as string | null,
        sale_price_end: row.sale_price_end as string | null,
      }));

      try {
        // Submit batch to Meta (returns a handle for async processing)
        const batchSubmit = await retryWithBackoff(
          () => addProductsBatchToCatalog(catalogId, metaProducts, accessToken),
          5,  // More retries for rate limits
          2000
        );

        console.log(`[SyncBatch] Batch submitted, handle: ${batchSubmit.handle}, products: ${batchSubmit.total_products}`);

        if (!batchSubmit.handle) {
          throw new Error('No batch handle returned from Meta API');
        }

        // Poll batch status until completed (items_batch is async)
        let batchStatus = null;
        for (let attempt = 0; attempt < 10; attempt++) {
          await new Promise((r) => setTimeout(r, 2000)); // Wait 2s between polls
          batchStatus = await checkBatchRequestStatus(catalogId, batchSubmit.handle, accessToken);
          console.log(`[SyncBatch] Poll ${attempt + 1}: status=${batchStatus.status}, errors=${batchStatus.errors_total_count}`);

          if (batchStatus.status === 'FINISHED' || batchStatus.status === 'COMPLETED' || batchStatus.status === 'FAILED' || batchStatus.status === 'FATAL') {
            break;
          }
        }

        if (!batchStatus) {
          throw new Error('Failed to get batch status after polling');
        }

        if (batchStatus.status === 'FAILED' || batchStatus.status === 'FATAL') {
          throw new Error(`Batch processing failed: ${batchStatus.errors_total_count} errors`);
        }

        // Process results based on batch status
        const invalidIds = new Set(batchStatus.ids_of_invalid_requests);
        const validationErrors = batchSubmit.validation_errors;

        for (const row of newProducts) {
          const rowId = row.id as string;
          if (invalidIds.has(rowId) || validationErrors[rowId]) {
            // This product failed validation
            const valErr = validationErrors[rowId] || 'Failed Meta validation';
            await c.env.DB.prepare(
              "UPDATE products SET sync_status = 'failed', sync_error = ? WHERE id = ? AND user_id = ?"
            ).bind(valErr, rowId, userId).run();
            totalFailed++;
            errors.push(`${row.name}: ${valErr}`);
          } else {
            // Product was accepted by Meta
            await c.env.DB.prepare(
              "UPDATE products SET sync_status = 'synced', meta_product_id = ?, meta_catalog_id = ?, last_synced_at = datetime('now'), sync_error = NULL WHERE id = ? AND user_id = ?"
            ).bind(row.id as string, catalogId, row.id as string, userId).run();
            totalSynced++;
          }
        }

        if (batchStatus.errors_total_count > 0) {
          console.log(`[SyncBatch] Batch completed with ${batchStatus.errors_total_count} errors, ${batchStatus.ids_of_invalid_requests.length} invalid IDs`);
        }

      } catch (err) {
        const errorMsg = err instanceof MetaCommerceError
          ? `[${err.type} code=${err.code}] ${err.message}`
          : err instanceof Error ? err.message : 'Unknown error';

        console.error(`[SyncBatch] Batch add failed: ${errorMsg}`);

        // Mark all new products as failed
        for (const row of newProducts) {
          await c.env.DB.prepare(
            "UPDATE products SET sync_status = 'failed', sync_error = ? WHERE id = ? AND user_id = ?"
          ).bind(errorMsg, row.id as string, userId).run();
          totalFailed++;
          errors.push(`${row.name}: ${errorMsg}`);
        }

        // If rate limited, stop processing
        if (isRateLimitError(err)) {
          console.log('[SyncBatch] Rate limited, stopping batch');
          rateLimited = true;
        }
      }
    }


    // Check remaining unsynced products
    const { results: remainingResults } = await c.env.DB.prepare(
      "SELECT COUNT(*) as count FROM products WHERE user_id = ? AND (sync_status = 'not_synced' OR sync_status = 'failed' OR sync_status IS NULL)"
    ).bind(userId).all();
    const remaining = (remainingResults[0] as any)?.count || 0;

    const errorMsg = errors.length > 0 ? ` Errors: ${errors.slice(0, 3).join('; ')}` : '';
    return c.json({ 
      success: totalSynced > 0 || totalFailed === 0, 
      message: `Synced ${totalSynced} products, ${totalFailed} failed${errorMsg}`, 
      synced: totalSynced, 
      failed: totalFailed,
      remaining
    });
  } catch (err) {
    console.error('[SyncBatch] Unexpected error:', err);
    return c.json({ 
      success: false, 
      error: err instanceof Error ? err.message : 'Unknown sync error' 
    }, 500);
  }
});

// POST /products/:id/sync - Sync single product
app.post('/:id/sync', async (c) => {
  const userId = c.get('userId');
  if (!userId) return c.json({ success: false, error: 'Unauthorized' }, 401);

  const id = c.req.param('id');
  const row = await c.env.DB.prepare(
    'SELECT id, name, price, quantity, category, description, attributes, image_url, product_url, meta_product_id, meta_catalog_id, sale_price, sale_price_start, sale_price_end FROM products WHERE id = ? AND user_id = ?'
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
    product_url: (row.product_url as string) || undefined,
    meta_product_id: row.meta_product_id as string | null,
    meta_catalog_id: row.meta_catalog_id as string | null,
    sale_price: row.sale_price as number | null,
    sale_price_start: row.sale_price_start as string | null,
    sale_price_end: row.sale_price_end as string | null,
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
    'SELECT id, name, price, quantity, category, description, attributes, image_url, product_url, meta_catalog_id, meta_product_id, sync_status, last_synced_at, sync_error, created_at, sale_price, sale_price_start, sale_price_end FROM products WHERE user_id = ? ORDER BY created_at DESC'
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
    product_url: row.product_url || '',
    meta_catalog_id: row.meta_catalog_id,
    meta_product_id: row.meta_product_id,
    sync_status: row.sync_status || 'not_synced',
    last_synced_at: row.last_synced_at,
    sync_error: row.sync_error,
    created_at: row.created_at,
    sale_price: row.sale_price ?? null,
    sale_price_start: row.sale_price_start ?? null,
    sale_price_end: row.sale_price_end ?? null,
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

  let query = 'SELECT id, name, price, quantity, category, description, attributes, image_url, product_url, meta_catalog_id, meta_product_id, sync_status, last_synced_at, sync_error, created_at FROM products WHERE user_id = ?';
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
    product_url: row.product_url || '',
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
    'SELECT id, name, price, quantity, category, description, attributes, image_url, product_url, meta_catalog_id, meta_product_id, sync_status, last_synced_at, sync_error, created_at FROM products WHERE id = ? AND user_id = ?'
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
      product_url: row.product_url || '',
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
    product_url?: string;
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
        'INSERT INTO products (id, user_id, name, price, quantity, category, description, attributes, image_url, product_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(
        id, userId, p.name, p.price, p.quantity || 0, p.category || '',
        p.description || '', JSON.stringify(p.attributes || {}), p.image_url || '', p.product_url || null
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
    product_url?: string;
  };

  if (!body.name) return c.json({ success: false, error: 'name is required' }, 400);
  if (body.price === undefined || body.price < 0) return c.json({ success: false, error: 'price is required and must be >= 0' }, 400);

  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    'INSERT INTO products (id, user_id, name, price, quantity, category, description, attributes, image_url, product_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(
    id, userId, body.name, body.price, body.quantity || 0, body.category || '',
    body.description || '', JSON.stringify(body.attributes || {}), body.image_url || '', body.product_url || null
  ).run();

  // Auto-sync to Meta if catalog is configured
  const syncResult = await syncProductToMeta(c.env.DB, userId, {
    id, name: body.name, price: body.price, quantity: body.quantity || 0,
    category: body.category, description: body.description,
    attributes: body.attributes, image_url: body.image_url, product_url: body.product_url,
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
    product_url?: string;
  };

  const existing = await c.env.DB.prepare(
    'SELECT id, name, price, quantity, category, description, attributes, image_url, product_url, meta_product_id, meta_catalog_id, sale_price, sale_price_start, sale_price_end FROM products WHERE id = ? AND user_id = ?'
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
  if (body.product_url !== undefined) { updates.push('product_url = ?'); values.push(body.product_url); }

  if (updates.length === 0) return c.json({ success: false, error: 'No fields to update' }, 400);

  // Mark as pending sync if relevant fields changed
  const syncFieldsChanged = body.name !== undefined || body.price !== undefined || body.image_url !== undefined || body.description !== undefined || body.product_url !== undefined;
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
      product_url: body.product_url ?? existing.product_url,
      meta_product_id: existing.meta_product_id, meta_catalog_id: existing.meta_catalog_id,
      sale_price: existing.sale_price as number | null,
      sale_price_start: existing.sale_price_start as string | null,
      sale_price_end: existing.sale_price_end as string | null,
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
    product_url?: string;
  }> };

  if (!Array.isArray(products) || products.length === 0) {
    return c.json({ success: false, error: 'products array is required' }, 400);
  }

  const stmts: D1PreparedStatement[] = [];
  for (const p of products) {
    const id = crypto.randomUUID();
    stmts.push(
      c.env.DB.prepare(
        'INSERT INTO products (id, user_id, name, price, quantity, category, description, attributes, image_url, product_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(
        id, userId, p.name, p.price, p.quantity || 0, p.category || '',
        p.description || '', JSON.stringify(p.attributes || {}), p.image_url || '', p.product_url || null
      )
    );
  }

  for (let i = 0; i < stmts.length; i += 50) {
    await c.env.DB.batch(stmts.slice(i, i + 50));
  }

  return c.json({ success: true, message: `${products.length} products created` }, 201);
});

export { app as productsRoutes };
