import { Hono } from 'hono';
import type { ProductsEnv } from '../index';
import { createCatalog, addProductToCatalog, addProductsBatchToCatalog, updateProduct as metaUpdateProduct, deleteProduct as metaDeleteProduct, buildMetaProduct, MetaCommerceError, getUserInfo, getUserBusinesses, getUserPages, getCatalogs, retryWithBackoff, isRateLimitError } from '../services/meta-commerce';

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
    const metaProduct = buildMetaProduct(product);

    console.log(`[Sync] Syncing product ${product.name} to catalog ${catalogId}`);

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
      "SELECT id, name, price, quantity, category, description, attributes, image_url, meta_product_id, meta_catalog_id, sync_status FROM products WHERE user_id = ? AND (sync_status = 'not_synced' OR sync_status = 'failed' OR sync_status IS NULL)"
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
    let query = 'SELECT id, name, price, quantity, category, description, attributes, image_url, meta_product_id, meta_catalog_id, sync_status FROM products WHERE user_id = ?';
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

    // Separate products into new (need items_batch) and existing (need individual update)
    const newProducts: typeof results = [];
    const updateProducts: typeof results = [];

    for (const row of results) {
      if (row.meta_product_id) {
        updateProducts.push(row);
      } else {
        newProducts.push(row);
      }
    }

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
      }));

      try {
        const batchResults = await retryWithBackoff(
          () => addProductsBatchToCatalog(catalogId, metaProducts, accessToken),
          2,
          1000
        );

        // Process results and update database
        for (const result of batchResults) {
          if (result.success) {
            await c.env.DB.prepare(
              "UPDATE products SET sync_status = 'synced', meta_product_id = ?, meta_catalog_id = ?, last_synced_at = datetime('now'), sync_error = NULL WHERE id = ? AND user_id = ?"
            ).bind(result.meta_product_id, catalogId, result.product_id, userId).run();
            totalSynced++;
          } else {
            const errorMsg = result.error || 'Batch sync failed';
            await c.env.DB.prepare(
              "UPDATE products SET sync_status = 'failed', sync_error = ? WHERE id = ? AND user_id = ?"
            ).bind(errorMsg, result.product_id, userId).run();
            totalFailed++;
            errors.push(`${result.product_id}: ${errorMsg}`);
          }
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

    // Update existing products (individual calls - can't batch updates)
    if (!rateLimited) {
      for (const row of updateProducts) {
        try {
          const product = {
            id: row.id as string,
            name: row.name as string,
            price: row.price as number,
            quantity: row.quantity as number,
            category: (row.category as string) || undefined,
            description: (row.description as string) || undefined,
            attributes: row.attributes ? JSON.parse(row.attributes as string) : undefined,
            image_url: (row.image_url as string) || undefined,
          };
          const metaProduct = buildMetaProduct(product);
          await retryWithBackoff(
            () => metaUpdateProduct(row.meta_product_id as string, metaProduct, accessToken),
            2,
            500
          );
          await c.env.DB.prepare(
            "UPDATE products SET sync_status = 'synced', last_synced_at = datetime('now'), sync_error = NULL WHERE id = ? AND user_id = ?"
          ).bind(row.id as string, userId).run();
          totalSynced++;
        } catch (err) {
          const errorMsg = err instanceof MetaCommerceError
            ? `[${err.type} code=${err.code}] ${err.message}`
            : err instanceof Error ? err.message : 'Unknown error';
          await c.env.DB.prepare(
            "UPDATE products SET sync_status = 'failed', sync_error = ? WHERE id = ? AND user_id = ?"
          ).bind(errorMsg, row.id as string, userId).run();
          totalFailed++;
          errors.push(`${row.name}: ${errorMsg}`);
        }
      }
    } else {
      // Mark remaining update products as not_synced for next attempt
      for (const row of updateProducts) {
        await c.env.DB.prepare(
          "UPDATE products SET sync_status = 'not_synced' WHERE id = ? AND user_id = ?"
        ).bind(row.id as string, userId).run();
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
