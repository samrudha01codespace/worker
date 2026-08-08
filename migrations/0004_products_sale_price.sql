-- SMMS D1 Database Schema
-- Migration: 0004_products_sale_price

-- Add sale/offer columns to products table
ALTER TABLE products ADD COLUMN sale_price REAL;
ALTER TABLE products ADD COLUMN sale_price_start TEXT;
ALTER TABLE products ADD COLUMN sale_price_end TEXT;
