import { Hono } from 'hono';

const META_BASE = 'https://graph.facebook.com/v25.0';

async function metaFetch(url: string, params: Record<string, string>) {
  const sep = url.includes('?') ? '&' : '?';
  const res = await fetch(`${url}${sep}${new URLSearchParams(params).toString()}`);
  if (!res.ok) throw new Error(`Meta Ads API error (${res.status}): ${await res.text()}`);
  return res.json();
}

async function metaPost(url: string, params: Record<string, string>) {
  const sep = url.includes('?') ? '&' : '?';
  const res = await fetch(`${url}${sep}${new URLSearchParams(params).toString()}`, { method: 'POST' });
  if (!res.ok) throw new Error(`Meta Ads API error (${res.status}): ${await res.text()}`);
  return res.json();
}

const app = new Hono();

app.get('/accounts', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await metaFetch(`${META_BASE}/me/adaccounts`, {
    fields: 'id,name,account_id,account_status', access_token: token,
  }));
});

app.get('/campaigns', async (c) => {
  const token = c.req.query('access_token');
  const accountId = c.req.query('account_id');
  if (!token || !accountId) return c.json({ error: 'access_token and account_id required' }, 400);
  return c.json(await metaFetch(`${META_BASE}/${accountId}/campaigns`, {
    fields: 'id,name,status,objective', access_token: token,
  }));
});

app.post('/campaigns', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { account_id, name, objective, status, special_ad_categories } = await c.req.json();
  return c.json(await metaPost(`${META_BASE}/${account_id}/campaigns`, {
    name, objective: objective || 'OUTCOME_TRAFFIC', status: status || 'PAUSED',
    special_ad_categories: special_ad_categories || '[]',
    is_adset_budget_sharing_enabled: 'false', access_token: token,
  }));
});

app.post('/campaigns/:campaignId/status', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { status } = await c.req.json();
  return c.json(await metaPost(`${META_BASE}/${c.req.param('campaignId')}`, {
    status, access_token: token,
  }));
});

app.get('/campaigns/:campaignId/insights', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await metaFetch(`${META_BASE}/${c.req.param('campaignId')}/insights`, {
    fields: 'impressions,clicks,spend,reach,ctr', date_preset: 'maximum', access_token: token,
  }));
});

app.get('/adsets', async (c) => {
  const token = c.req.query('access_token');
  const accountId = c.req.query('account_id');
  const campaignId = c.req.query('campaign_id');
  if (!token || !accountId) return c.json({ error: 'access_token and account_id required' }, 400);
  const params: Record<string, string> = {
    fields: 'id,name,status,campaign_id', access_token: token,
  };
  if (campaignId) {
    params.filtering = JSON.stringify([{ field: 'campaign.id', operator: 'EQUAL', value: campaignId }]);
  }
  return c.json(await metaFetch(`${META_BASE}/${accountId}/adsets`, params));
});

app.post('/adsets', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { account_id, campaign_id, name, daily_budget, billing_event, optimization_goal, bid_amount, status, targeting } = await c.req.json();
  return c.json(await metaPost(`${META_BASE}/${account_id}/adsets`, {
    name, campaign_id, daily_budget: String(daily_budget),
    billing_event: billing_event || 'IMPRESSIONS', optimization_goal: optimizationGoal || 'REACH',
    bid_amount: String(bid_amount || 200), status: status || 'PAUSED',
    targeting: targeting || '{"geo_locations":{"countries":["US"]}}', access_token: token,
  }));
});

app.get('/creatives', async (c) => {
  const token = c.req.query('access_token');
  const accountId = c.req.query('account_id');
  if (!token || !accountId) return c.json({ error: 'access_token and account_id required' }, 400);
  return c.json(await metaFetch(`${META_BASE}/${accountId}/adcreatives`, {
    fields: 'id,name,status,object_story_spec,image_url,thumbnail_url,link_url',
    limit: '50', access_token: token,
  }));
});

app.post('/ads', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { account_id, name, adset_id, creative_id, status } = await c.req.json();
  return c.json(await metaPost(`${META_BASE}/${account_id}/ads`, {
    name, adset_id, creative: JSON.stringify({ creative_id }),
    status: status || 'PAUSED', access_token: token,
  }));
});

export { app as metaAdsRoutes };
