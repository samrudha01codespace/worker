const TWITTER_BASE = 'https://api.twitter.com/2';

async function twitterFetch(url: string, accessToken: string, params?: Record<string, string>) {
  const sep = url.includes('?') ? '&' : '?';
  const qs = params ? new URLSearchParams(params).toString() : '';
  const res = await fetch(`${url}${sep}${qs}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`Twitter API error (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function twitterGetProfile(accessToken: string) {
  return twitterFetch(`${TWITTER_BASE}/users/me`, accessToken, {
    'user.fields': 'id,name,username,description,profile_image_url,public_metrics,verified',
  });
}

export async function twitterGetTweets(accessToken: string, userId: string, maxResults = 20) {
  return twitterFetch(`${TWITTER_BASE}/users/${userId}/tweets`, accessToken, {
    max_results: String(maxResults),
    'tweet.fields': 'id,text,created_at,public_metrics,attachments,entities',
  });
}

export async function twitterPostTweet(accessToken: string, text: string, replyToTweetId?: string) {
  const body: Record<string, unknown> = { text };
  if (replyToTweetId) body.reply = { in_reply_to_tweet_id: replyToTweetId };

  const res = await fetch(`${TWITTER_BASE}/tweets`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Twitter API error (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function twitterSearchTweets(accessToken: string, query: string, maxResults = 20) {
  return twitterFetch(`${TWITTER_BASE}/tweets/search/recent`, accessToken, {
    query, max_results: String(maxResults),
    'tweet.fields': 'id,text,created_at,public_metrics,author_id',
  });
}
