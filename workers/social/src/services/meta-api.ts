const META_BASE = 'https://graph.facebook.com/v25.0';

// ─── Meta API Error ────────────────────────────────

export interface MetaErrorDetail {
  message: string;
  type: string;
  code: number;
  error_subcode?: number;
  fbtrace_id?: string;
  error_user_title?: string;
  error_user_msg?: string;
}

export class MetaAPIError extends Error {
  public readonly type: string;
  public readonly code: number;
  public readonly error_subcode?: number;
  public readonly fbtrace_id?: string;
  public readonly error_user_title?: string;
  public readonly error_user_msg?: string;
  public readonly httpStatus: number;

  constructor(detail: MetaErrorDetail, httpStatus: number) {
    super(detail.message);
    this.name = 'MetaAPIError';
    this.type = detail.type;
    this.code = detail.code;
    this.error_subcode = detail.error_subcode;
    this.fbtrace_id = detail.fbtrace_id;
    this.error_user_title = detail.error_user_title;
    this.error_user_msg = detail.error_user_msg;
    this.httpStatus = httpStatus;
  }

  toJSON() {
    return {
      error: this.message,
      meta_error: {
        type: this.type,
        code: this.code,
        error_subcode: this.error_subcode,
        fbtrace_id: this.fbtrace_id,
        error_user_title: this.error_user_title,
        error_user_msg: this.error_user_msg,
      },
    };
  }
}

function parseMetaError(body: string, status: number): MetaAPIError {
  try {
    const parsed = JSON.parse(body);
    const err = parsed.error;
    if (err) {
      return new MetaAPIError(
        {
          message: err.message || 'Unknown Meta API error',
          type: err.type || 'Unknown',
          code: err.code || status,
          error_subcode: err.error_subcode,
          fbtrace_id: err.fbtrace_id,
          error_user_title: err.error_user_title,
          error_user_msg: err.error_user_msg,
        },
        status
      );
    }
  } catch {
    // not JSON
  }
  return new MetaAPIError(
    { message: body || 'Unknown Meta API error', type: 'Unknown', code: status },
    status
  );
}

// ─── HTTP Helpers ──────────────────────────────────

async function metaFetch(url: string, params?: Record<string, string>): Promise<unknown> {
  const sep = url.includes('?') ? '&' : '?';
  const qs = params ? sep + new URLSearchParams(params).toString() : '';
  const res = await fetch(`${url}${qs}`);
  if (!res.ok) {
    const body = await res.text();
    throw parseMetaError(body, res.status);
  }
  return res.json();
}

async function metaPost(url: string, body: Record<string, unknown>, accessToken: string): Promise<unknown> {
  const sep = url.includes('?') ? '&' : '?';
  const res = await fetch(`${url}${sep}access_token=${accessToken}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw parseMetaError(text, res.status);
  }
  return res.json();
}

async function metaDelete(url: string): Promise<unknown> {
  const res = await fetch(url, { method: 'DELETE' });
  if (!res.ok) {
    const text = await res.text();
    throw parseMetaError(text, res.status);
  }
  return res.json();
}

// ─── Validation Helpers ────────────────────────────

function requireParam(name: string, value: string | undefined | null): void {
  if (!value || value.trim() === '') {
    throw new MetaAPIError(
      { message: `${name} is required`, type: 'ValidationError', code: 400 },
      400
    );
  }
}

function validateUrl(name: string, url: string): void {
  try {
    new URL(url);
  } catch {
    throw new MetaAPIError(
      { message: `${name} must be a valid URL, got: ${url}`, type: 'ValidationError', code: 400 },
      400
    );
  }
}

function validateCaption(caption: string): void {
  if (caption.length > 2200) {
    throw new MetaAPIError(
      { message: `Caption exceeds 2200 characters (got ${caption.length})`, type: 'ValidationError', code: 400 },
      400
    );
  }
}

function validatePublishDate(publishDate?: number): void {
  if (publishDate) {
    const now = Math.floor(Date.now() / 1000);
    if (publishDate <= now) {
      throw new MetaAPIError(
        { message: 'publish_date must be in the future', type: 'ValidationError', code: 400 },
        400
      );
    }
  }
}

// ─── Facebook ───────────────────────────────────────

export async function fbGetPages(accessToken: string) {
  return metaFetch(`${META_BASE}/me/accounts`, {
    fields: 'id,name,username,picture,cover,fan_count,followers_count,about,category,website,access_token,tasks,instagram_business_account{id,name,username,profile_picture_url,followers_count}',
    access_token: accessToken,
  });
}

export async function fbGetPageDetails(pageId: string, pageAccessToken: string) {
  return metaFetch(`${META_BASE}/${pageId}`, {
    fields: 'id,name,published_posts.limit(10){id,message,created_time,full_picture,permalink_url},scheduled_posts{id,message,scheduled_publish_time},instagram_business_account{id,name,username,profile_picture_url,followers_count}',
    access_token: pageAccessToken,
  });
}

export async function fbPublishPost(pageId: string, pageAccessToken: string, message: string, link?: string) {
  const body: Record<string, unknown> = { message };
  if (link) body.link = link;
  return metaPost(`${META_BASE}/${pageId}/feed`, body, pageAccessToken);
}

export async function fbSchedulePost(pageId: string, pageAccessToken: string, message: string, scheduledPublishTime: number, link?: string) {
  const body: Record<string, unknown> = { message, published: false, scheduled_publish_time: scheduledPublishTime };
  if (link) body.link = link;
  return metaPost(`${META_BASE}/${pageId}/feed`, body, pageAccessToken);
}

export async function fbPublishImage(pageId: string, pageAccessToken: string, imageUrl: string, caption: string) {
  return metaPost(`${META_BASE}/${pageId}/photos`, { url: imageUrl, caption }, pageAccessToken);
}

export async function fbPublishVideo(pageId: string, pageAccessToken: string, videoUrl: string, description: string) {
  return metaPost(`${META_BASE}/${pageId}/videos`, { file_url: videoUrl, description }, pageAccessToken);
}

export async function fbGetComments(postId: string, pageAccessToken: string) {
  return metaFetch(`${META_BASE}/${postId}/comments`, {
    fields: 'id,message,from,created_time',
    access_token: pageAccessToken,
    order: 'reverse_chronological',
  });
}

export async function fbReplyToComment(commentId: string, pageAccessToken: string, message: string) {
  return metaPost(`${META_BASE}/${commentId}/comments`, { message }, pageAccessToken);
}

export async function fbGetPostInsights(postId: string, pageAccessToken: string, metric = 'post_media_view,post_total_media_view_unique') {
  return metaFetch(`${META_BASE}/${postId}/insights`, {
    access_token: pageAccessToken,
    metric,
  });
}

export async function fbGetPageInsights(pageId: string, pageAccessToken: string, metric = 'page_follows,page_media_view', period = 'day') {
  return metaFetch(`${META_BASE}/${pageId}/insights`, {
    metric, period, access_token: pageAccessToken,
  });
}

// ─── Instagram: Publishing ─────────────────────────

export async function igCreateImageContainer(igUserId: string, accessToken: string, imageUrl: string, caption: string, publishDate?: number) {
  requireParam('ig_user_id', igUserId);
  requireParam('image_url', imageUrl);
  requireParam('caption', caption);
  validateUrl('image_url', imageUrl);
  validateCaption(caption);
  validatePublishDate(publishDate);

  const params: Record<string, string> = { image_url: imageUrl, caption, access_token: accessToken };
  if (publishDate) params.publish_date = String(publishDate);
  const data = await metaFetch(`${META_BASE}/${igUserId}/media`, params) as Record<string, unknown>;
  return data.id as string;
}

export async function igCreateVideoContainer(igUserId: string, accessToken: string, videoUrl: string, caption: string, publishDate?: number) {
  requireParam('ig_user_id', igUserId);
  requireParam('video_url', videoUrl);
  requireParam('caption', caption);
  validateUrl('video_url', videoUrl);
  validateCaption(caption);
  validatePublishDate(publishDate);

  const params: Record<string, string> = { media_type: 'REELS', video_url: videoUrl, caption, access_token: accessToken };
  if (publishDate) params.publish_date = String(publishDate);
  const data = await metaFetch(`${META_BASE}/${igUserId}/media`, params) as Record<string, unknown>;
  return data.id as string;
}

export async function igCreateCarouselContainer(igUserId: string, accessToken: string, children: string[], caption: string, publishDate?: number) {
  requireParam('ig_user_id', igUserId);
  if (!children || children.length === 0) {
    throw new MetaAPIError(
      { message: 'At least one child container ID is required for carousel', type: 'ValidationError', code: 400 },
      400
    );
  }
  if (children.length > 10) {
    throw new MetaAPIError(
      { message: 'Carousel supports maximum 10 items', type: 'ValidationError', code: 400 },
      400
    );
  }
  validateCaption(caption);
  validatePublishDate(publishDate);

  const params: Record<string, string> = {
    media_type: 'CAROUSEL',
    children: children.join(','),
    caption,
    access_token: accessToken,
  };
  if (publishDate) params.publish_date = String(publishDate);
  const data = await metaFetch(`${META_BASE}/${igUserId}/media`, params) as Record<string, unknown>;
  return data.id as string;
}

export async function igCreateStoryContainer(igUserId: string, accessToken: string, mediaUrl: string, mediaType: 'IMAGE' | 'VIDEO', caption?: string, publishDate?: number) {
  requireParam('ig_user_id', igUserId);
  requireParam('media_url', mediaUrl);
  validateUrl('media_url', mediaUrl);
  validatePublishDate(publishDate);

  const params: Record<string, string> = {
    media_type: mediaType,
    [mediaType === 'IMAGE' ? 'image_url' : 'video_url']: mediaUrl,
    access_token: accessToken,
  };
  if (caption) {
    validateCaption(caption);
    params.caption = caption;
  }
  if (publishDate) params.publish_date = String(publishDate);
  const data = await metaFetch(`${META_BASE}/${igUserId}/media`, params) as Record<string, unknown>;
  return data.id as string;
}

// ─── Instagram: Product Tagging ────────────────────

export async function igTagProducts(mediaId: string, accessToken: string, products: Array<{ product_id: string; x: number; y: number }>) {
  requireParam('media_id', mediaId);
  if (!products || products.length === 0) {
    throw new MetaAPIError(
      { message: 'At least one product is required for tagging', type: 'ValidationError', code: 400 },
      400
    );
  }
  const tagged = products.map((p) => ({ product_id: p.product_id, x: p.x, y: p.y }));
  return metaPost(`${META_BASE}/${mediaId}/product_tags`, { product_tags: tagged }, accessToken);
}

// ─── Instagram: Business Discovery ─────────────────

export async function igGetBusinessDiscovery(igUserId: string, accessToken: string, targetUsername: string) {
  requireParam('target_username', targetUsername);
  return metaFetch(`${META_BASE}/${igUserId}`, {
    fields: `business_discovery.fields(username,name,biography,followers_count,media_count,profile_picture_url){id,caption,media_type,media_url,permalink,thumbnail_url,timestamp,like_count,comments_count}`,
    access_token: accessToken,
    username: targetUsername,
  });
}

// ─── Instagram: Hashtags ───────────────────────────

export async function igSearchHashtags(igUserId: string, accessToken: string, query: string) {
  requireParam('query', query);
  return metaFetch(`${META_BASE}/ig_hashtag_search`, {
    user_id: igUserId,
    q: query,
    access_token: accessToken,
  });
}

export async function igGetHashtagMedia(hashtagId: string, igUserId: string, accessToken: string) {
  return metaFetch(`${META_BASE}/${hashtagId}/recent_media`, {
    user_id: igUserId,
    fields: 'id,caption,media_type,media_url,permalink,timestamp,like_count,comments_count',
    access_token: accessToken,
  });
}

// ─── Instagram: Direct Messages ────────────────────

export async function igSendDirectMessage(igUserId: string, accessToken: string, recipientId: string, text: string) {
  requireParam('recipient_id', recipientId);
  requireParam('text', text);
  if (text.length > 1000) {
    throw new MetaAPIError(
      { message: 'Direct message text exceeds 1000 characters', type: 'ValidationError', code: 400 },
      400
    );
  }
  return metaPost(`${META_BASE}/${igUserId}/messages`, {
    recipient: { id: recipientId },
    message: { text },
  }, accessToken);
}

// ─── Instagram: Container Management ───────────────

export async function igGetContainerStatus(containerId: string, accessToken: string) {
  const data = await metaFetch(`${META_BASE}/${containerId}`, {
    fields: 'status_code,status', access_token: accessToken,
  }) as Record<string, unknown>;
  return data;
}

export async function igPublishContainer(igUserId: string, accessToken: string, creationId: string) {
  requireParam('ig_user_id', igUserId);
  requireParam('creation_id', creationId);

  const container = await igGetContainerStatus(creationId, accessToken) as Record<string, unknown>;
  const statusCode = container.status_code as string;

  if (statusCode === 'ERROR') {
    throw new MetaAPIError(
      {
        message: `Container ${creationId} is in ERROR state. Check your media URL, format, and caption.`,
        type: 'ContainerError',
        code: 400,
        error_user_title: 'Container Creation Failed',
        error_user_msg: 'The media container could not be processed. Ensure the video/image URL is publicly accessible and in a supported format (MP4, MOV for video; JPG, PNG for image).',
      },
      400
    );
  }
  if (statusCode === 'EXPIRED') {
    throw new MetaAPIError(
      {
        message: `Container ${creationId} has expired. Create a new container and publish within the time limit.`,
        type: 'ContainerError',
        code: 400,
        error_user_title: 'Container Expired',
        error_user_msg: 'Media containers expire after a period. Create a new one and publish promptly.',
      },
      400
    );
  }
  if (statusCode !== 'FINISHED') {
    throw new MetaAPIError(
      {
        message: `Container ${creationId} status is "${statusCode}". Wait for FINISHED status before publishing.`,
        type: 'ContainerError',
        code: 400,
        error_user_title: 'Container Not Ready',
        error_user_msg: `Current status: ${statusCode}. Poll the status endpoint until status_code is "FINISHED".`,
      },
      400
    );
  }

  return metaPost(`${META_BASE}/${igUserId}/media_publish`, { creation_id: creationId }, accessToken);
}

export async function igDeleteMedia(mediaId: string, accessToken: string) {
  requireParam('media_id', mediaId);
  return metaDelete(`${META_BASE}/${mediaId}?access_token=${accessToken}`);
}

// ─── Instagram: Account & Media ────────────────────

export async function igGetAccount(igUserId: string, accessToken: string) {
  return metaFetch(`${META_BASE}/${igUserId}`, {
    fields: 'id,name,username,profile_picture_url,followers_count', access_token: accessToken,
  });
}

export async function igGetMedia(igUserId: string, accessToken: string, limit = 20) {
  return metaFetch(`${META_BASE}/${igUserId}/media`, {
    fields: 'id,caption,media_type,media_url,permalink,thumbnail_url,timestamp,like_count,comments_count,saved_count,shares_count',
    limit: String(limit), access_token: accessToken,
  });
}

export async function igGetInsights(igUserId: string, accessToken: string, metric = 'impressions,reach,profile_views', period = 'day') {
  return metaFetch(`${META_BASE}/${igUserId}/insights`, { metric, period, access_token: accessToken });
}

export async function igGetComments(mediaId: string, accessToken: string) {
  return metaFetch(`${META_BASE}/${mediaId}/comments`, {
    fields: 'id,text,username,timestamp', access_token: accessToken,
  });
}

export async function igReplyToComment(commentId: string, accessToken: string, message: string) {
  return metaPost(`${META_BASE}/${commentId}/replies`, { message }, accessToken);
}

export async function igGetMediaInsights(mediaId: string, accessToken: string, metric = 'engagement,impressions,reach') {
  return metaFetch(`${META_BASE}/${mediaId}/insights`, { metric, access_token: accessToken });
}

// ─── Instagram: Shopping & Product Tagging ──────────────

export async function igGetAvailableCatalogs(igUserId: string, accessToken: string) {
  return metaFetch(`${META_BASE}/${igUserId}/available_catalogs`, {
    access_token: accessToken,
  });
}

export async function igSearchCatalogProducts(igUserId: string, catalogId: string, accessToken: string, query?: string) {
  const params: Record<string, string> = {
    catalog_id: catalogId,
    access_token: accessToken,
  };
  if (query) params.q = query;
  return metaFetch(`${META_BASE}/${igUserId}/catalog_product_search`, params);
}

export async function igGetProductTags(mediaId: string, accessToken: string) {
  return metaFetch(`${META_BASE}/${mediaId}/product_tags`, {
    access_token: accessToken,
  });
}

export async function igCheckShoppingEligibility(igUserId: string, accessToken: string) {
  return metaFetch(`${META_BASE}/${igUserId}`, {
    fields: 'shopping_product_tag_eligibility',
    access_token: accessToken,
  });
}

// ─── WhatsApp ───────────────────────────────────────

export async function waGetPhoneNumber(phoneNumberId: string, accessToken: string) {
  return metaFetch(`${META_BASE}/${phoneNumberId}`, {
    fields: 'id,display_phone_number,verified_name,quality_rating,status',
    access_token: accessToken,
  });
}

export async function waSendMessage(phoneNumberId: string, accessToken: string, to: string, body: Record<string, unknown>) {
  const res = await fetch(`${META_BASE}/${phoneNumberId}/messages?access_token=${accessToken}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to, ...body }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw parseMetaError(text, res.status);
  }
  return res.json();
}

export async function waSendText(phoneNumberId: string, accessToken: string, to: string, message: string) {
  return waSendMessage(phoneNumberId, accessToken, to, {
    type: 'text', text: { preview_url: false, body: message },
  });
}

export async function waSendTemplate(phoneNumberId: string, accessToken: string, to: string, templateName: string, languageCode = 'en_US', variables: string[] = []) {
  const template: Record<string, unknown> = { name: templateName, language: { code: languageCode } };
  if (variables.length > 0) {
    template.components = [{
      type: 'body',
      parameters: variables.map(v => ({ type: 'text', text: v })),
    }];
  }
  return waSendMessage(phoneNumberId, accessToken, to, { type: 'template', template });
}

export async function waSendImage(phoneNumberId: string, accessToken: string, to: string, imageUrl: string, caption: string) {
  return waSendMessage(phoneNumberId, accessToken, to, {
    type: 'image', image: { link: imageUrl, caption },
  });
}

export async function waSendVideo(phoneNumberId: string, accessToken: string, to: string, videoUrl: string, caption: string) {
  return waSendMessage(phoneNumberId, accessToken, to, {
    type: 'video', video: { link: videoUrl, caption },
  });
}

export async function waGetTemplates(wabaId: string, accessToken: string) {
  return metaFetch(`${META_BASE}/${wabaId}/message_templates`, { access_token: accessToken });
}

export async function waGetPhoneNumbers(wabaId: string, accessToken: string) {
  return metaFetch(`${META_BASE}/${wabaId}/phone_numbers`, { access_token: accessToken });
}

export async function waCreateTemplate(wabaId: string, accessToken: string, template: {
  name: string;
  category: 'MARKETING' | 'UTILITY' | 'AUTHENTICATION';
  language: string;
  components: Array<{
    type: 'HEADER' | 'BODY' | 'FOOTER' | 'BUTTONS';
    format?: 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'VIDEO';
    text?: string;
    buttons?: Array<{
      type: 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER';
      text: string;
      url?: string;
      phone_number?: string;
    }>;
    example?: {
      header_text?: string[];
      body_text?: string[][];
    };
  }>;
}) {
  requireParam('name', template.name);
  requireParam('category', template.category);
  requireParam('language', template.language);

  return metaPost(`${META_BASE}/${wabaId}/message_templates`, {
    name: template.name,
    category: template.category,
    language: template.language,
    components: template.components,
  }, accessToken);
}

export async function waGetTemplateLibrary(accessToken: string, params?: {
  search?: string;
  topic?: string;
  language?: string;
}) {
  const queryParams: Record<string, string> = { access_token: accessToken };
  if (params?.search) queryParams.q = params.search;
  if (params?.topic) queryParams.topic = params.topic;
  if (params?.language) queryParams.language = params.language;

  return metaFetch(`${META_BASE}/message_template_library`, queryParams);
}

// ─── Commerce API: Catalog Management ──────────────

export async function commerceCreateCatalog(businessId: string, accessToken: string, name: string, vertical: string) {
  requireParam('name', name);
  requireParam('vertical', vertical);
  return metaPost(`${META_BASE}/${businessId}/product_catalogs`, { name, vertical }, accessToken);
}

export async function commerceGetCatalogs(businessId: string, accessToken: string) {
  return metaFetch(`${META_BASE}/${businessId}/product_catalogs`, {
    fields: 'id,name,vertical,product_count',
    access_token: accessToken,
  });
}

export async function commerceAddProducts(catalogId: string, accessToken: string, products: Array<{
  id: string;
  title: string;
  description?: string;
  availability: string;
  condition: string;
  price: string;
  link: string;
  image_link: string;
  brand?: string;
  product_category?: string;
  custom_label_0?: string;
}>) {
  if (!products || products.length === 0) {
    throw new MetaAPIError(
      { message: 'At least one product is required', type: 'ValidationError', code: 400 },
      400
    );
  }
  return metaPost(`${META_BASE}/${catalogId}/products_batch`, { items: products }, accessToken);
}

export async function commerceGetProducts(catalogId: string, accessToken: string, limit = 25) {
  return metaFetch(`${META_BASE}/${catalogId}/products`, {
    fields: 'id,title,description,availability,condition,price,link,image_link,brand,product_category,custom_label_0',
    limit: String(limit),
    access_token: accessToken,
  });
}

export async function commerceDeleteProduct(catalogId: string, accessToken: string, productId: string) {
  requireParam('product_id', productId);
  return metaDelete(`${META_BASE}/${productId}?access_token=${accessToken}`);
}

export async function commerceCreateProductSet(catalogId: string, accessToken: string, name: string, productIds: string[]) {
  requireParam('name', name);
  if (!productIds || productIds.length === 0) {
    throw new MetaAPIError(
      { message: 'At least one product ID is required', type: 'ValidationError', code: 400 },
      400
    );
  }
  return metaPost(`${META_BASE}/${catalogId}/product_sets`, {
    name,
    product_ids: productIds,
  }, accessToken);
}

export async function commerceGetProductSets(catalogId: string, accessToken: string) {
  return metaFetch(`${META_BASE}/${catalogId}/product_sets`, {
    fields: 'id,name,product_count',
    access_token: accessToken,
  });
}

// ─── Commerce API: Order Management ────────────────

export async function commerceGetOrders(commerceAccountId: string, accessToken: string, limit = 25) {
  return metaFetch(`${META_BASE}/${commerceAccountId}/orders`, {
    fields: 'id,order_status,created_time,updated_time,recipient_address,contact_email,shipping_cost,items',
    limit: String(limit),
    access_token: accessToken,
  });
}

export async function commerceGetOrderDetails(orderId: string, accessToken: string) {
  return metaFetch(`${META_BASE}/${orderId}`, {
    fields: 'id,order_status,created_time,updated_time,recipient_address,contact_email,shipping_cost,items,fulfillment_status',
    access_token: accessToken,
  });
}

export async function commerceAcknowledgeOrder(orderId: string, accessToken: string) {
  return metaPost(`${META_BASE}/${orderId}/order_acknowledged`, {}, accessToken);
}

export async function commerceShipOrder(orderId: string, accessToken: string, shipment: {
  carrier: string;
  tracking_number: string;
  shipping_notifications?: Array<{ recipient_id: string }>;
}) {
  requireParam('carrier', shipment.carrier);
  requireParam('tracking_number', shipment.tracking_number);
  return metaPost(`${META_BASE}/${orderId}/shipments`, shipment, accessToken);
}

// ─── Commerce API: Shop ────────────────────────────

export async function commerceGetShops(businessId: string, accessToken: string) {
  return metaFetch(`${META_BASE}/${businessId}/client_shops`, {
    fields: 'id,name,shop_status,commerce_merchant_settings_id',
    access_token: accessToken,
  });
}

export async function commerceGetShopInsights(shopsId: string, accessToken: string, metric = 'total_views,unique_views,product_detail_page_views,adds_to_cart,purchases', period = 'day', datePreset = 'last_28d') {
  return metaFetch(`${META_BASE}/${shopsId}/insights`, {
    metric, period, date_preset: datePreset, access_token: accessToken,
  });
}

// ─── Marketing API: Campaign Management ────────────

export async function marketingGetAdAccounts(businessId: string, accessToken: string) {
  return metaFetch(`${META_BASE}/${businessId}/adaccounts`, {
    fields: 'id,name,account_status,currency,spend_cap,amount_spent,balance',
    access_token: accessToken,
  });
}

export async function marketingCreateCampaign(adAccountId: string, accessToken: string, campaign: {
  name: string;
  objective: string;
  status: string;
  special_ad_categories?: string[];
  daily_budget?: string;
  lifetime_budget?: string;
}) {
  requireParam('name', campaign.name);
  requireParam('objective', campaign.objective);
  requireParam('status', campaign.status);
  const body: Record<string, unknown> = {
    name: campaign.name,
    objective: campaign.objective,
    status: campaign.status,
  };
  if (campaign.special_ad_categories) body.special_ad_categories = campaign.special_ad_categories;
  if (campaign.daily_budget) body.daily_budget = campaign.daily_budget;
  if (campaign.lifetime_budget) body.lifetime_budget = campaign.lifetime_budget;
  return metaPost(`${META_BASE}/${adAccountId}/campaigns`, body, accessToken);
}

export async function marketingGetCampaigns(adAccountId: string, accessToken: string, limit = 25) {
  return metaFetch(`${META_BASE}/${adAccountId}/campaigns`, {
    fields: 'id,name,objective,status,daily_budget,lifetime_budget,created_time,updated_time',
    limit: String(limit),
    access_token: accessToken,
  });
}

export async function marketingUpdateCampaign(campaignId: string, accessToken: string, updates: {
  name?: string;
  status?: string;
  daily_budget?: string;
  lifetime_budget?: string;
}) {
  const body: Record<string, unknown> = {};
  if (updates.name) body.name = updates.name;
  if (updates.status) body.status = updates.status;
  if (updates.daily_budget) body.daily_budget = updates.daily_budget;
  if (updates.lifetime_budget) body.lifetime_budget = updates.lifetime_budget;
  return metaPost(`${META_BASE}/${campaignId}`, body, accessToken);
}

// ─── Marketing API: Ad Set Management ──────────────

export async function marketingCreateAdSet(adAccountId: string, accessToken: string, adSet: {
  name: string;
  campaign_id: string;
  daily_budget: string;
  billing_event: string;
  optimization_goal: string;
  bid_amount?: number;
  targeting: Record<string, unknown>;
  status: string;
}) {
  requireParam('name', adSet.name);
  requireParam('campaign_id', adSet.campaign_id);
  requireParam('daily_budget', adSet.daily_budget);
  requireParam('billing_event', adSet.billing_event);
  requireParam('optimization_goal', adSet.optimization_goal);
  const body: Record<string, unknown> = {
    name: adSet.name,
    campaign_id: adSet.campaign_id,
    daily_budget: adSet.daily_budget,
    billing_event: adSet.billing_event,
    optimization_goal: adSet.optimization_goal,
    targeting: adSet.targeting,
    status: adSet.status,
  };
  if (adSet.bid_amount !== undefined) body.bid_amount = adSet.bid_amount;
  return metaPost(`${META_BASE}/${adAccountId}/adsets`, body, accessToken);
}

export async function marketingGetAdSets(adAccountId: string, accessToken: string, limit = 25) {
  return metaFetch(`${META_BASE}/${adAccountId}/adsets`, {
    fields: 'id,name,campaign_id,status,daily_budget,billing_event,optimization_goal,created_time',
    limit: String(limit),
    access_token: accessToken,
  });
}

// ─── Marketing API: Ad Creative Management ─────────

export async function marketingCreateCreative(adAccountId: string, accessToken: string, creative: {
  name: string;
  object_story_spec: Record<string, unknown>;
  url_tags?: string;
}) {
  requireParam('name', creative.name);
  const body: Record<string, unknown> = {
    name: creative.name,
    object_story_spec: creative.object_story_spec,
  };
  if (creative.url_tags) body.url_tags = creative.url_tags;
  return metaPost(`${META_BASE}/${adAccountId}/adcreatives`, body, accessToken);
}

export async function marketingGetCreatives(adAccountId: string, accessToken: string, limit = 25) {
  return metaFetch(`${META_BASE}/${adAccountId}/adcreatives`, {
    fields: 'id,name,title,body,object_story_spec,thumbnail_url,created_time',
    limit: String(limit),
    access_token: accessToken,
  });
}

// ─── Marketing API: Ad Management ──────────────────

export async function marketingCreateAd(adSetId: string, accessToken: string, ad: {
  name: string;
  adset_id: string;
  creative: Record<string, unknown>;
  status: string;
}) {
  requireParam('name', ad.name);
  return metaPost(`${META_BASE}/${adSetId}/ads`, {
    name: ad.name,
    adset_id: ad.adset_id,
    creative: ad.creative,
    status: ad.status,
  }, accessToken);
}

export async function marketingGetAds(adAccountId: string, accessToken: string, limit = 25) {
  return metaFetch(`${META_BASE}/${adAccountId}/ads`, {
    fields: 'id,name,adset_id,campaign_id,status,creative,effective_status,created_time',
    limit: String(limit),
    access_token: accessToken,
  });
}

// ─── Marketing API: Audience Management ────────────

export async function marketingCreateCustomAudience(adAccountId: string, accessToken: string, audience: {
  name: string;
  description?: string;
  customer_file_source?: string;
  subtype: string;
}) {
  requireParam('name', audience.name);
  requireParam('subtype', audience.subtype);
  const body: Record<string, unknown> = {
    name: audience.name,
    subtype: audience.subtype,
  };
  if (audience.description) body.description = audience.description;
  if (audience.customer_file_source) body.customer_file_source = audience.customer_file_source;
  return metaPost(`${META_BASE}/${adAccountId}/customaudiences`, body, accessToken);
}

export async function marketingGetCustomAudiences(adAccountId: string, accessToken: string, limit = 25) {
  return metaFetch(`${META_BASE}/${adAccountId}/customaudiences`, {
    fields: 'id,name,description,subtype,approximate_count,created_time',
    limit: String(limit),
    access_token: accessToken,
  });
}

export async function marketingCreateLookalikeAudience(adAccountId: string, accessToken: string, lookalike: {
  name: string;
  origin: Record<string, unknown>;
  target_spec: Record<string, unknown>;
}) {
  requireParam('name', lookalike.name);
  return metaPost(`${META_BASE}/${adAccountId}/customaudiences`, {
    name: lookalike.name,
    subtype: 'LOOKALIKE',
    origin: lookalike.origin,
    target_spec: lookalike.target_spec,
  }, accessToken);
}

// ─── Marketing API: Insights & Reporting ───────────

export async function marketingGetCampaignInsights(campaignId: string, accessToken: string, datePreset = 'last_30d') {
  return metaFetch(`${META_BASE}/${campaignId}/insights`, {
    fields: 'impressions,clicks,spend,reach,cpc,cpm,ctr,actions,action_values,cost_per_action_type',
    date_preset: datePreset,
    access_token: accessToken,
  });
}

export async function marketingGetAdSetInsights(adSetId: string, accessToken: string, datePreset = 'last_30d') {
  return metaFetch(`${META_BASE}/${adSetId}/insights`, {
    fields: 'impressions,clicks,spend,reach,cpc,cpm,ctr,actions,action_values,cost_per_action_type',
    date_preset: datePreset,
    access_token: accessToken,
  });
}

export async function marketingGetAdInsights(adId: string, accessToken: string, datePreset = 'last_30d') {
  return metaFetch(`${META_BASE}/${adId}/insights`, {
    fields: 'impressions,clicks,spend,reach,cpc,cpm,ctr,actions,action_values,cost_per_action_type',
    date_preset: datePreset,
    access_token: accessToken,
  });
}

export async function marketingGetAccountInsights(adAccountId: string, accessToken: string, datePreset = 'last_30d') {
  return metaFetch(`${META_BASE}/${adAccountId}/insights`, {
    fields: 'spend,impressions,clicks,reach,cpc,cpm,ctr,actions,action_values,cost_per_action_type',
    date_preset: datePreset,
    access_token: accessToken,
  });
}

// ─── Marketing API: Targeting Search ───────────────

export async function marketingSearchTargeting(accessToken: string, query: string, type = 'adinterest') {
  requireParam('query', query);
  return metaFetch(`${META_BASE}/search`, {
    q: query,
    type,
    access_token: accessToken,
  });
}

// ─── Conversions API ───────────────────────────────

export async function conversionsSendEvent(pixelId: string, accessToken: string, event: {
  event_name: string;
  event_time: number;
  action_source: string;
  event_id?: string;
  user_data: Record<string, unknown>;
  custom_data?: Record<string, unknown>;
}) {
  requireParam('event_name', event.event_name);
  return metaPost(`${META_BASE}/${pixelId}/events`, {
    data: [event],
  }, accessToken);
}

// ─── Threads ────────────────────────────────────────

const THREADS_BASE = 'https://graph.threads.net/v1.0';

export async function threadsGetProfile(accessToken: string) {
  return metaFetch(`${THREADS_BASE}/me`, {
    fields: 'id,username,name,threads_profile_picture_url,threads_biography',
    access_token: accessToken,
  });
}

export async function threadsGetMedia(accessToken: string, limit = 20) {
  return metaFetch(`${THREADS_BASE}/me/threads`, {
    fields: 'id,text,media_type,media_url,permalink,timestamp,like_count,replies_count',
    limit: String(limit), access_token: accessToken,
  });
}
