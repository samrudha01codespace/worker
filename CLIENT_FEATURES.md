# SMMS Backend — New Features for Client App

This document lists **everything added to the backend** so the client app AI knows what new screens, API calls, and features to implement.

---

## 1. Instagram Video Fix (What Was Broken → Now Fixed)

**Problem:** Video container creation returned generic "Failed to create container" error.

**Fix applied:**
- Structured Meta API errors now include `type`, `code`, `error_subcode`, `error_user_msg`
- Container status is checked before publish (ERROR / EXPIRED / IN_PROGRESS / FINISHED)
- Input validation: URL format, caption length (2200 max), publish_date must be future

**Client app needs:** Show detailed error messages to user instead of generic "failed"

---

## 2. Instagram New Endpoints

### POST /instagram/container/carousel
Publish multi-image carousels (up to 10 items).
```json
{
  "ig_user_id": "17841400123456789",
  "children": ["container-id-1", "container-id-2", "container-id-3"],
  "caption": "Swipe to see all products!",
  "publish_date": 1722470400
}
```
**Flow:** First create individual image containers via `/container/image`, get their IDs, then pass as `children`.

### POST /instagram/container/story
Publish Instagram Stories (IMAGE or VIDEO).
```json
{
  "ig_user_id": "17841400123456789",
  "media_url": "https://example.com/story.jpg",
  "media_type": "IMAGE",
  "caption": "Behind the scenes!",
  "publish_date": 1722470400
}
```

### POST /instagram/media/:mediaId/product-tags
Tag products on published posts.
```json
{
  "products": [
    { "product_id": "catalog-product-id-1", "x": 0.5, "y": 0.3 },
    { "product_id": "catalog-product-id-2", "x": 0.7, "y": 0.6 }
  ]
}
```

### GET /instagram/business-discovery/:igUserId
Read other business accounts (competitor research).
**Query:** `?access_token=<token>&username=targetbusiness`

### GET /instagram/hashtags/search/:igUserId
Search hashtags.
**Query:** `?access_token=<token>&q=fashion`

### GET /instagram/hashtags/:hashtagId/media
Get media by hashtag.
**Query:** `?access_token=<token>&ig_user_id=17841400123456789`

### POST /instagram/messages/send
Send Instagram DMs.
```json
{
  "ig_user_id": "17841400123456789",
  "recipient_id": "recipient-user-id",
  "text": "Thanks for your order!"
}
```

### DELETE /instagram/media/:mediaId
Delete published media.

---

## 3. Products CRUD + Meta Shop Sync

Base URL: `/api/v1/products`

**All product responses include sync status fields:**
- `meta_catalog_id` — Meta Commerce catalog ID
- `meta_product_id` — Meta product ID (null if not synced)
- `sync_status` — `"synced"` / `"pending"` / `"failed"` / `"not_synced"`
- `last_synced_at` — ISO timestamp of last successful sync
- `sync_error` — Error message if sync failed

### GET /products
List all products for authenticated user.
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "name": "Widget 2.0",
      "price": 19.99,
      "quantity": 100,
      "category": "Electronics",
      "description": "A high-quality widget",
      "attributes": { "points": "10", "color": "blue" },
      "image_url": "https://example.com/widget.jpg",
      "meta_catalog_id": "123456",
      "meta_product_id": "987654",
      "sync_status": "synced",
      "last_synced_at": "2025-01-15T10:30:00Z",
      "sync_error": null,
      "created_at": "2025-01-15T10:30:00Z"
    }
  ]
}
```

### GET /products/:id
Get single product (same fields as above).

### POST /products
Create one product. Auto-syncs to Meta if catalog configured.
```json
{
  "name": "Widget 2.0",
  "price": 19.99,
  "quantity": 100,
  "category": "Electronics",
  "description": "A high-quality widget",
  "attributes": { "points": "10" },
  "image_url": "https://example.com/widget.jpg"
}
```

### PUT /products/:id
Update one product (partial update — only send fields to change). Auto-syncs if previously synced.
```json
{
  "price": 24.99,
  "quantity": 75
}
```

### DELETE /products/:id
Delete one product. Also removes from Meta catalog if synced.

### PUT /products
Replace entire inventory (full sync). Products are synced to Meta if catalog configured.

### POST /products/bulk
Bulk create products. Does NOT auto-sync (use `/products/sync` after).

### GET /products/search?q=widget&category=Electronics
Search/filter products.

### GET /products/categories
Get all unique categories.

---

### Meta Shop Sync Endpoints

#### POST /products/catalog/setup
Configure Meta Commerce catalog link. Either provide `meta_catalog_id` or set `auto_create_catalog: true`.
```json
{
  "meta_business_id": "123456789",
  "meta_catalog_id": "987654321",
  "page_access_token": "EAAx...",
  "auto_create_catalog": false,
  "catalog_name": "My Shop Catalog"
}
```
**Response:** `{ "success": true, "meta_catalog_id": "987654321" }`

#### GET /products/catalog/setup
Get current shop config. Returns `{ configured: true/false, ... }`.

#### POST /products/sync
Sync all unsynced products to Meta catalog.
**Response:** `{ "success": true, "synced": 5, "failed": 1 }`

#### POST /products/:id/sync
Sync single product to Meta catalog.
**Response:** `{ "success": true, "meta_product_id": "987654321" }`

---

## 4. Checkout & Loyalty

Base URL: `/api/v1/products/checkout`

### POST /checkout
Process a sale. Auto-deducts stock, calculates points, saves record.
```json
{
  "phone": "+1234567890",
  "customerName": "John Doe",
  "products": [
    { "id": "product-uuid-1", "name": "Widget 2.0", "price": 19.99, "quantity": 2, "attributes": { "points": "10" } },
    { "id": "product-uuid-2", "name": "Gadget Pro", "price": 49.99, "quantity": 1, "attributes": { "points": "25" } }
  ],
  "pointsRedeemed": 10.0
}
```
**Response:**
```json
{
  "success": true,
  "checkout": {
    "id": "checkout-uuid",
    "timestamp": 1700000000000,
    "grossPrice": 89.97,
    "totalPrice": 79.97,
    "pointsEarned": 45.0,
    "pointsRedeemed": 10.0,
    "newTotalPoints": 35.0
  }
}
```

### GET /checkout/points?phone=+1234567890
Get customer loyalty points.
```json
{ "success": true, "points": 150.0 }
```

### GET /checkout/history?phone=+1234567890
Get customer purchase history.

### GET /checkout/all
Get all customers with loyalty balances.

---

## 5. Commerce API (Meta Shop)

Base URL: `/api/v1/social/commerce`

### Catalog Management
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/commerce/catalogs/:businessId` | GET | List catalogs |
| `/commerce/catalogs/:businessId` | POST | Create catalog |
| `/commerce/catalogs/:catalogId/products` | GET | List products |
| `/commerce/catalogs/:catalogId/products` | POST | Add products to Meta catalog |
| `/commerce/catalogs/:catalogId/products/:productId` | DELETE | Remove product |
| `/commerce/catalogs/:catalogId/product-sets` | GET | List collections |
| `/commerce/catalogs/:catalogId/product-sets` | POST | Create collection |

### Add Products to Meta Catalog
```json
{
  "products": [
    {
      "id": "product-sku-001",
      "title": "Widget 2.0",
      "description": "A high-quality widget",
      "availability": "in stock",
      "condition": "new",
      "price": "19.99 USD",
      "link": "https://myshop.com/products/widget",
      "image_link": "https://myshop.com/images/widget.jpg",
      "brand": "MyBrand",
      "product_category": "Electronics",
      "custom_label_0": "points:10"
    }
  ]
}
```

### Order Management
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/commerce/orders/:commerceAccountId` | GET | List orders |
| `/commerce/orders/detail/:orderId` | GET | Get order details |
| `/commerce/orders/:orderId/acknowledge` | POST | Acknowledge order |
| `/commerce/orders/:orderId/ship` | POST | Ship order |

### Ship Order
```json
{
  "carrier": "USPS",
  "tracking_number": "9400111899223100000000"
}
```

### Shop Management
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/commerce/shops/:businessId` | GET | List shops |
| `/commerce/shops/:shopsId/insights` | GET | Shop analytics |

---

## 6. Marketing API (Ads)

Base URL: `/api/v1/social/marketing`

### Ad Accounts
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/marketing/accounts/:businessId` | GET | List ad accounts |

### Campaign Management
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/marketing/campaigns/:adAccountId` | GET | List campaigns |
| `/marketing/campaigns/:adAccountId` | POST | Create campaign |
| `/marketing/campaigns/:campaignId/update` | POST | Update campaign |

### Create Campaign
```json
{
  "name": "Summer Sale Campaign",
  "objective": "OUTCOME_SALES",
  "status": "PAUSED",
  "daily_budget": "5000",
  "special_ad_categories": []
}
```

### Ad Set Management
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/marketing/adsets/:adAccountId` | GET | List ad sets |
| `/marketing/adsets/:adAccountId` | POST | Create ad set |

### Create Ad Set
```json
{
  "name": "Summer Sale Ad Set",
  "campaign_id": "campaign-id",
  "daily_budget": "2000",
  "billing_event": "IMPRESSIONS",
  "optimization_goal": "LINK_CLICKS",
  "bid_amount": 500,
  "targeting": {
    "geo_locations": { "countries": ["US"] },
    "age_min": 18,
    "age_max": 65,
    "genders": [1, 2],
    "interests": [{ "id": "6023139266461", "name": "Shopping and fashion" }]
  },
  "status": "PAUSED"
}
```

### Creative Management
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/marketing/creatives/:adAccountId` | GET | List creatives |
| `/marketing/creatives/:adAccountId` | POST | Create creative |

### Create Creative
```json
{
  "name": "Summer Sale Creative",
  "object_story_spec": {
    "page_id": "page-id",
    "link_data": {
      "link": "https://myshop.com/summer-sale",
      "message": "Summer Sale - Up to 50% off!",
      "name": "Summer Sale",
      "description": "Shop now and save big!",
      "image_url": "https://myshop.com/images/sale.jpg"
    }
  }
}
```

### Ad Management
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/marketing/ads/:adAccountId` | GET | List ads |
| `/marketing/ads/:adSetId` | POST | Create ad |

### Audience Management
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/marketing/audiences/:adAccountId` | GET | List custom audiences |
| `/marketing/audiences/:adAccountId` | POST | Create custom audience |
| `/marketing/audiences/:adAccountId/lookalike` | POST | Create lookalike audience |

### Insights & Reporting
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/marketing/insights/campaign/:id` | GET | Campaign performance |
| `/marketing/insights/adset/:id` | GET | Ad set performance |
| `/marketing/insights/ad/:id` | GET | Ad performance |
| `/marketing/insights/account/:id` | GET | Account-wide performance |

**Query:** `?access_token=<token>&date_preset=last_30d`

**Response:**
```json
{
  "data": [{
    "impressions": "15000",
    "clicks": "450",
    "spend": "250.00",
    "reach": "12000",
    "cpc": "0.56",
    "cpm": "16.67",
    "ctr": "3.00",
    "actions": [{ "action_type": "purchase", "value": "1200.00", "count": "24" }]
  }]
}
```

### Targeting Search
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/marketing/targeting/search?q=shopping` | GET | Search interests/behaviors |

---

## 7. Media Upload

Base URL: `/api/v1/media`

### POST /media/upload-url
Get presigned upload URL for direct upload.
```json
{ "filename": "product-photo.jpg", "content_type": "image/jpeg" }
```
**Response:**
```json
{
  "upload_url": "https://...r2.cloudflarestorage.com/...",
  "key": "uploads/2025/01/uuid-product-photo.jpg",
  "public_url": "https://pub-....r2.dev/uploads/2025/01/uuid-product-photo.jpg"
}
```
**Usage:** PUT file to `upload_url`, then use `public_url` in products or social posts.

---

## 8. New Shared Types (TypeScript)

```typescript
interface Product {
  id: string;
  name: string;
  price: number;
  quantity: number;
  category: string;
  description: string;
  attributes: Record<string, string>;
  image_url: string;
  created_at?: string;
}

interface CheckoutProduct {
  id: string;
  name: string;
  price: number;
  quantity: number;
  attributes?: Record<string, string>;
}

interface CheckoutRequest {
  phone: string;
  customerName?: string;
  products: CheckoutProduct[];
  pointsRedeemed?: number;
}

interface CheckoutResponse {
  id: string;
  timestamp: number;
  grossPrice: number;
  totalPrice: number;
  pointsEarned: number;
  pointsRedeemed: number;
  newTotalPoints: number;
}

interface CustomerLoyalty {
  phone: string;
  name?: string;
  total_points: number;
  created_at: string;
  updated_at: string;
}
```

---

## 9. Client App New Screens Needed

| Screen | API Endpoints Used |
|--------|-------------------|
| **Product List** (search, filter by category) | `GET /products`, `GET /products/search`, `GET /products/categories` |
| **Product Add/Edit Form** | `POST /products`, `PUT /products/:id`, `DELETE /products/:id` |
| **Bulk Product Import** | `PUT /products` (replace inventory) |
| **POS / Checkout Screen** | `POST /checkout`, `GET /checkout/points` |
| **Customer Loyalty List** | `GET /checkout/all` |
| **Customer Purchase History** | `GET /checkout/history` |
| **Instagram Carousel Post** | `POST /instagram/container/carousel` |
| **Instagram Story Post** | `POST /instagram/container/story` |
| **Instagram Product Tagging** | `POST /instagram/media/:id/product-tags` |
| **Instagram DMs** | `POST /instagram/messages/send` |
| **Instagram Business Discovery** | `GET /instagram/business-discovery/:id` |
| **Instagram Hashtag Search** | `GET /instagram/hashtags/search/:id` |
| **Commerce Catalog Sync** | `POST /commerce/catalogs/:id/products` |
| **Order Management** | `GET /commerce/orders/:id`, `POST /commerce/orders/:id/ship` |
| **Shop Insights** | `GET /commerce/shops/:id/insights` |
| **Ad Campaign Builder** | `POST /marketing/campaigns/:id` |
| **Ad Set & Targeting Builder** | `GET /marketing/targeting/search`, `POST /marketing/adsets/:id` |
| **Ad Creative Builder** | `POST /marketing/creatives/:id` |
| **Ads Insights Dashboard** | `GET /marketing/insights/*` |
| **Audience Manager** | `GET /marketing/audiences/:id`, `POST /marketing/audiences/:id` |
| **Media Upload** | `POST /media/upload-url` |

---

*This document is the complete reference for what was added to the SMMS backend. The API_README.md has full endpoint documentation with request/response examples.*
