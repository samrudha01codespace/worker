import { Context } from 'hono';
import { signJWT, verifyPassword } from '@smms/shared';
import type { AuthEnv } from '../index';

export async function loginHandler(c: Context<{ Bindings: AuthEnv }>) {
  try {
    const body = await c.req.json<{ email: string; password: string }>();
    const { email, password } = body;

    if (!email || !password) {
      return c.json({ success: false, error: 'Email and password are required' }, 400);
    }

    // Find user
    const user = await c.env.DB.prepare(
      'SELECT id, email, password_hash FROM users WHERE email = ?'
    ).bind(email).first<{ id: string; email: string; password_hash: string }>();

    if (!user) {
      return c.json({ success: false, error: 'Invalid credentials' }, 401);
    }

    // Verify password
    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) {
      return c.json({ success: false, error: 'Invalid credentials' }, 401);
    }

    // Generate JWT
    const token = await signJWT({ sub: user.id, email: user.email }, c.env.JWT_SECRET);

    return c.json({
      success: true,
      data: {
        token,
        user: { id: user.id, email: user.email }
      }
    });
  } catch (err) {
    console.error('Login error:', err);
    return c.json({ success: false, error: 'Login failed' }, 500);
  }
}
