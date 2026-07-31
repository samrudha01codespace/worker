// ─── User & Auth ────────────────────────────────────
export interface User {
  id: string;
  email: string;
  password_hash: string;
  created_at: string;
  updated_at: string;
}

export interface OAuthToken {
  id: string;
  user_id: string;
  platform: string;
  access_token: string;
  refresh_token?: string;
  expires_at?: string;
  metadata?: string; // JSON string
  created_at: string;
  updated_at: string;
}

export interface RegisterRequest {
  email: string;
  password: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface AuthResponse {
  token: string;
  user: { id: string; email: string };
}

export interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_at?: string;
  metadata?: string;
}

// ─── API Response Wrapper ───────────────────────────
export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

// ─── Social Media ───────────────────────────────────
export interface PublishPostRequest {
  page_id: string;
  content: string;
  post_type: 'text' | 'image' | 'video';
  media_url?: string;
  scheduled_at?: number; // unix timestamp
}

export interface SchedulePostRequest {
  page_id: string;
  content: string;
  scheduled_at: number;
  post_type: 'text' | 'image' | 'video';
  media_url?: string;
}

// ─── Ads ────────────────────────────────────────────
export interface CreateCampaignRequest {
  account_id: string;
  name: string;
  objective?: string;
  status?: string;
  daily_budget?: number;
}

export interface AdInsightMetric {
  spend: number;
  impressions: number;
  clicks: number;
  reach: number;
  ctr?: number;
}

// ─── Media ──────────────────────────────────────────
export interface UploadURLRequest {
  filename: string;
  content_type: string;
}

export interface PresignedURLResponse {
  upload_url: string;
  key: string;
  public_url: string;
}

// ─── Products ──────────────────────────────────────
export interface Product {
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

export interface CheckoutProduct {
  id: string;
  name: string;
  price: number;
  quantity: number;
  attributes?: Record<string, string>;
}

export interface CheckoutRequest {
  phone: string;
  customerName?: string;
  products: CheckoutProduct[];
  pointsRedeemed?: number;
}

export interface CheckoutResponse {
  id: string;
  timestamp: number;
  grossPrice: number;
  totalPrice: number;
  pointsEarned: number;
  pointsRedeemed: number;
  newTotalPoints: number;
}

export interface CustomerLoyalty {
  phone: string;
  name?: string;
  total_points: number;
  created_at: string;
  updated_at: string;
}
