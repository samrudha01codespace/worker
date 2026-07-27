import { Hono } from 'hono';
import { errorHandler } from '@smms/shared';
import { metaAdsRoutes } from './routes/meta-ads';
import { googleAdsRoutes } from './routes/google-ads';

export interface AdsEnv {
  DB: D1Database;
  CACHE: KVNamespace;
  INSIGHTS_QUEUE: Queue;
}

const app = new Hono<{ Bindings: AdsEnv }>();

app.get('/', (c) => c.json({ service: 'smms-ads', status: 'ok' }));

app.route('/meta', metaAdsRoutes);
app.route('/google', googleAdsRoutes);

app.notFound((c) => c.json({ success: false, error: 'Not found' }, 404));
app.onError((err, c) => errorHandler(err));

export default app;
