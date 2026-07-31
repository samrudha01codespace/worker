-- SMMS D1 Database Schema
-- Migration: 0002_products_expand

-- Add quantity and category columns to products table
ALTER TABLE products ADD COLUMN quantity INTEGER DEFAULT 0;
ALTER TABLE products ADD COLUMN category TEXT DEFAULT '';
ALTER TABLE products ADD COLUMN attributes TEXT DEFAULT '{}';

-- Checkout records table
CREATE TABLE IF NOT EXISTS checkout_records (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL,
  items TEXT NOT NULL,
  gross_price REAL NOT NULL,
  total_price REAL NOT NULL,
  points_earned REAL DEFAULT 0,
  points_redeemed REAL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Customer loyalty points table
CREATE TABLE IF NOT EXISTS customer_loyalty (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  name TEXT,
  total_points REAL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  UNIQUE(user_id, phone)
);

CREATE INDEX IF NOT EXISTS idx_checkout_records_user_id ON checkout_records(user_id);
CREATE INDEX IF NOT EXISTS idx_checkout_records_contact_id ON checkout_records(user_id, contact_id);
CREATE INDEX IF NOT EXISTS idx_customer_loyalty_user_id ON customer_loyalty(user_id);
CREATE INDEX IF NOT EXISTS idx_customer_loyalty_phone ON customer_loyalty(user_id, phone);
