import { Context } from 'hono';
import { UnauthorizedError } from '@smms/shared';
import type { AuthEnv } from '../index';

export async function getOAuthTokensHandler(c: Context<{ Bindings: AuthEnv }>) {
  try {
    const { userId, platform } = c.req.param();

    const token = await c.env.DB.prepare(
      'SELECT id, user_id, platform, access_token, refresh_token, expires_at, metadata, created_at FROM oauth_tokens WHERE user_id = ? AND platform = ?'
    ).bind(userId, platform).first();

    if (!token) {
      return c.json({ success: false, error: 'Token not found' }, 404);
    }

    return c.json({ success: true, data: token });
  } catch (err) {
    console.error('Get token error:', err);
    return c.json({ success: false, error: 'Failed to get token' }, 500);
  }
}

export async function saveOAuthTokenHandler(c: Context<{ Bindings: AuthEnv }>) {
  try {
    const body = await c.req.json<{
      user_id: string;
      platform: string;
      access_token: string;
      refresh_token?: string;
      expires_at?: string;
      metadata?: string;
    }>();

    const { user_id, platform, access_token, refresh_token, expires_at, metadata } = body;

    if (!user_id || !platform || !access_token) {
      return c.json({ success: false, error: 'user_id, platform, and access_token are required' }, 400);
    }

    // Upsert: delete existing then insert
    await c.env.DB.prepare(
      'DELETE FROM oauth_tokens WHERE user_id = ? AND platform = ?'
    ).bind(user_id, platform).run();

    const id = crypto.randomUUID();
    await c.env.DB.prepare(
      'INSERT INTO oauth_tokens (id, user_id, platform, access_token, refresh_token, expires_at, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(id, user_id, platform, access_token, refresh_token || null, expires_at || null, metadata || null).run();

    return c.json({ success: true, data: { id, user_id, platform } });
  } catch (err) {
    console.error('Save token error:', err);
    return c.json({ success: false, error: 'Failed to save token' }, 500);
  }
}

export async function deleteOAuthTokenHandler(c: Context<{ Bindings: AuthEnv }>) {
  try {
    const { userId, platform } = c.req.param();

    await c.env.DB.prepare(
      'DELETE FROM oauth_tokens WHERE user_id = ? AND platform = ?'
    ).bind(userId, platform).run();

    return c.json({ success: true });
  } catch (err) {
    console.error('Delete token error:', err);
    return c.json({ success: false, error: 'Failed to delete token' }, 500);
  }
}
