import { Hono } from 'hono';

const GOOGLE_ADS_BASE = 'https://googleads.googleapis.com/v17';

async function googleAdsQuery(accessToken: string, customerId: string, query: string, developerToken: string) {
  const res = await fetch(`${GOOGLE_ADS_BASE}/customers/${customerId}/googleAds:search`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'developer-token': developerToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) throw new Error(`Google Ads API error (${res.status}): ${await res.text()}`);
  return res.json();
}

async function googleAdsMutate(accessToken: string, customerId: string, operations: unknown[], developerToken: string) {
  const res = await fetch(`${GOOGLE_ADS_BASE}/customers/${customerId}/campaigns:mutate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'developer-token': developerToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ operations }),
  });
  if (!res.ok) throw new Error(`Google Ads API error (${res.status}): ${await res.text()}`);
  return res.json();
}

const app = new Hono();

app.get('/accounts', async (c) => {
  const token = c.req.query('access_token');
  const devToken = c.req.query('developer_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const res = await fetch(`${GOOGLE_ADS_BASE}/customers:listAccessibleCustomers`, {
    headers: { Authorization: `Bearer ${token}`, 'developer-token': devToken || '' },
  });
  if (!res.ok) return c.json({ error: await res.text() }, 502);
  return c.json(await res.json());
});

app.get('/campaigns', async (c) => {
  const token = c.req.query('access_token');
  const customerId = c.req.query('customer_id');
  const devToken = c.req.query('developer_token');
  if (!token || !customerId) return c.json({ error: 'access_token and customer_id required' }, 400);
  return c.json(await googleAdsQuery(token, customerId,
    'SELECT campaign.id, campaign.name, campaign.status FROM campaign ORDER BY campaign.id',
    devToken || ''
  ));
});

app.get('/ad-groups', async (c) => {
  const token = c.req.query('access_token');
  const customerId = c.req.query('customer_id');
  const campaignId = c.req.query('campaign_id');
  const devToken = c.req.query('developer_token');
  if (!token || !customerId || !campaignId) return c.json({ error: 'access_token, customer_id, and campaign_id required' }, 400);
  return c.json(await googleAdsQuery(token, customerId,
    `SELECT ad_group.id, ad_group.name, ad_group.status FROM ad_group WHERE campaign.id = ${campaignId}`,
    devToken || ''
  ));
});

app.post('/campaigns', async (c) => {
  const token = c.req.query('access_token');
  const customerId = c.req.query('customer_id');
  const devToken = c.req.query('developer_token');
  if (!token || !customerId) return c.json({ error: 'access_token and customer_id required' }, 400);
  const { name, budget_amount_micro } = await c.req.json();
  return c.json(await googleAdsMutate(token, customerId, [{
    create: {
      name,
      advertisingChannelType: 'SEARCH',
      campaignBudget: budget_amount_micro ? String(budget_amount_micro) : undefined,
      status: 'PAUSED',
    }
  }], devToken || ''));
});

app.post('/campaigns/:campaignId/status', async (c) => {
  const token = c.req.query('access_token');
  const customerId = c.req.query('customer_id');
  const devToken = c.req.query('developer_token');
  if (!token || !customerId) return c.json({ error: 'access_token and customer_id required' }, 400);
  const { enable } = await c.req.json();
  const campaignId = c.req.param('campaignId');
  return c.json(await googleAdsMutate(token, customerId, [{
    update: { resource_name: `customers/${customerId}/campaigns/${campaignId}`, status: enable ? 'ENABLED' : 'PAUSED' },
    update_mask: 'status',
  }], devToken || ''));
});

app.get('/campaigns/:campaignId/insights', async (c) => {
  const token = c.req.query('access_token');
  const customerId = c.req.query('customer_id');
  const devToken = c.req.query('developer_token');
  const campaignId = c.req.param('campaignId');
  if (!token || !customerId) return c.json({ error: 'access_token and customer_id required' }, 400);
  return c.json(await googleAdsQuery(token, customerId,
    `SELECT metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.reach, metrics.ctr FROM campaign WHERE campaign.id = ${campaignId}`,
    devToken || ''
  ));
});

export { app as googleAdsRoutes };
