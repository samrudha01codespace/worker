import { Hono } from 'hono';
import {
  commerceCreateCatalog, commerceGetCatalogs, commerceAddProducts,
  commerceGetProducts, commerceDeleteProduct, commerceCreateProductSet,
  commerceGetProductSets, commerceGetOrders, commerceGetOrderDetails,
  commerceAcknowledgeOrder, commerceShipOrder, commerceGetShops,
  commerceGetShopInsights, MetaAPIError,
} from '../services/meta-api';

const app = new Hono();

function handleError(err: unknown) {
  if (err instanceof MetaAPIError) {
    const status = err.httpStatus >= 400 && err.httpStatus < 600 ? err.httpStatus : 500;
    return Response.json(err.toJSON(), { status });
  }
  const msg = err instanceof Error ? err.message : 'Internal server error';
  return Response.json({ error: msg }, { status: 500 });
}

// ─── Catalog Management ────────────────────────────

app.get('/catalogs/:businessId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    return c.json(await commerceGetCatalogs(c.req.param('businessId'), token));
  } catch (e) { return handleError(e); }
});

app.post('/catalogs/:businessId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const { name, vertical } = await c.req.json();
    return c.json(await commerceCreateCatalog(c.req.param('businessId'), token, name, vertical));
  } catch (e) { return handleError(e); }
});

// ─── Product Management ────────────────────────────

app.get('/catalogs/:catalogId/products', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const limit = Number(c.req.query('limit') || '25');
    return c.json(await commerceGetProducts(c.req.param('catalogId'), token, limit));
  } catch (e) { return handleError(e); }
});

app.post('/catalogs/:catalogId/products', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const { products } = await c.req.json();
    return c.json(await commerceAddProducts(c.req.param('catalogId'), token, products));
  } catch (e) { return handleError(e); }
});

app.delete('/catalogs/:catalogId/products/:productId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    return c.json(await commerceDeleteProduct(c.req.param('catalogId'), token, c.req.param('productId')));
  } catch (e) { return handleError(e); }
});

// ─── Product Sets ──────────────────────────────────

app.get('/catalogs/:catalogId/product-sets', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    return c.json(await commerceGetProductSets(c.req.param('catalogId'), token));
  } catch (e) { return handleError(e); }
});

app.post('/catalogs/:catalogId/product-sets', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const { name, product_ids } = await c.req.json();
    return c.json(await commerceCreateProductSet(c.req.param('catalogId'), token, name, product_ids));
  } catch (e) { return handleError(e); }
});

// ─── Order Management ──────────────────────────────

app.get('/orders/:commerceAccountId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const limit = Number(c.req.query('limit') || '25');
    return c.json(await commerceGetOrders(c.req.param('commerceAccountId'), token, limit));
  } catch (e) { return handleError(e); }
});

app.get('/orders/detail/:orderId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    return c.json(await commerceGetOrderDetails(c.req.param('orderId'), token));
  } catch (e) { return handleError(e); }
});

app.post('/orders/:orderId/acknowledge', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    return c.json(await commerceAcknowledgeOrder(c.req.param('orderId'), token));
  } catch (e) { return handleError(e); }
});

app.post('/orders/:orderId/ship', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const shipment = await c.req.json();
    return c.json(await commerceShipOrder(c.req.param('orderId'), token, shipment));
  } catch (e) { return handleError(e); }
});

// ─── Shop Management ───────────────────────────────

app.get('/shops/:businessId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    return c.json(await commerceGetShops(c.req.param('businessId'), token));
  } catch (e) { return handleError(e); }
});

app.get('/shops/:shopsId/insights', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const metric = c.req.query('metric') || 'total_views,unique_views,product_detail_page_views,adds_to_cart,purchases';
    const period = c.req.query('period') || 'day';
    const datePreset = c.req.query('date_preset') || 'last_28d';
    return c.json(await commerceGetShopInsights(c.req.param('shopsId'), token, metric, period, datePreset));
  } catch (e) { return handleError(e); }
});

export { app as commerceRoutes };
