import { Hono } from 'hono';
import { errorHandler } from '@smms/shared';
import { generatePresignedUpload, listFiles, deleteFile, getFileUrl } from './services/r2-upload';

export interface MediaEnv {
  MEDIA_BUCKET: R2Bucket;
  MEDIA_QUEUE: Queue;
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET_NAME?: string;
  PUBLIC_URL?: string;
}

const app = new Hono<{ Bindings: MediaEnv }>();

app.get('/', (c) => c.json({ service: 'smms-media', status: 'ok' }));

// Generate presigned URL for direct upload
app.post('/upload-url', async (c) => {
  try {
    const body = await c.req.json<{ filename: string; content_type: string }>();
    const result = await generatePresignedUpload(c.env, body.filename, body.content_type);
    return c.json({ success: true, data: result });
  } catch (err) {
    return errorHandler(err);
  }
});

// List files in bucket
app.get('/files', async (c) => {
  try {
    const prefix = c.req.query('prefix') || '';
    const limit = Number(c.req.query('limit') || '50');
    const files = await listFiles(c.env, prefix, limit);
    return c.json({ success: true, data: files });
  } catch (err) {
    return errorHandler(err);
  }
});

// Get file URL
app.get('/files/:key/url', async (c) => {
  const key = c.req.param('key');
  const url = getFileUrl(c.env, key);
  return c.json({ success: true, data: { url } });
});

// Delete file
app.delete('/files/:key', async (c) => {
  try {
    const key = c.req.param('key');
    await deleteFile(c.env, key);
    return c.json({ success: true });
  } catch (err) {
    return errorHandler(err);
  }
});

// Webhook for R2 events (post-upload processing)
app.post('/events', async (c) => {
  try {
    const body = await c.req.json();
    console.log('R2 event received:', body);
    return c.json({ success: true });
  } catch (err) {
    return errorHandler(err);
  }
});

app.notFound((c) => c.json({ success: false, error: 'Not found' }, 404));
app.onError((err, c) => errorHandler(err));

export default app;
