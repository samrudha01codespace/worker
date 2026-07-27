const LI_BASE = 'https://api.linkedin.com/v2';
const LI_REST = 'https://api.linkedin.com/rest';

async function liFetch(url: string, accessToken: string, params?: Record<string, string>) {
  const sep = url.includes('?') ? '&' : '?';
  const qs = params ? new URLSearchParams(params).toString() : '';
  const res = await fetch(`${url}${sep}${qs}`, {
    headers: { Authorization: `Bearer ${accessToken}`, 'LinkedIn-Version': '202401' },
  });
  if (!res.ok) throw new Error(`LinkedIn API error (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function liGetProfile(accessToken: string) {
  return liFetch(`${LI_BASE}/userinfo`, accessToken);
}

export async function liGetOrganization(accessToken: string, orgId: string) {
  return liFetch(`${LI_BASE}/organizations/${orgId}`, accessToken, {
    fields: 'id,localizedName,logoV2,vanityName,websiteUrl,description,staffCountRange',
  });
}

export async function liGetOrganizationPosts(accessToken: string, orgUrn: string, count = 20) {
  return liFetch(`${LI_REST}/posts`, accessToken, {
    author: orgUrn, count: String(count), sortBy: 'LAST_MODIFIED',
  });
}

export async function liPublishPost(accessToken: string, authorUrn: string, text: string, visibility = 'PUBLIC') {
  const res = await fetch(`${LI_REST}/posts`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'LinkedIn-Version': '202401',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      author: authorUrn,
      commentary: text,
      visibility,
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
    }),
  });
  if (!res.ok) throw new Error(`LinkedIn API error (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function liGetOrganizationAnalytics(accessToken: string, orgUrn: string, timeGranularity = 'MONTH') {
  return liFetch(`${LI_BASE}/organizationalEntityShareStatistics`, accessToken, {
    q: 'organizationalEntity', organizationalEntity: orgUrn, timeGranularity,
  });
}
