-- SMMS D1 Database Schema
-- Migration: 0003_products_sync

-- Add sync columns to products table
ALTER TABLE products ADD COLUMN meta_catalog_id TEXT DEFAULT NULL;
ALTER TABLE products ADD COLUMN meta_product_id TEXT DEFAULT NULL;
ALTER TABLE products ADD COLUMN sync_status TEXT DEFAULT 'not_synced';
ALTER TABLE products ADD COLUMN last_synced_at TEXT DEFAULT NULL;
ALTER TABLE products ADD COLUMN sync_error TEXT DEFAULT NULL;

-- User shop config (catalog ID, business ID for Meta sync)
CREATE TABLE IF NOT EXISTS user_shop_config (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  meta_business_id TEXT,
  meta_catalog_id TEXT,
  ig_user_id TEXT,
  page_id TEXT,
  page_access_token TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  UNIQUE(user_id)
);

CREATE INDEX IF NOT EXISTS idx_user_shop_config_user_id ON user_shop_config(user_id);
