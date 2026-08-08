# SMMS Workers (Shop Marketing Management System - Backend)

SMMS Workers is a comprehensive, production-grade backend platform built on **Cloudflare Workers** using a microservices architecture with service bindings. It powers the SMMS Desktop App (KMP/Compose Multiplatform) by providing multi-platform social media management, advertising campaigns, product inventory with Meta Commerce sync, customer loyalty programs, and real-time webhook handling.

---

## 🌟 Feature Overview

### 📱 Social Media Management (9 Platforms)
- **Instagram:** Container publishing (image/video/carousel/story), product tagging, business discovery, hashtag search, DMs, comments
- **Facebook:** Page management, post publishing (text/image/video), scheduling, comments/replies, insights
- **WhatsApp:** Text/template/image/video messaging, template management
- **Twitter/X:** Profile management, tweet posting, replies, search
- **LinkedIn:** Profile/organization management, post publishing, analytics
- **YouTube:** Channel info, video management, analytics, comments
- **Threads:** Profile and media management
- **Meta Commerce:** Catalog management, product sync, order fulfillment, shop insights
- **Meta Marketing:** Campaign/ad set/creative/audience management, insights reporting

### 🛒 Product Management & Commerce
- **Full CRUD:** Create, read, update, delete products with categories and attributes
- **Meta Shop Sync:** Automatic synchronization to Meta Commerce catalogs with retry logic
- **Bulk Operations:** Bulk create, inventory replacement, search/filter
- **Catalog Setup:** Auto-detect or manually configure Meta business accounts and catalogs

### 💳 Checkout & Loyalty
- **Point-of-Sale:** Process sales with automatic inventory decrement
- **Loyalty Points:** Earn points from product attributes, redeem on checkout
- **Customer Management:** Phone-based loyalty tracking with purchase history

### 📣 Ad Campaign Management
- **Meta Ads:** Campaigns, ad sets, creatives, ads, custom/lookalike audiences, insights
- **Google Ads:** Campaigns, ad groups, GAQL queries, performance tracking
- **Cross-Platform Analytics:** Impressions, clicks, conversions, ROAS

### 📁 Media Storage
- **Cloudflare R2:** S3-compatible object storage for media files
- **Presigned URLs:** Direct client upload without server proxy
- **File Management:** List, get public URLs, delete files

### 🔔 Real-Time Webhooks
- **WhatsApp Webhooks:** Receive incoming messages with verification
- **Instagram Webhooks:** Receive DMs and comments
- **Durable Objects:** WebSocket-based real-time message broadcasting
- **Message History:** Last 1000 messages stored per user

### 🔐 Authentication & Security
- **JWT Authentication:** HS256 tokens with Web Crypto API (zero dependencies)
- **KV Caching:** 5-minute TTL for JWT verification performance
- **Password Hashing:** SHA-256 secure password storage
- **OAuth Token Management:** Secure storage for platform access tokens

---

## 🏗️ Architecture & System Design

### High-Level Design (HLD)

```mermaid
graph TB
    subgraph Client["🖥️ Desktop App (KMP / Compose Multiplatform)"]
        UI["Compose UI"]
        WebhookSrv["Local Webhook Server\nKtor :8081"]
    end

    subgraph CF["☁️ Cloudflare Workers Backend"]
        GW["API Gateway\nsmms-gateway"]
        
        subgraph Workers["Microservices"]
            AUTH["Auth Worker\nsmms-auth"]
            SOCIAL["Social Worker\nsmms-social"]
            PRODUCTS["Products Worker\nsmms-products"]
            ADS["Ads Worker\nsmms-ads"]
            MEDIA["Media Worker\nsmms-media"]
            WH["Webhook Worker\nsmms-webhook"]
        end

        subgraph Storage["Cloudflare Services"]
            D1[("D1 Database\nsmms-users")]
            KV[("KV Store\nJWT Cache / Sessions / Rate Limit")]
            R2[("R2 Bucket\nsmms-media")]
            DO["Durable Objects\nWebSocket Hub"]
            Q["Queues\nPost / Insights / Media"]
        end
    end

    subgraph External["🌐 External APIs"]
        META["Meta Graph API v25.0\nFacebook / Instagram / WhatsApp\nCommerce / Marketing"]
        GADS["Google Ads API v17"]
        TW["Twitter/X API v2"]
        LI["LinkedIn API 202401"]
        YT["YouTube Data API v3\nAnalytics API v2"]
        THR["Threads API v1.0"]
    end

    UI -->|"REST / JWT Auth"| GW
    WebhookSrv -->|"Receive Webhooks"| WH
    GW -->|"Service Bindings"| AUTH
    GW -->|"Service Bindings"| SOCIAL
    GW -->|"Service Bindings"| PRODUCTS
    GW -->|"Service Bindings"| ADS
    GW -->|"Service Bindings"| MEDIA
    AUTH --> D1
    AUTH --> KV
    SOCIAL --> D1
    SOCIAL --> KV
    PRODUCTS --> D1
    ADS --> D1
    ADS --> KV
    MEDIA --> R2
    WH --> DO
    WH --> KV
    SOCIAL --> META
    SOCIAL --> TW
    SOCIAL --> LI
    SOCIAL --> YT
    SOCIAL --> THR
    ADS --> GADS
    PRODUCTS -->|"Meta Catalog Sync"| META
    Q --> SOCIAL
    Q --> ADS
    Q --> MEDIA
```

**Gateway URL:** `https://smms-gateway.samrudhakshirsagar.workers.dev`

---

### Low-Level Design (LLD)

#### Gateway & Authentication Flow

```mermaid
sequenceDiagram
    participant C as Desktop App
    participant GW as Gateway Worker
    participant KV as KV Cache
    participant AUTH as Auth Worker
    participant D1 as D1 Database

    C->>GW: POST /api/v1/auth/login {email, password}
    GW->>AUTH: Forward request (Service Binding)
    AUTH->>D1: SELECT * FROM users WHERE email = ?
    D1-->>AUTH: User row
    AUTH->>AUTH: Verify password (SHA-256 hash)
    AUTH->>AUTH: Generate JWT (HS256, Web Crypto, 24h expiry)
    AUTH-->>GW: {token, user}
    GW-->>C: 200 OK {token, user}

    Note over C,GW: Subsequent requests carry Authorization: Bearer <token>

    C->>GW: GET /api/v1/products (Authorization: Bearer <token>)
    GW->>KV: Check JWT cache (key: jwt:<token>)
    alt Cache Hit
        KV-->>GW: Cached claims {userId, email}
    else Cache Miss
        GW->>GW: Verify JWT (Web Crypto HS256)
        GW->>KV: Store claims (TTL: 5 min)
    end
    GW->>GW: Inject X-User-Id, X-User-Email headers
    GW->>AUTH: Forward (via Service Binding)
    AUTH-->>GW: Response
    GW-->>C: 200 OK
```

---

#### Social Media Posting Flow

```mermaid
sequenceDiagram
    participant C as Desktop App
    participant GW as Gateway
    participant SW as Social Worker
    participant Q as Queue
    participant META as Meta Graph API
    participant TW as Twitter API
    participant LI as LinkedIn API

    C->>GW: POST /api/v1/social/publish {platforms[], content, media}
    GW->>SW: Forward (Service Binding)
    
    loop For each platform
        alt Facebook/Instagram
            SW->>META: POST /me/feed or /me/media
            META-->>SW: {post_id}
            SW->>SW: Save to D1 broadcasts table
        else Twitter/X
            SW->>TW: POST /2/tweets
            TW-->>SW: {data.id}
        else LinkedIn
            SW->>LI: POST /ugcPosts
            LI-->>SW: {id}
        end
    end
    
    SW-->>GW: {results: [{platform, postId, status}]}
    GW-->>C: 200 OK

    Note over SW,Q: Async insights polling via Queue
    SW->>Q: Enqueue insights job
    Q->>SW: Process insights aggregation
```

---

#### Product Management & Meta Commerce Sync

```mermaid
sequenceDiagram
    participant C as Desktop App
    participant GW as Gateway
    participant PW as Products Worker
    participant D1 as D1 Database
    participant META as Meta Commerce API

    C->>GW: POST /api/v1/products {name, price, image, category}
    GW->>PW: Forward (Service Binding)
    PW->>D1: INSERT INTO products (sync_status='pending')
    
    alt Catalog Configured
        PW->>META: POST /<catalog_id>/products (batch sync)
        META-->>PW: {handle}
        
        alt Sync Success
            PW->>D1: UPDATE products SET sync_status='synced', meta_product_id=?
        else Sync Failed
            PW->>D1: UPDATE products SET sync_status='failed', sync_error=?
        end
    end
    
    PW-->>GW: 201 Created {product}
    GW-->>C: 201 OK

    Note over C,META: Products auto-sync to Meta Shop catalog on create/update
```

---

#### Checkout & Loyalty Points Flow

```mermaid
sequenceDiagram
    participant C as Desktop App
    participant GW as Gateway
    participant PW as Products Worker
    participant D1 as D1 Database

    C->>GW: POST /api/v1/products/checkout {products[], phone, pointsRedeemed}
    GW->>PW: Forward (Service Binding)
    PW->>D1: SELECT * FROM products WHERE id IN (?)
    PW->>PW: Calculate total, validate stock
    PW->>D1: INSERT INTO checkout_records
    
    opt Customer Phone Provided
        PW->>D1: SELECT * FROM customer_loyalty WHERE phone = ?
        alt Existing Customer
            PW->>D1: UPDATE customer_loyalty SET points = points + ?
        else New Customer
            PW->>D1: INSERT INTO customer_loyalty (points = ?)
        end
    end
    
    PW->>D1: UPDATE products SET quantity = quantity - ?
    PW-->>GW: 200 OK {checkout_id, total, points_earned, new_balance}
    GW-->>C: 200 OK
```

---

#### Webhook Real-Time Message Flow

```mermaid
sequenceDiagram
    participant META as Meta Platform
    participant GW as Gateway
    participant WH as Webhook Worker
    participant DO as Durable Object
    participant WS as WebSocket Connection
    participant C as Desktop Inbox

    Note over META,WH: WhatsApp / Instagram webhook verification
    META->>GW: GET /api/v1/webhook/whatsapp (hub.verify_token)
    GW->>WH: Forward (Service Binding)
    WH->>WH: Verify token against KV
    WH-->>META: hub.challenge

    Note over META,C: Incoming message flow
    META->>GW: POST /api/v1/webhook/whatsapp {entry[].changes[].value.messages[]}
    GW->>WH: Forward (Service Binding)
    WH->>WH: Parse message (text/image/video/template)
    WH->>DO: Fetch Durable Object by user_id
    DO->>DO: Store message (max 1000 history)
    DO->>DO: Broadcast to all connected WebSockets
    
    loop Each connected client
        DO->>WS: {type: 'message', message: {...}}
        WS->>C: Update Inbox UI
    end
```

---

#### Ad Campaign Management Flow

```mermaid
sequenceDiagram
    participant C as Desktop App
    participant GW as Gateway
    participant AW as Ads Worker
    participant KV as KV Cache
    participant META as Meta Marketing API
    participant GADS as Google Ads API

    C->>GW: POST /api/v1/ads/campaigns {platform, campaign_data}
    GW->>AW: Forward (Service Binding)
    
    alt Meta Ads
        AW->>META: POST /act_<ad_account>/campaigns
        META-->>AW: {id}
        AW->>AW: Save to D1 ads_campaigns table
    else Google Ads
        AW->>GADS: POST /customers/<id>/campaigns
        GADS-->>AW: {resourceName}
        AW->>AW: Save to D1 ads_campaigns table
    end
    
    AW-->>GW: 201 Created {campaign}
    GW-->>C: 201 OK

    Note over C,GADS: Insights polling via Queues for async aggregation
    C->>GW: GET /api/v1/ads/insights/:campaign_id
    GW->>AW: Forward
    AW->>KV: Check cache (TTL: 5 min)
    alt Cache Miss
        AW->>META: GET /<campaign_id>/insights
        META-->>AW: {impressions, clicks, conversions, spend}
        AW->>KV: Cache insights
    end
    AW-->>GW: {insights}
    GW-->>C: 200 OK
```

---

#### Media Upload Flow

```mermaid
sequenceDiagram
    participant C as Desktop App
    participant GW as Gateway
    participant MW as Media Worker
    participant R2 as Cloudflare R2

    C->>GW: POST /api/v1/media/upload-url {filename, content_type}
    GW->>MW: Forward (Service Binding)
    MW->>MW: Generate presigned PUT URL (S3 Sig V4)
    MW-->>GW: {upload_url, key, public_url}
    GW-->>C: 200 OK

    C->>R2: PUT <upload_url> (raw file body)
    R2-->>C: 200 OK

    Note over C,R2: Desktop uploads directly to R2 (no server proxy needed)
    C->>GW: POST /api/v1/media/confirm {file_url}
    GW->>MW: Forward
    MW->>MW: Verify file exists in R2
    MW-->>GW: 200 OK
    GW-->>C: 200 OK
```

---

### Database Schema

```mermaid
erDiagram
    users {
        string id PK
        string email UK
        string password_hash
        timestamp created_at
        timestamp updated_at
    }

    oauth_tokens {
        string id PK
        string user_id FK
        string platform
        string access_token
        string refresh_token
        timestamp expires_at
        json metadata
    }

    products {
        string id PK
        string user_id FK
        string name
        float price
        int quantity
        string category
        string description
        json attributes
        string image_url
        string sync_status
        string meta_catalog_id
        string meta_product_id
        timestamp last_synced_at
        string sync_error
        timestamp created_at
    }

    contacts {
        string id PK
        string user_id FK
        string name
        string phone
        string email
        json metadata
        timestamp created_at
    }

    broadcasts {
        string id PK
        string user_id FK
        string platform
        string content
        string media_url
        string status
        timestamp scheduled_at
        timestamp published_at
        timestamp created_at
    }

    ads_campaigns {
        string id PK
        string user_id FK
        string platform
        string campaign_id
        string name
        string status
        float budget
        json metadata
        timestamp created_at
    }

    checkout_records {
        string id PK
        string user_id FK
        string contact_id FK
        json items
        float gross_price
        float total_price
        int points_earned
        int points_redeemed
        timestamp created_at
    }

    customer_loyalty {
        string id PK
        string user_id FK
        string phone UK
        string name
        float total_points
        timestamp created_at
        timestamp updated_at
    }

    user_shop_config {
        string id PK
        string user_id FK UK
        string meta_business_id
        string meta_catalog_id
        string ig_user_id
        string page_id
        string page_access_token
        timestamp created_at
    }

    users ||--o{ oauth_tokens : "has"
    users ||--o{ products : "owns"
    users ||--o{ contacts : "manages"
    users ||--o{ broadcasts : "creates"
    users ||--o{ ads_campaigns : "runs"
    users ||--o{ checkout_records : "processes"
    users ||--o{ customer_loyalty : "earns"
    users ||--o| user_shop_config : "configures"
    contacts ||--o{ checkout_records : "linked_to"
```

---

## 🛠 Technical Architecture

### Core Technologies

| Technology | Purpose |
|-----------|---------|
| **Cloudflare Workers** | Serverless compute runtime (V8 isolates) |
| **Hono** | Lightweight, fast web framework for Workers |
| **Cloudflare D1** | Serverless SQL database (SQLite-based) |
| **Cloudflare R2** | S3-compatible object storage for media |
| **Cloudflare KV** | Global key-value store (caching, sessions) |
| **Cloudflare Queues** | Async message queuing for background jobs |
| **Cloudflare Durable Objects** | Stateful WebSocket coordination |
| **TypeScript** (strict, ESNext) | Type-safe language |
| **pnpm** | Package manager with workspace support |
| **Wrangler** | Cloudflare Workers CLI for dev/deploy |
| **Web Crypto API** | JWT signing/verification, password hashing (zero deps) |
| **Service Bindings** | Worker-to-worker communication without network hops |

### External API Integrations

| Platform | API Version | Operations |
|----------|------------|------------|
| **Meta/Facebook Graph API** | v25.0 | Instagram, Facebook, WhatsApp, Commerce, Marketing |
| **Threads API** | v1.0 | Profile, media |
| **Twitter API** | v2 | Profile, tweets, search |
| **YouTube Data API** | v3 | Channel, videos, comments |
| **YouTube Analytics API** | v2 | Channel analytics |
| **LinkedIn API** | 202401 | Profile, organization, posts, analytics |
| **Google Ads API** | v17 | Accounts, campaigns, ad groups, insights |

### Project Structure

```
smms-workers/
├── workers/
│   ├── gateway/                 # API Gateway (JWT auth + routing)
│   │   ├── src/index.ts         # Main gateway with service bindings
│   │   ├── wrangler.toml        # Worker config
│   │   └── package.json
│   ├── auth/                    # Authentication & OAuth tokens
│   │   ├── src/index.ts         # Register, login, token management
│   │   ├── migrations/          # D1 migrations
│   │   └── wrangler.toml
│   ├── social/                  # Social media integrations (9 platforms)
│   │   ├── src/index.ts         # Instagram, Facebook, WhatsApp, etc.
│   │   └── wrangler.toml
│   ├── ads/                     # Ad platform management
│   │   ├── src/index.ts         # Meta Ads, Google Ads
│   │   └── wrangler.toml
│   ├── media/                   # File upload/storage
│   │   ├── src/index.ts         # R2 presigned URLs, file management
│   │   └── wrangler.toml
│   ├── products/                # Product CRUD, checkout, loyalty
│   │   ├── src/index.ts         # Products, Meta Shop sync, POS
│   │   └── wrangler.toml
│   └── webhook/                 # Incoming webhooks
│       ├── src/index.ts         # WhatsApp, Instagram webhooks
│       └── wrangler.toml
├── packages/
│   └── shared/                  # Shared types, JWT, error handling
│       ├── src/
│       │   ├── types.ts         # TypeScript interfaces
│       │   ├── jwt.ts           # JWT utilities (Web Crypto)
│       │   ├── errors.ts        # Custom error classes
│       │   └── index.ts         # Re-exports
│       └── package.json
├── migrations/                  # D1 database migrations
│   ├── 0001_initial.sql         # users, oauth_tokens, products, etc.
│   ├── 0002_products_expand.sql # quantity, category, checkout, loyalty
│   └── 0003_products_sync.sql   # Meta sync fields, user_shop_config
├── API_README.md                # Complete API documentation (1275 lines)
├── CLIENT_FEATURES.md           # Feature changelog for client team
├── package.json                 # Root monorepo config
├── pnpm-workspace.yaml          # Workspace: packages/*, workers/*
└── tsconfig.base.json           # Shared TypeScript config
```

---

## 🚀 Getting Started

### Prerequisites

- **Node.js** 18+ and **pnpm** 8+
- **Wrangler CLI** (`npm install -g wrangler`)
- **Cloudflare Account** with Workers, D1, R2, KV, Queues, and Durable Objects enabled

### Local Development

1. **Clone the repository:**
   ```bash
   git clone <repository-url>
   cd smms-workers
   ```

2. **Install dependencies:**
   ```bash
   pnpm install
   ```

3. **Set up D1 database:**
   ```bash
   # Create the database
   wrangler d1 create smms-users
   
   # Run migrations
   wrangler d1 migrations apply smms-users --local
   ```

4. **Configure wrangler.toml files:**
   Update each worker's `wrangler.toml` with your:
   - D1 database binding ID
   - KV namespace IDs
   - R2 bucket name
   - Queue names
   - Durable Object class name

5. **Start local development:**
   ```bash
   # Run all workers locally
   pnpm dev
   
   # Or run individual workers
   pnpm --filter gateway dev
   pnpm --filter auth dev
   ```

### Deployment

1. **Deploy shared package first:**
   ```bash
   pnpm --filter @smms/shared build
   ```

2. **Deploy workers in order:**
   ```bash
   # Deploy auth first (other workers depend on it)
   pnpm --filter auth deploy
   
   # Deploy remaining workers
   pnpm --filter social deploy
   pnpm --filter ads deploy
   pnpm --filter media deploy
   pnpm --filter products deploy
   pnpm --filter webhook deploy
   
   # Deploy gateway last (routes to all others)
   pnpm --filter gateway deploy
   ```

3. **Run D1 migrations on production:**
   ```bash
   wrangler d1 migrations apply smms-users --remote
   ```

---

## 📱 Service Bindings

| Service | Worker Name | Auth Required | Purpose |
|---------|-------------|---------------|---------|
| `/api/v1/auth/*` | smms-auth | No (public) | User registration, login, OAuth tokens |
| `/api/v1/social/*` | smms-social | Yes (JWT) | Social media integrations |
| `/api/v1/ads/*` | smms-ads | Yes (JWT) | Ad campaign management |
| `/api/v1/media/*` | smms-media | Yes (JWT) | File upload/storage |
| `/api/v1/products/*` | smms-products | Yes (JWT) | Products, checkout, loyalty |
| `/api/v1/webhook/*` | smms-webhook | No (Meta verifies) | Incoming webhooks |

---

## 🧪 Testing

### Unit Tests
```bash
pnpm test
```

### Integration Tests
```bash
# Test with local D1
wrangler d1 execute smms-users --local --command "SELECT * FROM users"
```

### Manual Testing
- Test authentication flow with register/login
- Verify webhook server functionality with Meta's webhook verification
- Test product sync with Meta Commerce catalog
- Verify media upload via presigned URLs

---

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

### Development Guidelines
- Follow TypeScript strict mode conventions
- Use Hono patterns for new routes
- Write tests for new features
- Update API_README.md for new endpoints
- Update CLIENT_FEATURES.md for client-facing changes

---

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

---

## 📞 Support

For support and questions:
- Read the [API_README.md](API_README.md) for complete API documentation
- Check [CLIENT_FEATURES.md](CLIENT_FEATURES.md) for feature changelog
- Create an issue in the repository
- Contact the development team

---

## 🙏 Acknowledgments

- [Cloudflare](https://www.cloudflare.com/) for Workers, D1, R2, KV, Queues, and Durable Objects
- [Hono](https://hono.dev/) for the amazing lightweight web framework
- [Meta](https://developers.facebook.com/) for Graph API, Commerce, and Marketing APIs
- [Google](https://ads.google.com/) for Google Ads API
- The open-source community for incredible libraries

---

*Built for the future of multi-channel marketing.*
