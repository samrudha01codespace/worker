const YT_BASE = 'https://www.googleapis.com/youtube/v3';
const YT_ANALYTICS = 'https://youtubeanalytics.googleapis.com/v2';

async function ytFetch(url: string, accessToken: string, params?: Record<string, string>) {
  const sep = url.includes('?') ? '&' : '?';
  const qs = params ? new URLSearchParams(params).toString() : '';
  const res = await fetch(`${url}${sep}${qs}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`YouTube API error (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function ytGetMyChannel(accessToken: string) {
  return ytFetch(`${YT_BASE}/channels`, accessToken, {
    part: 'snippet,statistics,brandingSettings', mine: 'true',
  });
}

export async function ytGetChannelVideos(accessToken: string, channelId: string, maxResults = 20) {
  return ytFetch(`${YT_BASE}/search`, accessToken, {
    part: 'snippet', channelId, type: 'video', maxResults: String(maxResults), order: 'date',
  });
}

export async function ytGetVideoDetails(accessToken: string, videoIds: string) {
  return ytFetch(`${YT_BASE}/videos`, accessToken, {
    part: 'snippet,statistics,status,contentDetails', id: videoIds,
  });
}

export async function ytGetChannelAnalytics(accessToken: string, channelId: string, startDate: string, endDate: string) {
  return ytFetch(`${YT_ANALYTICS}/reports`, accessToken, {
    ids: `channel==${channelId}`, startDate, endDate,
    metrics: 'views,estimatedMinutesWatched,averageViewDuration,subscribersGained,subscribersLost',
    dimensions: 'day',
  });
}

export async function ytGetVideoComments(accessToken: string, videoId: string, maxResults = 50) {
  return ytFetch(`${YT_BASE}/commentThreads`, accessToken, {
    part: 'snippet', videoId, maxResults: String(maxResults), order: 'relevance',
  });
}
