# SMMS API Reference — Complete Backend Documentation

This document is the **single source of truth** for the SMMS (Shop Marketing Management System) Cloudflare Workers backend. It is written so that an AI (or developer) can read it and **build a complete UI** without needing to see the source code.

---

## Table of Contents

1. [Architecture Overview](#1-architecture-overview)
2. [Authentication](#2-authentication)
3. [Error Handling](#3-error-handling)
4. [Products API (Option B)](#4-products-api)
5. [Checkout & Loyalty API (Option B)](#5-checkout--loyalty-api)
6. [Instagram API (Option A)](#6-instagram-api)
7. [Facebook API](#7-facebook-api)
8. [WhatsApp API](#8-whatsapp-api)
9. [Commerce API (Option D)](#9-commerce-api)
10. [Marketing API (Option C)](#10-marketing-api)
11. [Media Upload API](#11-media-upload-api)
12. [Threads API](#12-threads-api)
13. [YouTube API](#13-youtube-api)
14. [Twitter API](#14-twitter-api)
15. [LinkedIn API](#15-linkedin-api)
16. [Webhook API](#16-webhook-api)
17. [Data Models](#17-data-models)
18. [UI Screen Suggestions](#18-ui-screen-suggestions)

---

## 1. Architecture Overview

```
┌──────────────────────────────────────────────────────────────────┐
│                        SMMS Desktop App (KMP)                    │
│                        Calls Gateway via HTTP                    │
└──────────────────────────┬───────────────────────────────────────┘
                           │
                           ▼
┌──────────────────────────────────────────────────────────────────┐
│                     Gateway Worker (smms-gateway)                │
│                     JWT Auth + Rate Limiting                     │
│                     Routes: /api/v1/{service}/*                  │
└──┬──────────┬──────────┬──────────┬──────────┬──────────┬───────┘
   │          │          │          │          │          │
   ▼          ▼          ▼          ▼          ▼          ▼
┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐
│ Auth │ │Social│ │Ads   │ │Media │ │Webhook│ │Products│ │ (future)│
│      │ │      │ │      │ │      │ │      │ │      │ │      │
└──────┘ └──────┘ └──────┘ └──────┘ └──────┘ └──────┘ └──────┘
   │          │          │          │          │          │
   ▼          ▼          ▼          ▼          ▼          ▼
  D1        Meta      Meta        R2       Durable     D1
  DB       Graph      Ads API    Bucket     Objects    DB
           API
```

**Gateway URL:** `https://smms-gateway.samrudhakshirsagar.workers.dev`

**Service Bindings:**
| Service | Worker Name | Auth Required |
|---------|-------------|---------------|
| `/api/v1/auth/*` | smms-auth | No (public) |
| `/api/v1/social/*` | smms-social | Yes (JWT) |
| `/api/v1/ads/*` | smms-ads | Yes (JWT) |
| `/api/v1/media/*` | smms-media | Yes (JWT) |
| `/api/v1/products/*` | smms-products | Yes (JWT) |
| `/api/v1/webhook/*` | smms-webhook | No (Meta verifies) |

---

## 2. Authentication

### Register
```
POST /api/v1/auth/register
```
**Request:**
```json
{ "email": "user@example.com", "password": "securepassword" }
```
**Response:**
```json
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "user": { "id": "uuid", "email": "user@example.com" }
}
```

### Login
```
POST /api/v1/auth/login
```
**Request:**
```json
{ "email": "user@example.com", "password": "securepassword" }
```
**Response:**
```json
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "user": { "id": "uuid", "email": "user@example.com" }
}
```

### Using the Token
All protected endpoints require:
```
Authorization: Bearer <token>
```
The gateway verifies the JWT, extracts `userId` and `userEmail`, and passes them to downstream workers. The `userId` is used to scope all data to the authenticated user.

---

## 3. Error Handling

### Standard Error Response
```json
{
  "success": false,
  "error": "Error message"
}
```

### Meta API Error Response (with details)
```json
{
  "error": "Error message from Meta",
  "meta_error": {
    "type": "OAuthException",
    "code": 190,
    "error_subcode": 463,
    "fbtrace_id": "AbCdEfGhIjKl",
    "error_user_title": "Token Expired",
    "error_user_msg": "Access token has expired"
  }
}
```

### HTTP Status Codes
| Code | Meaning |
|------|---------|
| 200 | Success |
| 201 | Created |
| 400 | Bad request / Validation error |
| 401 | Unauthorized (missing or invalid token) |
| 404 | Resource not found |
| 500 | Internal server error |
| 502 | External API error (Meta, Twitter, etc.) |

---

## 4. Products API

Base URL: `/api/v1/products`

### Sync Status Fields
All product responses include these Meta Shop sync fields:

| Field | Type | Description |
|-------|------|-------------|
| `meta_catalog_id` | string? | Meta Commerce catalog ID (null if no catalog) |
| `meta_product_id` | string? | Meta product ID (null if not synced) |
| `sync_status` | string | `"synced"` / `"pending"` / `"failed"` / `"not_synced"` |
| `last_synced_at` | string? | ISO timestamp of last successful sync |
| `sync_error` | string? | Error message if sync failed |

### GET /products — List All Products
Returns all products for the authenticated user.

**Headers:** `Authorization: Bearer <token>`

**Response:**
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

### GET /products/:id — Get Single Product
**Response:** Same object as above (single item).

### PUT /products — Replace Entire Inventory
Deletes all existing products and inserts the provided list. Products are synced to Meta if catalog is configured.

**Request:**
```json
{
  "products": [
    {
      "name": "Widget 2.0",
      "price": 19.99,
      "quantity": 100,
      "category": "Electronics",
      "description": "A high-quality widget",
      "attributes": { "points": "10" },
      "image_url": "https://example.com/widget.jpg"
    }
  ]
}
```
**Response:**
```json
{ "success": true, "message": "2 products saved" }
```

### POST /products — Create Single Product
Creates a product and auto-syncs to Meta catalog if configured.

**Request:**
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
**Response:**
```json
{
  "success": true,
  "data": {
    "id": "new-uuid",
    "name": "Widget 2.0",
    "price": 19.99,
    "quantity": 100,
    "category": "Electronics",
    "description": "A high-quality widget",
    "attributes": { "points": "10" },
    "image_url": "https://example.com/widget.jpg",
    "sync_status": "synced"
  }
}
```

### PUT /products/:id — Update Single Product
Partial update (only send changed fields). Auto-syncs to Meta if product was previously synced.

**Request:**
```json
{
  "price": 24.99,
  "quantity": 75
}
```
**Response:**
```json
{ "success": true, "message": "Product updated" }
```

### DELETE /products/:id — Delete Product
Deletes locally and removes from Meta catalog if synced.

**Response:**
```json
{ "success": true, "message": "Product deleted" }
```

### POST /products/bulk — Bulk Create Products
Creates multiple products in one request. Does NOT auto-sync (use POST /products/sync after).

**Request:**
```json
{
  "products": [
    { "name": "Item A", "price": 9.99, "quantity": 200, "category": "Clothing" },
    { "name": "Item B", "price": 14.99, "quantity": 150, "category": "Clothing" }
  ]
}
```
**Response:**
```json
{ "success": true, "message": "2 products created" }
```

### GET /products/search?q=widget&category=Electronics — Search Products
**Query Parameters:**
| Param | Required | Description |
|-------|----------|-------------|
| q | No | Search term (matches name, description, category) |
| category | No | Filter by exact category |

**Response:** Same as GET /products

### GET /products/categories — Get All Categories
**Response:**
```json
{
  "success": true,
  "data": ["Electronics", "Clothing", "Food & Beverage"]
}
```

---

### Catalog Setup (Meta Shop Link)

#### POST /products/catalog/setup — Configure Meta Shop Catalog
Links your Meta Business catalog for product sync. Either provide `meta_catalog_id` directly, or set `auto_create_catalog: true` with a `meta_business_id` and `page_access_token`.

**Request:**
```json
{
  "meta_business_id": "123456789",
  "meta_catalog_id": "987654321",
  "ig_user_id": "17841400123456789",
  "page_id": "1122334455",
  "page_access_token": "EAAx...",
  "auto_create_catalog": false,
  "catalog_name": "My Shop Catalog"
}
```

**Response:**
```json
{
  "success": true,
  "meta_catalog_id": "987654321",
  "message": "Shop catalog configured"
}
```

**Notes:**
- `meta_catalog_id` is required (unless `auto_create_catalog: true`)
- `page_access_token` is required for all Meta API operations
- `auto_create_catalog: true` creates a new catalog under `meta_business_id`
- Existing config is preserved for fields not sent in the request

#### GET /products/catalog/setup — Get Current Shop Config
**Response:**
```json
{
  "success": true,
  "configured": true,
  "meta_business_id": "123456789",
  "meta_catalog_id": "987654321",
  "ig_user_id": "17841400123456789",
  "page_id": "1122334455"
}
```

---

### Product Sync

#### POST /products/sync — Sync All Products
Syncs all products with `sync_status` of `not_synced` or `failed` to Meta Commerce catalog.

**Response:**
```json
{
  "success": true,
  "message": "Sync complete: 5 synced, 1 failed",
  "synced": 5,
  "failed": 1
}
```

#### POST /products/:id/sync — Sync Single Product
Syncs one product to Meta Commerce catalog.

**Response (success):**
```json
{
  "success": true,
  "message": "Product synced",
  "meta_product_id": "987654321"
}
```

**Response (failure):**
```json
{
  "success": false,
  "error": "Sync failed",
  "sync_error": "Invalid product data"
}
```

---

## 5. Checkout & Loyalty API

Base URL: `/api/v1/products/checkout`

### POST /checkout — Process Checkout
**Request:**
```json
{
  "phone": "+1234567890",
  "customerName": "John Doe",
  "products": [
    {
      "id": "product-uuid-1",
      "name": "Widget 2.0",
      "price": 19.99,
      "quantity": 2,
      "attributes": { "points": "10" }
    },
    {
      "id": "product-uuid-2",
      "name": "Gadget Pro",
      "price": 49.99,
      "quantity": 1,
      "attributes": { "points": "25" }
    }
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

**How It Works:**
1. Reads current loyalty points for the phone number
2. Calculates: `redeemed = min(pointsRedeemed, currentPoints)`
3. Calculates: `grossPrice = sum(price * quantity)`
4. Calculates: `totalPrice = grossPrice - redeemed`
5. Calculates: `pointsEarned = sum(pointsFromAttributes * quantity)`
6. Updates loyalty points in database
7. Saves checkout record
8. Decrements inventory for each product
9. Returns the checkout summary

### GET /checkout/points?phone=+1234567890 — Get Customer Points
**Response:**
```json
{ "success": true, "points": 150.0 }
```

### GET /checkout/history?phone=+1234567890 — Get Checkout History
**Response:**
```json
{
  "success": true,
  "data": [
    {
      "id": "checkout-uuid",
      "items": [
        { "name": "Widget 2.0", "price": 19.99, "quantity": 2, "totalPoints": 20.0 }
      ],
      "grossPrice": 39.98,
      "totalPrice": 29.98,
      "pointsEarned": 20.0,
      "pointsRedeemed": 10.0,
      "createdAt": "2025-01-15T10:30:00Z"
    }
  ]
}
```

### GET /checkout/all — Get All Customers with Loyalty
**Response:**
```json
{
  "success": true,
  "data": [
    { "phone": "+1234567890", "name": "John Doe", "total_points": 150.0, "created_at": "...", "updated_at": "..." },
    { "phone": "+0987654321", "name": "Jane Smith", "total_points": 75.0, "created_at": "...", "updated_at": "..." }
  ]
}
```

---

## 6. Instagram API

Base URL: `/api/v1/social/instagram`

All endpoints require `access_token` query parameter (Meta Graph API access token).

### Account & Media

#### GET /account/:igUserId — Get Account Info
**Query:** `?access_token=<token>`
**Response:**
```json
{
  "id": "17841400123456789",
  "name": "My Business",
  "username": "mybusiness",
  "profile_picture_url": "https://...",
  "followers_count": 1500
}
```

#### GET /account/:igUserId/media — Get Media List
**Query:** `?access_token=<token>&limit=20`
**Response:**
```json
{
  "data": [
    {
      "id": "media-id",
      "caption": "Check out our new product!",
      "media_type": "IMAGE",
      "media_url": "https://...",
      "permalink": "https://instagram.com/p/...",
      "timestamp": "2025-01-15T10:30:00+0000",
      "like_count": 142,
      "comments_count": 23,
      "saved_count": 45,
      "shares_count": 12
    }
  ]
}
```

#### GET /account/:igUserId/insights — Get Account Insights
**Query:** `?access_token=<token>&metric=impressions,reach,profile_views&period=day`

### Container Publishing

#### POST /container/image — Create Image Container
**Request:**
```json
{
  "ig_user_id": "17841400123456789",
  "image_url": "https://example.com/photo.jpg",
  "caption": "Check out our new product! #new #launch",
  "publish_date": 1722470400
}
```
**Response:**
```json
{ "success": true, "id": "17841400987654321" }
```

#### POST /container/video — Create Video/Reel Container
**Request:**
```json
{
  "ig_user_id": "17841400123456789",
  "video_url": "https://example.com/video.mp4",
  "caption": "Watch our product demo! #reels #demo",
  "publish_date": 1722470400
}
```
**Response:**
```json
{ "success": true, "id": "17841400987654322" }
```

#### POST /container/carousel — Create Carousel Container
**Request:**
```json
{
  "ig_user_id": "17841400123456789",
  "children": ["container-id-1", "container-id-2", "container-id-3"],
  "caption": "Swipe to see all our products! #carousel",
  "publish_date": 1722470400
}
```
**Note:** First create individual image containers, get their IDs, then pass them as `children`.

#### POST /container/story — Create Story Container
**Request:**
```json
{
  "ig_user_id": "17841400123456789",
  "media_url": "https://example.com/story.jpg",
  "media_type": "IMAGE",
  "caption": "Behind the scenes!",
  "publish_date": 1722470400
}
```

#### GET /container/:containerId/status — Check Container Status
**Query:** `?access_token=<token>`
**Response:**
```json
{
  "status_code": "FINISHED",
  "status": "Finished processing"
}
```
Status values: `FINISHED`, `IN_PROGRESS`, `ERROR`, `EXPIRED`

#### POST /container/:containerId/publish — Publish Container
**Request:**
```json
{
  "ig_user_id": "17841400123456789"
}
```
**Response:**
```json
{
  "id": "published-media-id"
}
```

#### DELETE /media/:mediaId — Delete Media
**Query:** `?access_token=<token>`

### Product Tagging

#### POST /media/:mediaId/product-tags — Tag Products on Post
**Request:**
```json
{
  "products": [
    { "product_id": "catalog-product-id-1", "x": 0.5, "y": 0.3 },
    { "product_id": "catalog-product-id-2", "x": 0.7, "y": 0.6 }
  ]
}
```

### Business Discovery

#### GET /business-discovery/:igUserId — Discover Other Business Accounts
**Query:** `?access_token=<token>&username=targetbusiness`
**Response:**
```json
{
  "business_discovery": {
    "username": "targetbusiness",
    "name": "Target Business",
    "biography": "...",
    "followers_count": 50000,
    "media_count": 200,
    "media": {
      "data": [...]
    }
  }
}
```

### Hashtags

#### GET /hashtags/search/:igUserId — Search Hashtags
**Query:** `?access_token=<token>&q=fashion`

#### GET /hashtags/:hashtagId/media — Get Hashtag Media
**Query:** `?access_token=<token>&ig_user_id=17841400123456789`

### Direct Messages

#### POST /messages/send — Send DM
**Request:**
```json
{
  "ig_user_id": "17841400123456789",
  "recipient_id": "recipient-user-id",
  "text": "Thanks for your order! Your tracking number is..."
}
```

### Comments

#### GET /media/:mediaId/comments — Get Comments
**Query:** `?access_token=<token>`

#### POST /comments/:commentId/reply — Reply to Comment
**Request:**
```json
{ "message": "Thank you for your feedback!" }
```

---

## 7. Facebook API

Base URL: `/api/v1/social/facebook`

### GET /pages — Get All Pages
**Response:**
```json
{
  "data": [
    {
      "id": "page-id",
      "name": "My Business Page",
      "username": "mybusiness",
      "fan_count": 5000,
      "followers_count": 4800,
      "access_token": "page-access-token",
      "instagram_business_account": {
        "id": "ig-user-id",
        "username": "mybusiness"
      }
    }
  ]
}
```

### GET /pages/:pageId — Get Page Details

### POST /publish — Publish Post
**Request:**
```json
{
  "page_id": "page-id",
  "content": "Check out our new product!",
  "media_url": "https://example.com/image.jpg"
}
```

### POST /schedule — Schedule Post
**Request:**
```json
{
  "page_id": "page-id",
  "content": "Flash sale tomorrow!",
  "scheduled_at": 1722470400,
  "media_url": "https://example.com/sale.jpg"
}
```

### POST /video — Publish Video
**Request:**
```json
{
  "page_id": "page-id",
  "video_url": "https://example.com/video.mp4",
  "description": "Product demo video"
}
```

### GET /posts/:postId/comments — Get Comments
### POST /comments/:commentId/reply — Reply to Comment
### GET /posts/:postId/insights — Get Post Insights

---

## 8. WhatsApp API

Base URL: `/api/v1/social/whatsapp`

### GET /phone-number/:phoneNumberId — Get Phone Number Info
### GET /phone-numbers/:wabaId — Get All Phone Numbers
### GET /templates/:wabaId — Get Message Templates

### POST /send/text — Send Text Message
**Request:**
```json
{
  "phone_number_id": "phone-number-id",
  "to": "+1234567890",
  "message": "Your order has been shipped!"
}
```

### POST /send/template — Send Template Message
**Request:**
```json
{
  "phone_number_id": "phone-number-id",
  "to": "+1234567890",
  "template_name": "order_confirmation",
  "language_code": "en_US",
  "variables": ["John", "Order #12345"]
}
```

### POST /send/image — Send Image
**Request:**
```json
{
  "phone_number_id": "phone-number-id",
  "to": "+1234567890",
  "image_url": "https://example.com/product.jpg",
  "caption": "Here's your product!"
}
```

### POST /send/video — Send Video
**Request:**
```json
{
  "phone_number_id": "phone-number-id",
  "to": "+1234567890",
  "video_url": "https://example.com/demo.mp4",
  "caption": "Watch this product demo!"
}
```

---

## 9. Commerce API

Base URL: `/api/v1/social/commerce`

### Catalog Management

#### GET /catalogs/:businessId — List Catalogs
#### POST /catalogs/:businessId — Create Catalog
**Request:**
```json
{ "name": "My Product Catalog", "vertical": "COMMERCE" }
```

### Product Management

#### GET /catalogs/:catalogId/products — List Products
#### POST /catalogs/:catalogId/products — Add Products to Catalog
**Request:**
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

#### DELETE /catalogs/:catalogId/products/:productId — Remove Product

### Product Sets (Collections)

#### GET /catalogs/:catalogId/product-sets — List Product Sets
#### POST /catalogs/:catalogId/product-sets — Create Product Set
**Request:**
```json
{
  "name": "Summer Collection",
  "product_ids": ["product-id-1", "product-id-2", "product-id-3"]
}
```

### Order Management

#### GET /orders/:commerceAccountId — List Orders
**Query:** `?access_token=<token>&limit=25`

#### GET /orders/detail/:orderId — Get Order Details

#### POST /orders/:orderId/acknowledge — Acknowledge Order

#### POST /orders/:orderId/ship — Ship Order
**Request:**
```json
{
  "carrier": "USPS",
  "tracking_number": "9400111899223100000000"
}
```

### Shop Management

#### GET /shops/:businessId — List Shops
#### GET /shops/:shopsId/insights — Get Shop Insights
**Query:** `?access_token=<token>&metric=total_views,unique_views,purchases&period=day&date_preset=last_28d`

---

## 10. Marketing API

Base URL: `/api/v1/social/marketing`

### Ad Accounts

#### GET /accounts/:businessId — List Ad Accounts
**Response:**
```json
{
  "data": [
    {
      "id": "act_123456789",
      "name": "My Ad Account",
      "account_status": 1,
      "currency": "USD",
      "spend_cap": "10000.00",
      "amount_spent": "2500.00",
      "balance": "0"
    }
  ]
}
```

### Campaign Management

#### GET /campaigns/:adAccountId — List Campaigns
#### POST /campaigns/:adAccountId — Create Campaign
**Request:**
```json
{
  "name": "Summer Sale Campaign",
  "objective": "OUTCOME_SALES",
  "status": "PAUSED",
  "daily_budget": "5000",
  "special_ad_categories": []
}
```

#### POST /campaigns/:campaignId/update — Update Campaign
**Request:**
```json
{
  "name": "Updated Campaign Name",
  "status": "ACTIVE",
  "daily_budget": "7500"
}
```

### Ad Set Management

#### GET /adsets/:adAccountId — List Ad Sets
#### POST /adsets/:adAccountId — Create Ad Set
**Request:**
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

#### GET /creatives/:adAccountId — List Creatives
#### POST /creatives/:adAccountId — Create Creative
**Request:**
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

#### GET /ads/:adAccountId — List Ads
#### POST /ads/:adSetId — Create Ad
**Request:**
```json
{
  "name": "Summer Sale Ad",
  "adset_id": "adset-id",
  "creative": { "creative_id": "creative-id" },
  "status": "PAUSED"
}
```

### Audience Management

#### GET /audiences/:adAccountId — List Custom Audiences
#### POST /audiences/:adAccountId — Create Custom Audience
**Request:**
```json
{
  "name": "Website Visitors - 30 days",
  "description": "People who visited in last 30 days",
  "subtype": "CUSTOM",
  "customer_file_source": "USER_PROVIDED_ONLY"
}
```

#### POST /audiences/:adAccountId/lookalike — Create Lookalike Audience
**Request:**
```json
{
  "name": "Lookalike - Top Customers",
  "origin": { "id": "custom-audience-id" },
  "target_spec": {
    "targeting_spec": { "countries": ["US"] },
    "start": 0,
    "end": 1
  }
}
```

### Insights & Reporting

#### GET /insights/campaign/:campaignId — Campaign Insights
#### GET /insights/adset/:adSetId — Ad Set Insights
#### GET /insights/ad/:adId — Ad Insights
#### GET /insights/account/:adAccountId — Account Insights

**Query:** `?access_token=<token>&date_preset=last_30d`

**Response:**
```json
{
  "data": [
    {
      "impressions": "15000",
      "clicks": "450",
      "spend": "250.00",
      "reach": "12000",
      "cpc": "0.56",
      "cpm": "16.67",
      "ctr": "3.00",
      "actions": [
        { "action_type": "purchase", "value": "1200.00", "count": "24" }
      ],
      "cost_per_action_type": [
        { "action_type": "purchase", "cost_per_action_type": "10.42" }
      ]
    }
  ]
}
```

### Targeting Search

#### GET /targeting/search?q=shopping — Search Interests/Behaviors
**Query:** `?access_token=<token>&q=shopping&type=adinterest`

---

## 11. Media Upload API

Base URL: `/api/v1/media`

### POST /upload-url — Get Presigned Upload URL
**Request:**
```json
{
  "filename": "product-photo.jpg",
  "content_type": "image/jpeg"
}
```
**Response:**
```json
{
  "upload_url": "https://smms-media...r2.cloudflarestorage.com/...",
  "key": "uploads/2025/01/uuid-product-photo.jpg",
  "public_url": "https://pub-....r2.dev/uploads/2025/01/uuid-product-photo.jpg"
}
```
**Usage:** Upload directly to `upload_url` via PUT, then use `public_url` in product images or social posts.

### GET /files?prefix=uploads/ — List Files
### GET /files/:key/url — Get Public URL
### DELETE /files/:key — Delete File

---

## 12. Threads API

Base URL: `/api/v1/social/threads`

### GET /profile — Get Profile
**Query:** `?access_token=<token>`
**Response:**
```json
{
  "id": "threads-user-id",
  "username": "mybusiness",
  "name": "My Business",
  "threads_profile_picture_url": "https://...",
  "threads_biography": "Shop owner & entrepreneur"
}
```

### GET /media — Get Media
**Query:** `?access_token=<token>&limit=20`

---

## 13. YouTube API

Base URL: `/api/v1/social/youtube`

### GET /channel — Get Channel Info
### GET /channel/videos — Get Channel Videos
### GET /video/:videoId — Get Video Details
### GET /channel/analytics — Get Channel Analytics
### GET /video/:videoId/comments — Get Video Comments

---

## 14. Twitter API

Base URL: `/api/v1/social/twitter`

### GET /profile — Get Profile
### GET /tweets — Get Tweets
### POST /tweets — Post Tweet
### POST /tweets/:tweetId/reply — Reply to Tweet
### GET /search — Search Tweets

---

## 15. LinkedIn API

Base URL: `/api/v1/social/linkedin`

### GET /profile — Get Profile
### GET /organization — Get Organization
### GET /organization/posts — Get Organization Posts
### POST /organization/posts — Publish Post
### GET /organization/analytics — Get Analytics

---

## 16. Webhook API

Base URL: `/api/v1/webhook`

### GET /whatsapp — WhatsApp Webhook Verification
### POST /whatsapp — Receive WhatsApp Messages
### GET /instagram — Instagram Webhook Verification
### POST /instagram — Receive Instagram DMs/Comments

---

## 17. Data Models

### Product
```typescript
{
  id: string;           // UUID
  name: string;         // Product name
  price: number;        // Unit price
  quantity: number;     // Stock count
  category: string;     // Category name
  description: string;  // Description
  attributes: Record<string, string>;  // Flexible key-value pairs
  image_url: string;    // Product image URL
  created_at: string;   // ISO timestamp
}
```

### Checkout Record
```typescript
{
  id: string;           // UUID
  timestamp: number;    // Unix millis
  grossPrice: number;   // Before points discount
  totalPrice: number;   // After points discount
  pointsEarned: number; // Points earned this transaction
  pointsRedeemed: number; // Points used
  newTotalPoints: number; // Customer's new balance
}
```

### Customer Loyalty
```typescript
{
  phone: string;
  name: string;
  total_points: number;
  created_at: string;
  updated_at: string;
}
```

---

## 18. UI Screen Suggestions

Based on the APIs above, here are the recommended screens for the SMMS Desktop App:

### Dashboard
- Overview cards: Total Products, Total Sales, Loyalty Points Given, Active Campaigns
- Recent checkouts list
- Quick actions: Add Product, Process Sale, View Campaigns

### Products Screen
- Product list with search/filter
- Add/Edit product form (name, price, quantity, category, description, attributes, image)
- Bulk import via Excel
- Category management
- Stock level indicators

### Checkout / POS Screen
- Product search/selection
- Shopping cart
- Customer phone lookup (shows loyalty points)
- Points redemption
- Checkout button → shows receipt with points earned

### Customer Loyalty Screen
- Customer list with points balance
- Customer detail with checkout history
- Points adjustment

### Social Media Screen
- Platform selector (Instagram, Facebook, WhatsApp, etc.)
- Content composer (text, image, video, carousel)
- Media upload (via R2 presigned URLs)
- Post scheduling
- Published posts list
- Comments/replies management
- Instagram Stories publishing
- Product tagging on Instagram posts

### Instagram Shopping Screen
- Link Instagram Business Account
- Product catalog sync (your products → Meta catalog)
- Product tagging on posts
- Shop insights

### Ads Screen (Marketing API)
- Ad account selector
- Campaign list with status toggle
- Create campaign wizard (objective, budget, targeting, creative)
- Ad set management
- Audience management (custom + lookalike)
- Insights dashboard (impressions, clicks, spend, ROAS)

### Commerce / Orders Screen (Commerce API)
- Order list with status filters
- Order detail with fulfillment actions
- Acknowledge order → Ship order → Track
- Shop setup and insights
- Catalog management

### Settings Screen
- Account profile
- Platform connections (OAuth tokens for Meta, Twitter, LinkedIn, etc.)
- API access tokens
- Notification preferences

---

*This document is the single source of truth for the SMMS API. All endpoints, request/response shapes, and business logic are documented here.*
