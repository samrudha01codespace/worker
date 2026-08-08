const META_BASE = 'https://graph.facebook.com/v25.0';

// ─── Retry Helper ──────────────────────────────────

export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  maxRetries = 2,
  baseDelayMs = 500
): Promise<T> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxRetries) {
        const delay = isRateLimitError(err)
          ? Math.min(baseDelayMs * Math.pow(3, attempt), 60000) // Longer backoff for rate limits
          : baseDelayMs * Math.pow(2, attempt);
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }
  throw lastError;
}

// ─── Meta API Error ────────────────────────────────

export interface MetaErrorDetail {
  message: string;
  type: string;
  code: number;
  error_subcode?: number;
  fbtrace_id?: string;
}

export class MetaCommerceError extends Error {
  public readonly type: string;
  public readonly code: number;
  public readonly error_subcode?: number;
  public readonly fbtrace_id?: string;
  public readonly httpStatus: number;

  constructor(detail: MetaErrorDetail, httpStatus: number) {
    super(detail.message);
    this.name = 'MetaCommerceError';
    this.type = detail.type;
    this.code = detail.code;
    this.error_subcode = detail.error_subcode;
    this.fbtrace_id = detail.fbtrace_id;
    this.httpStatus = httpStatus;
  }
}

function parseMetaError(body: string, status: number): MetaCommerceError {
  try {
    const parsed = JSON.parse(body);
    const err = parsed.error;
    if (err) {
      return new MetaCommerceError(
        {
          message: err.message || 'Unknown Meta API error',
          type: err.type || 'Unknown',
          code: err.code || status,
          error_subcode: err.error_subcode,
          fbtrace_id: err.fbtrace_id,
        },
        status
      );
    }
  } catch {
    // not JSON
  }
  return new MetaCommerceError(
    { message: body || 'Unknown Meta API error', type: 'Unknown', code: status },
    status
  );
}

// ─── HTTP Helpers ──────────────────────────────────

async function metaGet(url: string, accessToken: string): Promise<unknown> {
  const sep = url.includes('?') ? '&' : '?';
  const res = await fetch(`${url}${sep}access_token=${accessToken}`);
  if (!res.ok) {
    const body = await res.text();
    throw parseMetaError(body, res.status);
  }
  return res.json();
}

async function metaPost(url: string, body: Record<string, unknown>, accessToken: string): Promise<unknown> {
  const sep = url.includes('?') ? '&' : '?';
  console.log(`[MetaAPI] POST ${url.split('?')[0]}`);
  const res = await fetch(`${url}${sep}access_token=${accessToken}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    console.error(`[MetaAPI] Error ${res.status}: ${text.substring(0, 500)}`);
    throw parseMetaError(text, res.status);
  }
  return JSON.parse(text);
}

async function metaDelete(url: string, accessToken: string): Promise<unknown> {
  const sep = url.includes('?') ? '&' : '?';
  const res = await fetch(`${url}${sep}access_token=${accessToken}`, { method: 'DELETE' });
  if (!res.ok) {
    const text = await res.text();
    throw parseMetaError(text, res.status);
  }
  return res.json();
}

// ─── Catalog Management ────────────────────────────

export async function createCatalog(businessId: string, name: string, accessToken: string): Promise<string> {
  const data = await metaPost(`${META_BASE}/${businessId}/owned_product_catalogs`, { name, vertical: 'COMMERCE' }, accessToken) as Record<string, unknown>;
  return data.id as string;
}

export interface MetaCatalog {
  id: string;
  name: string;
  vertical?: string;
  product_count?: number;
}

export async function getCatalogs(businessId: string, accessToken: string): Promise<MetaCatalog[]> {
  const data = await metaGet(`${META_BASE}/${businessId}/owned_product_catalogs?fields=id,name,vertical,product_count`, accessToken) as Record<string, unknown>;
  return (data.data as MetaCatalog[]) || [];
}

// ─── Product Sync ──────────────────────────────────

export interface MetaProduct {
  id: string;
  title: string;
  description?: string;
  availability: string;
  condition: string;
  price: string;
  link: string;
  image_link: string;
  brand?: string;
  product_category?: string;
  custom_label_0?: string;
}

export async function addProductToCatalog(catalogId: string, product: MetaProduct, accessToken: string): Promise<string> {
  // Remove 'id' from data — Meta expects it only in retailer_id, not duplicated in the data payload
  const { id: _id, ...productData } = product;
  const data = await metaPost(`${META_BASE}/${catalogId}/items_batch`, {
    item_type: 'PRODUCT_ITEM',
    requests: [{
      method: 'UPDATE',
      retailer_id: _id,
      data: productData
    }]
  }, accessToken) as Record<string, unknown>;
  const handles = data.handles as string[] | undefined;
  if (handles && handles.length > 0) {
    return handles[0];
  }
  return data.id as string;
}

export interface BatchSyncResult {
  product_id: string;
  success: boolean;
  meta_product_id?: string;
  error?: string;
}

export async function addProductsBatchToCatalog(
  catalogId: string,
  products: MetaProduct[],
  accessToken: string
): Promise<BatchSyncResult[]> {
  if (products.length === 0) return [];

  const requests = products.map((product) => {
    const { id: _id, ...productData } = product;
    return {
      method: 'UPDATE',
      retailer_id: _id,
      data: productData,
    };
  });

  const data = await metaPost(`${META_BASE}/${catalogId}/items_batch`, {
    item_type: 'PRODUCT_ITEM',
    requests,
  }, accessToken) as Record<string, unknown>;

  const handles = (data.handles as string[]) || [];

  return products.map((product, index) => ({
    product_id: product.id,
    success: true,
    meta_product_id: handles[index] || (data.id as string),
  }));
}

export function isRateLimitError(err: unknown): boolean {
  return err instanceof MetaCommerceError && err.code === 80014;
}

export async function updateProduct(metaProductId: string, product: Partial<MetaProduct>, accessToken: string): Promise<void> {
  // Use the product ID to update via batch API
  await metaPost(`${META_BASE}/${metaProductId}`, product as Record<string, unknown>, accessToken);
}

export async function deleteProduct(metaProductId: string, accessToken: string): Promise<void> {
  await metaDelete(`${META_BASE}/${metaProductId}`, accessToken);
}

export async function getCatalogProducts(catalogId: string, accessToken: string, limit = 25): Promise<unknown> {
  return metaGet(`${META_BASE}/${catalogId}/products?fields=id,title,description,availability,condition,price,link,image_link,custom_label_0&limit=${limit}`, accessToken);
}

// ─── Auto-Discovery Helpers ─────────────────────────

export interface MetaUserInfo {
  id: string;
  name: string;
}

export async function getUserInfo(accessToken: string): Promise<MetaUserInfo> {
  const data = await metaGet(`${META_BASE}/me?fields=id,name`, accessToken) as Record<string, unknown>;
  return { id: data.id as string, name: data.name as string };
}

export interface MetaBusiness {
  id: string;
  name: string;
}

export async function getUserBusinesses(userId: string, accessToken: string): Promise<MetaBusiness[]> {
  const data = await metaGet(`${META_BASE}/${userId}/businesses?fields=id,name`, accessToken) as Record<string, unknown>;
  return (data.data as MetaBusiness[]) || [];
}

export interface MetaPage {
  id: string;
  name: string;
  access_token: string;
  instagram_business_account?: {
    id: string;
    name: string;
    username: string;
  };
}

export async function getUserPages(accessToken: string): Promise<MetaPage[]> {
  const data = await metaGet(
    `${META_BASE}/me/accounts?fields=id,name,access_token,instagram_business_account{id,name,username}`,
    accessToken
  ) as Record<string, unknown>;
  return (data.data as MetaPage[]) || [];
}

// ─── Helpers ───────────────────────────────────────

export function buildMetaProduct(product: {
  id: string;
  name: string;
  price: number;
  quantity: number;
  category?: string;
  description?: string;
  attributes?: Record<string, string>;
  image_url?: string;
}, shopUrl?: string): MetaProduct {
  const availability = product.quantity > 0 ? 'in stock' : 'out of stock';
  const link = shopUrl || `https://smms.app/products/${product.id}`;

  return {
    id: product.id,
    title: product.name,
    description: product.description || product.name,
    availability,
    condition: 'new',
    price: `${product.price} INR`,
    link,
    image_link: product.image_url || `https://placehold.co/600x600?text=${encodeURIComponent(product.name)}`,
    product_category: product.category || undefined,
    custom_label_0: product.attributes
      ? Object.entries(product.attributes).map(([k, v]) => `${k}:${v}`).join(',')
      : undefined,
  };
}
