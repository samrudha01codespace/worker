import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { productsRoutes } from './routes/products';
import { checkoutRoutes } from './routes/checkout';
import { contactsRoutes } from './routes/contacts';
import { errorHandler } from '@smms/shared';

export interface ProductsEnv {
  DB: D1Database;
}

const app = new Hono<{ Bindings: ProductsEnv }>();

app.use('*', cors({ origin: '*', allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'], allowHeaders: ['Content-Type', 'Authorization'] }));

app.use('*', async (c, next) => {
  const userId = c.req.header('X-User-Id');
  const userEmail = c.req.header('X-User-Email');
  if (userId) c.set('userId' as never, userId as never);
  if (userEmail) c.set('userEmail' as never, userEmail as never);
  await next();
});

app.get('/', (c) => c.json({ service: 'smms-products', status: 'ok' }));

app.route('/products', productsRoutes);
app.route('/checkout', checkoutRoutes);
app.route('/contacts', contactsRoutes);

app.notFound((c) => c.json({ success: false, error: 'Not found' }, 404));
app.onError((err, c) => errorHandler(err));

export default app;
