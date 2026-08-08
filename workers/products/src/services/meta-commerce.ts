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
  const data = await metaPost(`${META_BASE}/${businessId}/owned_product_catalogs`, { name, vertical: 'commerce' }, accessToken) as Record<string, unknown>;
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
  sale_price?: string;
  sale_price_effective_date?: string;
}

function metaProductData(product: MetaProduct): Record<string, unknown> {
  const data: Record<string, unknown> = {
    id: product.id,
    title: product.title,
    description: product.description,
    availability: product.availability,
    condition: product.condition,
    price: product.price,
    link: product.link,
    image_link: product.image_link,
    brand: product.brand,
    product_category: product.product_category,
    custom_label_0: product.custom_label_0,
  };
  if (product.sale_price !== undefined) {
    data.sale_price = product.sale_price;
  }
  if (product.sale_price_effective_date !== undefined) {
    data.sale_price_effective_date = product.sale_price_effective_date;
  }
  return data;
}

export async function addProductToCatalog(catalogId: string, product: MetaProduct, accessToken: string): Promise<string> {
  // items_batch: id goes inside data, NOT as top-level retailer_id
  const data = await metaPost(`${META_BASE}/${catalogId}/items_batch`, {
    item_type: 'PRODUCT_ITEM',
    requests: [{
      method: 'UPDATE',
      data: metaProductData(product),
    }]
  }, accessToken) as Record<string, unknown>;
  // items_batch returns { handles: ["..."] } for async processing
  const handles = (data.handles as string[]) || [];
  return handles[0] || (data.handle as string) || (data.id as string) || '';
}

export interface BatchSyncResult {
  product_id: string;
  success: boolean;
  meta_product_id?: string;
  error?: string;
}

export interface BatchSubmitResult {
  handle: string;
  total_products: number;
  validation_errors: Record<string, string>; // retailer_id -> error message
}

export async function addProductsBatchToCatalog(
  catalogId: string,
  products: MetaProduct[],
  accessToken: string
): Promise<BatchSubmitResult> {
  if (products.length === 0) return { handle: '', total_products: 0, validation_errors: {} };

  // items_batch: id goes inside data for each request
  const requests = products.map((product) => ({
    method: 'UPDATE',
    data: metaProductData(product),
  }));

  const data = await metaPost(`${META_BASE}/${catalogId}/items_batch`, {
    item_type: 'PRODUCT_ITEM',
    requests,
  }, accessToken) as Record<string, unknown>;

  // items_batch returns { handles: ["..."] } for async batch processing
  const handles = (data.handles as string[]) || [];
  const handle = handles[0] || (data.handle as string) || '';

  // validation_status contains per-item validation errors detected at submit time
  const validationErrors: Record<string, string> = {};
  const validationStatus = (data.validation_status as Array<{
    retailer_id?: string;
    errors?: Array<{ message?: string }>;
  }>) || [];
  for (const vs of validationStatus) {
    if (vs.retailer_id && vs.errors && vs.errors.length > 0) {
      validationErrors[vs.retailer_id] = vs.errors.map((e) => e.message || 'Validation error').join('; ');
    }
  }

  return { handle, total_products: products.length, validation_errors: validationErrors };
}

// ─── Batch Status Checking ────────────────────────

export interface BatchStatusResult {
  status: string; // 'FINISHED' | 'IN_PROGRESS' | ...
  errors_total_count: number;
  warnings_total_count: number;
  ids_of_invalid_requests: string[];
}

export async function checkBatchRequestStatus(
  catalogId: string,
  handle: string,
  accessToken: string
): Promise<BatchStatusResult> {
  // Response shape: { data: [ { handle, status: "finished", errors_total_count, ids_of_invalid_requests, ... } ] }
  const fields = 'handle,status,errors_total_count,warnings_total_count,ids_of_invalid_requests';
  const data = await metaGet(
    `${META_BASE}/${catalogId}/check_batch_request_status?handle=${encodeURIComponent(handle)}&load_ids_of_invalid_requests=true&fields=${fields}`,
    accessToken
  ) as Record<string, unknown>;

  const entries = (data.data as Array<Record<string, unknown>>) || [];
  const entry = entries[0] || {};

  return {
    status: ((entry.status as string) || 'UNKNOWN').toUpperCase(),
    errors_total_count: (entry.errors_total_count as number) || 0,
    warnings_total_count: (entry.warnings_total_count as number) || 0,
    ids_of_invalid_requests: (entry.ids_of_invalid_requests as string[]) || [],
  };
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

// Fetch existing product URLs from a Meta catalog, keyed by retailer_id.
// Used to backfill product_url for products whose link was set outside SMMS
// (e.g. via Commerce Manager) so sync doesn't overwrite it with a placeholder.
export async function getCatalogProductUrls(catalogId: string, accessToken: string): Promise<Record<string, string>> {
  const urls: Record<string, string> = {};
  let url: string | undefined = `${META_BASE}/${catalogId}/products?fields=retailer_id,url&limit=100`;
  let pages = 0;
  while (url && pages < 50) {
    const data = await metaGet(url, accessToken) as Record<string, unknown>;
    const items = (data.data as Array<{ retailer_id?: string; url?: string }>) || [];
    for (const item of items) {
      if (item.retailer_id && item.url && !item.url.startsWith('https://smms.app/')) {
        urls[item.retailer_id] = item.url;
      }
    }
    const paging = data.paging as { next?: string } | undefined;
    url = paging?.next;
    pages++;
  }
  return urls;
}

// ─── Product Sets ──────────────────────────────────

export interface MetaProductSet {
  id: string;
  name: string;
  product_count?: number;
  filter?: string | Record<string, unknown>;
}

export async function createProductSet(
  catalogId: string,
  name: string,
  retailerIds: string[],
  accessToken: string
): Promise<string> {
  // Meta expects filter as a JSON-encoded rule string:
  // { "retailer_id": { "is_any": ["pid1", "pid2"] } }
  const data = await metaPost(`${META_BASE}/${catalogId}/product_sets`, {
    name,
    filter: JSON.stringify({ retailer_id: { is_any: retailerIds } }),
  }, accessToken) as Record<string, unknown>;
  return data.id as string;
}

export async function getProductSets(catalogId: string, accessToken: string): Promise<MetaProductSet[]> {
  const data = await metaGet(
    `${META_BASE}/${catalogId}/product_sets?fields=id,name,product_count,filter`,
    accessToken
  ) as Record<string, unknown>;
  return (data.data as MetaProductSet[]) || [];
}

export async function deleteProductSet(setId: string, accessToken: string): Promise<void> {
  await metaDelete(`${META_BASE}/${setId}`, accessToken);
}

// ─── Helpers ───────────────────────────────────────

function formatSaleDatePart(value: string): string {
  // Accept YYYY-MM-DD or full datetime; Meta wants YYYY-MM-DDTHH:MM
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return `${value}T00:00`;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) {
    return value.slice(0, 16);
  }
  return value;
}

export function buildMetaProduct(product: {
  id: string;
  name: string;
  price: number;
  quantity: number;
  category?: string;
  description?: string;
  attributes?: Record<string, string>;
  image_url?: string;
  product_url?: string;
  sale_price?: number | null;
  sale_price_start?: string | null;
  sale_price_end?: string | null;
}, shopUrl?: string): MetaProduct {
  const availability = product.quantity > 0 ? 'in stock' : 'out of stock';
  const link = product.product_url || shopUrl || `https://smms.app/products/${product.id}`;

  const meta: MetaProduct = {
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

  if (product.sale_price != null && product.sale_price !== undefined) {
    meta.sale_price = `${product.sale_price} INR`;
  }
  if (product.sale_price_start && product.sale_price_end) {
    meta.sale_price_effective_date =
      `${formatSaleDatePart(product.sale_price_start)}/${formatSaleDatePart(product.sale_price_end)}`;
  }

  return meta;
}
