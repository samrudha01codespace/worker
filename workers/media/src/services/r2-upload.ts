import type { MediaEnv } from '../index';

// Generate a presigned URL for direct R2 upload from the client
export async function generatePresignedUpload(
  env: MediaEnv,
  filename: string,
  contentType: string
): Promise<{ upload_url: string; key: string; public_url: string }> {
  const key = `uploads/${Date.now()}-${filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const publicUrl = env.PUBLIC_URL || '';

  // Use R2's presigned URL via S3-compatible API
  const accountId = env.R2_ACCOUNT_ID;
  const accessKey = env.R2_ACCESS_KEY_ID;
  const secretKey = env.R2_SECRET_ACCESS_KEY;
  const bucket = env.R2_BUCKET_NAME || 'smms-media';

  if (!accountId || !accessKey || !secretKey) {
    // Fallback: upload through the Worker
    return {
      upload_url: `/media/direct-upload?key=${encodeURIComponent(key)}&content_type=${encodeURIComponent(contentType)}`,
      key,
      public_url: `${publicUrl}/${key}`,
    };
  }

  // Generate S3 presigned PUT URL
  const region = 'auto';
  const endpoint = `https://${accountId}.r2.cloudflarestorage.com`;
  const date = new Date();
  const dateStr = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateShort = dateStr.slice(0, 8);

  const stringToSign = [
    'PUT',
    '',
    contentType,
    `${dateStr}`,
    `/${bucket}/${key}`,
  ].join('\n');

  const encoder = new TextEncoder();
  const keyData = await crypto.subtle.importKey(
    'raw', encoder.encode(secretKey),
    { name: 'HMAC', hash: 'SHA-256' },
    false, ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', keyData, encoder.encode(stringToSign));
  const signatureHex = Array.from(new Uint8Array(signature)).map(b => b.toString(16).padStart(2, '0')).join('');

  const authHeader = `AWS4-HMAC-SHA256 Credential=${accessKey}/${dateShort}/${region}/s3/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=${signatureHex}`;

  const uploadUrl = `${endpoint}/${bucket}/${key}`;

  return {
    upload_url: uploadUrl,
    key,
    public_url: `${publicUrl}/${key}`,
  };
}

// List files in R2 bucket
export async function listFiles(env: MediaEnv, prefix: string, limit: number) {
  const listed = await env.MEDIA_BUCKET.list({ prefix, limit });
  return listed.objects.map(obj => ({
    key: obj.key,
    size: obj.size,
    etag: obj.etag,
    uploaded: obj.uploaded,
    httpEtag: obj.httpEtag,
  }));
}

// Get public URL for a file
export function getFileUrl(env: MediaEnv, key: string): string {
  const publicUrl = env.PUBLIC_URL || '';
  return `${publicUrl}/${key}`;
}

// Delete a file from R2
export async function deleteFile(env: MediaEnv, key: string): Promise<void> {
  await env.MEDIA_BUCKET.delete(key);
}
