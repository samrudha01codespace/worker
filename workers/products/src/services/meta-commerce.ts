const META_BASE = 'https://graph.facebook.com/v25.0';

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
  const res = await fetch(`${url}${sep}access_token=${accessToken}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw parseMetaError(text, res.status);
  }
  return res.json();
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
  const data = await metaPost(`${META_BASE}/${businessId}/product_catalogs`, { name, vertical: 'COMMERCE' }, accessToken) as Record<string, unknown>;
  return data.id as string;
}

export async function getCatalogs(businessId: string, accessToken: string): Promise<unknown> {
  return metaGet(`${META_BASE}/${businessId}/product_catalogs?fields=id,name,vertical,product_count`, accessToken);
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
  const data = await metaPost(`${META_BASE}/${catalogId}/products`, { items: [product] }, accessToken) as Record<string, unknown>;
  // Meta returns { id: "batch-id", handles: ["product-id"] }
  const handles = data.handles as string[] | undefined;
  if (handles && handles.length > 0) {
    return handles[0];
  }
  return data.id as string;
}

export async function updateProduct(metaProductId: string, product: Partial<MetaProduct>, accessToken: string): Promise<void> {
  await metaPost(`${META_BASE}/${metaProductId}`, product as Record<string, unknown>, accessToken);
}

export async function deleteProduct(metaProductId: string, accessToken: string): Promise<void> {
  await metaDelete(`${META_BASE}/${metaProductId}`, accessToken);
}

export async function getCatalogProducts(catalogId: string, accessToken: string, limit = 25): Promise<unknown> {
  return metaGet(`${META_BASE}/${catalogId}/products?fields=id,title,description,availability,condition,price,link,image_link,custom_label_0&limit=${limit}`, accessToken);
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
