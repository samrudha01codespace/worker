-- SMMS D1 Database Schema
-- Migration: 0005_product_url

-- Per-product website URL used as the catalog "link" when syncing to Meta
ALTER TABLE products ADD COLUMN product_url TEXT DEFAULT NULL;
