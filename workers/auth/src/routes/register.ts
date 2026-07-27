import { Context } from 'hono';
import { signJWT, hashPassword } from '@smms/shared';
import type { AuthEnv } from '../index';

export async function registerHandler(c: Context<{ Bindings: AuthEnv }>) {
  try {
    const body = await c.req.json<{ email: string; password: string }>();
    const { email, password } = body;

    if (!email || !password) {
      return c.json({ success: false, error: 'Email and password are required' }, 400);
    }

    if (password.length < 6) {
      return c.json({ success: false, error: 'Password must be at least 6 characters' }, 400);
    }

    // Check if user exists
    const existing = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?')
      .bind(email)
      .first();

    if (existing) {
      return c.json({ success: false, error: 'Email already registered' }, 409);
    }

    // Create user
    const userId = crypto.randomUUID();
    const passwordHash = await hashPassword(password);

    await c.env.DB.prepare(
      'INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)'
    ).bind(userId, email, passwordHash).run();

    // Generate JWT
    const token = await signJWT({ sub: userId, email }, c.env.JWT_SECRET);

    return c.json({
      success: true,
      data: {
        token,
        user: { id: userId, email }
      }
    }, 201);
  } catch (err) {
    console.error('Register error:', err);
    return c.json({ success: false, error: 'Registration failed' }, 500);
  }
}
