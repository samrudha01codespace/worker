import { Hono } from 'hono';
import {
  igCreateImageContainer, igCreateVideoContainer, igCreateCarouselContainer,
  igCreateStoryContainer, igTagProducts, igGetBusinessDiscovery,
  igSearchHashtags, igGetHashtagMedia, igSendDirectMessage,
  igGetContainerStatus, igPublishContainer, igDeleteMedia,
  igGetComments, igReplyToComment, igGetAccount, igGetMedia, igGetInsights,
  igGetAvailableCatalogs, igSearchCatalogProducts, igGetProductTags, igCheckShoppingEligibility,
  MetaAPIError,
} from '../services/meta-api';

const app = new Hono();

function handleError(err: unknown) {
  if (err instanceof MetaAPIError) {
    const status = err.httpStatus >= 400 && err.httpStatus < 600 ? err.httpStatus : 500;
    return Response.json(err.toJSON(), { status });
  }
  const msg = err instanceof Error ? err.message : 'Internal server error';
  return Response.json({ error: msg }, { status: 500 });
}

// ─── Account ───────────────────────────────────────

app.get('/account/:igUserId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    return c.json(await igGetAccount(c.req.param('igUserId'), token));
  } catch (e) { return handleError(e); }
});

app.get('/account/:igUserId/media', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const limit = Number(c.req.query('limit') || '20');
    return c.json(await igGetMedia(c.req.param('igUserId'), token, limit));
  } catch (e) { return handleError(e); }
});

app.get('/account/:igUserId/insights', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    return c.json(await igGetInsights(c.req.param('igUserId'), token));
  } catch (e) { return handleError(e); }
});

// ─── Container Publishing ──────────────────────────

app.post('/container/image', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const { ig_user_id, image_url, caption, publish_date } = await c.req.json();
    const containerId = await igCreateImageContainer(ig_user_id, token, image_url, caption, publish_date);
    return c.json({ success: true, id: containerId });
  } catch (e) { return handleError(e); }
});

app.post('/container/video', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const { ig_user_id, video_url, caption, publish_date } = await c.req.json();
    const containerId = await igCreateVideoContainer(ig_user_id, token, video_url, caption, publish_date);
    return c.json({ success: true, id: containerId });
  } catch (e) { return handleError(e); }
});

app.post('/container/carousel', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const { ig_user_id, children, caption, publish_date } = await c.req.json();
    const containerId = await igCreateCarouselContainer(ig_user_id, token, children, caption, publish_date);
    return c.json({ success: true, id: containerId });
  } catch (e) { return handleError(e); }
});

app.post('/container/story', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const { ig_user_id, media_url, media_type, caption, publish_date } = await c.req.json();
    const containerId = await igCreateStoryContainer(ig_user_id, token, media_url, media_type, caption, publish_date);
    return c.json({ success: true, id: containerId });
  } catch (e) { return handleError(e); }
});

// ─── Container Management ──────────────────────────

app.get('/container/:containerId/status', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const status = await igGetContainerStatus(c.req.param('containerId'), token);
    return c.json(status);
  } catch (e) { return handleError(e); }
});

app.post('/container/:containerId/publish', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const { ig_user_id } = await c.req.json();
    return c.json(await igPublishContainer(ig_user_id, token, c.req.param('containerId')));
  } catch (e) { return handleError(e); }
});

app.delete('/media/:mediaId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    return c.json(await igDeleteMedia(c.req.param('mediaId'), token));
  } catch (e) { return handleError(e); }
});

// ─── Product Tagging ───────────────────────────────

app.post('/media/:mediaId/product-tags', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const { products } = await c.req.json();
    return c.json(await igTagProducts(c.req.param('mediaId'), token, products));
  } catch (e) { return handleError(e); }
});

app.get('/media/:mediaId/product-tags', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    return c.json(await igGetProductTags(c.req.param('mediaId'), token));
  } catch (e) { return handleError(e); }
});

// ─── Shopping & Catalogs ────────────────────────────

app.get('/catalogs/:igUserId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    return c.json(await igGetAvailableCatalogs(c.req.param('igUserId'), token));
  } catch (e) { return handleError(e); }
});

app.get('/catalog-products/:igUserId/:catalogId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const query = c.req.query('q');
    return c.json(await igSearchCatalogProducts(
      c.req.param('igUserId'),
      c.req.param('catalogId'),
      token,
      query
    ));
  } catch (e) { return handleError(e); }
});

app.get('/shopping-eligibility/:igUserId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    return c.json(await igCheckShoppingEligibility(c.req.param('igUserId'), token));
  } catch (e) { return handleError(e); }
});

// ─── Business Discovery ────────────────────────────

app.get('/business-discovery/:igUserId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const username = c.req.query('username');
    if (!username) return c.json({ error: 'username query param required' }, 400);
    return c.json(await igGetBusinessDiscovery(c.req.param('igUserId'), token, username));
  } catch (e) { return handleError(e); }
});

// ─── Hashtags ──────────────────────────────────────

app.get('/hashtags/search/:igUserId', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const q = c.req.query('q');
    if (!q) return c.json({ error: 'q query param required' }, 400);
    return c.json(await igSearchHashtags(c.req.param('igUserId'), token, q));
  } catch (e) { return handleError(e); }
});

app.get('/hashtags/:hashtagId/media', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const igUserId = c.req.query('ig_user_id');
    if (!igUserId) return c.json({ error: 'ig_user_id query param required' }, 400);
    return c.json(await igGetHashtagMedia(c.req.param('hashtagId'), igUserId, token));
  } catch (e) { return handleError(e); }
});

// ─── Direct Messages ───────────────────────────────

app.post('/messages/send', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const { ig_user_id, recipient_id, text } = await c.req.json();
    return c.json(await igSendDirectMessage(ig_user_id, token, recipient_id, text));
  } catch (e) { return handleError(e); }
});

// ─── Comments ──────────────────────────────────────

app.get('/media/:mediaId/comments', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    return c.json(await igGetComments(c.req.param('mediaId'), token));
  } catch (e) { return handleError(e); }
});

app.post('/comments/:commentId/reply', async (c) => {
  try {
    const token = c.req.query('access_token');
    if (!token) return c.json({ error: 'access_token required' }, 400);
    const { message } = await c.req.json();
    return c.json(await igReplyToComment(c.req.param('commentId'), token, message));
  } catch (e) { return handleError(e); }
});

export { app as instagramRoutes };
