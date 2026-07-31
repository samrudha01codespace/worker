import { Hono } from 'hono';
import { facebookRoutes } from './routes/facebook';
import { instagramRoutes } from './routes/instagram';
import { whatsappRoutes } from './routes/whatsapp';
import { youtubeRoutes } from './routes/youtube';
import { twitterRoutes } from './routes/twitter';
import { linkedinRoutes } from './routes/linkedin';
import { threadsRoutes } from './routes/threads';
import { commerceRoutes } from './routes/commerce';
import { marketingRoutes } from './routes/marketing';
import { errorHandler } from '@smms/shared';

export interface SocialEnv {
  DB: D1Database;
  CACHE: KVNamespace;
  POST_QUEUE: Queue;
}

const app = new Hono<{ Bindings: SocialEnv }>();

app.get('/', (c) => c.json({ service: 'smms-social', status: 'ok' }));

// Route to platform-specific handlers
app.route('/facebook', facebookRoutes);
app.route('/instagram', instagramRoutes);
app.route('/whatsapp', whatsappRoutes);
app.route('/youtube', youtubeRoutes);
app.route('/twitter', twitterRoutes);
app.route('/linkedin', linkedinRoutes);
app.route('/threads', threadsRoutes);
app.route('/commerce', commerceRoutes);
app.route('/marketing', marketingRoutes);

app.notFound((c) => c.json({ success: false, error: 'Not found' }, 404));
app.onError((err, c) => errorHandler(err));

export default app;
