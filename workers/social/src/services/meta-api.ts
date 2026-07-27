const META_BASE = 'https://graph.facebook.com/v25.0';

async function metaFetch(url: string, params?: Record<string, string>): Promise<unknown> {
  const sep = url.includes('?') ? '&' : '?';
  const qs = params ? sep + new URLSearchParams(params).toString() : '';
  const res = await fetch(`${url}${qs}`);
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Meta API error (${res.status}): ${body}`);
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
    throw new Error(`Meta API error (${res.status}): ${text}`);
  }
  return res.json();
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

// ─── Instagram ──────────────────────────────────────

export async function igCreateImageContainer(igUserId: string, accessToken: string, imageUrl: string, caption: string, publishDate?: number) {
  const params: Record<string, string> = { image_url: imageUrl, caption, access_token: accessToken };
  if (publishDate) params.publish_date = String(publishDate);
  const data = await metaFetch(`${META_BASE}/${igUserId}/media`, params) as Record<string, unknown>;
  return data.id as string;
}

export async function igCreateVideoContainer(igUserId: string, accessToken: string, videoUrl: string, caption: string, publishDate?: number) {
  const params: Record<string, string> = { media_type: 'REELS', video_url: videoUrl, caption, access_token: accessToken };
  if (publishDate) params.publish_date = String(publishDate);
  const data = await metaFetch(`${META_BASE}/${igUserId}/media`, params) as Record<string, unknown>;
  return data.id as string;
}

export async function igGetContainerStatus(containerId: string, accessToken: string) {
  const data = await metaFetch(`${META_BASE}/${containerId}`, {
    fields: 'status_code', access_token: accessToken,
  }) as Record<string, unknown>;
  return data.status_code as string;
}

export async function igPublishContainer(igUserId: string, accessToken: string, creationId: string) {
  return metaPost(`${META_BASE}/${igUserId}/media_publish`, { creation_id: creationId }, accessToken);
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

export async function igGetAccount(igUserId: string, accessToken: string) {
  return metaFetch(`${META_BASE}/${igUserId}`, {
    fields: 'id,name,username,profile_picture_url,followers_count', access_token: accessToken,
  });
}

export async function igGetMedia(igUserId: string, accessToken: string, limit = 20) {
  return metaFetch(`${META_BASE}/${igUserId}/media`, {
    fields: 'id,caption,media_type,media_url,permalink,thumbnail_url,timestamp,like_count,comments_count',
    limit: String(limit), access_token: accessToken,
  });
}

export async function igGetInsights(igUserId: string, accessToken: string, metric = 'impressions,reach,profile_views', period = 'day') {
  return metaFetch(`${META_BASE}/${igUserId}/insights`, { metric, period, access_token: accessToken });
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
  if (!res.ok) throw new Error(`WhatsApp API error (${res.status}): ${await res.text()}`);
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
