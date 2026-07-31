import { Hono } from 'hono';
import {
  marketingGetAdAccounts, marketingCreateCampaign, marketingGetCampaigns,
  marketingUpdateCampaign, marketingCreateAdSet, marketingGetAdSets,
  marketingCreateCreative, marketingGetCreatives, marketingCreateAd,
  marketingGetAds, marketingCreateCustomAudience, marketingGetCustomAudiences,
  marketingCreateLookalikeAudience, marketingGetCampaignInsights,
  marketingGetAdSetInsights, marketingGetAdInsights, marketingGetAccountInsights,
  marketingSearchTargeting, MetaAPIError,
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

// ─── Ad Accounts ───────────────────────────────────

app.get('/accounts/:businessId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    return c.json(await marketingGetAdAccounts(c.req.param('businessId'), token));
  } catch (e) { return handleError(e); }
});

// ─── Campaign Management ───────────────────────────

app.get('/campaigns/:adAccountId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const limit = Number(c.req.query('limit') || '25');
    return c.json(await marketingGetCampaigns(c.req.param('adAccountId'), token, limit));
  } catch (e) { return handleError(e); }
});

app.post('/campaigns/:adAccountId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const campaign = await c.req.json();
    return c.json(await marketingCreateCampaign(c.req.param('adAccountId'), token, campaign));
  } catch (e) { return handleError(e); }
});

app.post('/campaigns/:campaignId/update', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const updates = await c.req.json();
    return c.json(await marketingUpdateCampaign(c.req.param('campaignId'), token, updates));
  } catch (e) { return handleError(e); }
});

// ─── Ad Set Management ─────────────────────────────

app.get('/adsets/:adAccountId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const limit = Number(c.req.query('limit') || '25');
    return c.json(await marketingGetAdSets(c.req.param('adAccountId'), token, limit));
  } catch (e) { return handleError(e); }
});

app.post('/adsets/:adAccountId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const adSet = await c.req.json();
    return c.json(await marketingCreateAdSet(c.req.param('adAccountId'), token, adSet));
  } catch (e) { return handleError(e); }
});

// ─── Creative Management ───────────────────────────

app.get('/creatives/:adAccountId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const limit = Number(c.req.query('limit') || '25');
    return c.json(await marketingGetCreatives(c.req.param('adAccountId'), token, limit));
  } catch (e) { return handleError(e); }
});

app.post('/creatives/:adAccountId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const creative = await c.req.json();
    return c.json(await marketingCreateCreative(c.req.param('adAccountId'), token, creative));
  } catch (e) { return handleError(e); }
});

// ─── Ad Management ─────────────────────────────────

app.get('/ads/:adAccountId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const limit = Number(c.req.query('limit') || '25');
    return c.json(await marketingGetAds(c.req.param('adAccountId'), token, limit));
  } catch (e) { return handleError(e); }
});

app.post('/ads/:adSetId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const ad = await c.req.json();
    return c.json(await marketingCreateAd(c.req.param('adSetId'), token, ad));
  } catch (e) { return handleError(e); }
});

// ─── Audience Management ───────────────────────────

app.get('/audiences/:adAccountId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const limit = Number(c.req.query('limit') || '25');
    return c.json(await marketingGetCustomAudiences(c.req.param('adAccountId'), token, limit));
  } catch (e) { return handleError(e); }
});

app.post('/audiences/:adAccountId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const audience = await c.req.json();
    return c.json(await marketingCreateCustomAudience(c.req.param('adAccountId'), token, audience));
  } catch (e) { return handleError(e); }
});

app.post('/audiences/:adAccountId/lookalike', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const lookalike = await c.req.json();
    return c.json(await marketingCreateLookalikeAudience(c.req.param('adAccountId'), token, lookalike));
  } catch (e) { return handleError(e); }
});

// ─── Insights & Reporting ──────────────────────────

app.get('/insights/campaign/:campaignId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const datePreset = c.req.query('date_preset') || 'last_30d';
    return c.json(await marketingGetCampaignInsights(c.req.param('campaignId'), token, datePreset));
  } catch (e) { return handleError(e); }
});

app.get('/insights/adset/:adSetId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const datePreset = c.req.query('date_preset') || 'last_30d';
    return c.json(await marketingGetAdSetInsights(c.req.param('adSetId'), token, datePreset));
  } catch (e) { return handleError(e); }
});

app.get('/insights/ad/:adId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const datePreset = c.req.query('date_preset') || 'last_30d';
    return c.json(await marketingGetAdInsights(c.req.param('adId'), token, datePreset));
  } catch (e) { return handleError(e); }
});

app.get('/insights/account/:adAccountId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const datePreset = c.req.query('date_preset') || 'last_30d';
    return c.json(await marketingGetAccountInsights(c.req.param('adAccountId'), token, datePreset));
  } catch (e) { return handleError(e); }
});

// ─── Targeting Search ──────────────────────────────

app.get('/targeting/search', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const q = c.req.query('q');
    if (!q) return c.json({ error: 'q query param required' }, 400);
    const type = c.req.query('type') || 'adinterest';
    return c.json(await marketingSearchTargeting(token, q, type));
  } catch (e) { return handleError(e); }
});

export { app as marketingRoutes };
