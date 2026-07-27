import { Context } from 'hono';

export async function rateLimitMiddleware(c: Context, next: () => Promise<void>) {
  // Rate limiting is handled via the Durable Object in the gateway
  // This middleware is a placeholder for future per-route limits
  await next();
}
