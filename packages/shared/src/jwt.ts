// JWT utilities using Web Crypto API (no external dependencies)

export interface JWTClaims {
  sub: string;      // user id
  email: string;
  iat: number;
  exp: number;
}

const ALGORITHM: JwtKeyAlgorithm = { name: 'HMAC', hash: 'SHA-256' };

async function getKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    ALGORITHM,
    false,
    ['sign', 'verify']
  );
}

export async function signJWT(
  payload: Omit<JWTClaims, 'iat' | 'exp'>,
  secret: string,
  expiresInSec = 3600 * 24 // 24h
): Promise<string> {
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const claims: JWTClaims = { ...payload, iat: now, exp: now + expiresInSec };

  const headerB64 = btoa(JSON.stringify(header));
  const claimsB64 = btoa(JSON.stringify(claims));
  const data = `${headerB64}.${claimsB64}`;

  const key = await getKey(secret);
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));

  const sigB64 = btoa(String.fromCharCode(...new Uint8Array(signature)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  return `${data}.${sigB64}`;
}

export async function verifyJWT(
  token: string,
  secret: string
): Promise<JWTClaims> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Invalid token format');

  const [headerB64, claimsB64, sigB64] = parts;

  // Verify signature
  const key = await getKey(secret);
  const data = `${headerB64}.${claimsB64}`;
  const sigBytes = Uint8Array.from(
    atob(sigB64.replace(/-/g, '+').replace(/_/g, '/')),
    c => c.charCodeAt(0)
  );

  const valid = await crypto.subtle.verify('HMAC', key, sigBytes, new TextEncoder().encode(data));
  if (!valid) throw new Error('Invalid signature');

  // Decode claims
  const claims: JWTClaims = JSON.parse(atob(claimsB64));

  // Check expiry
  if (claims.exp < Math.floor(Date.now() / 1000)) {
    throw new Error('Token expired');
  }

  return claims;
}

export async function hashPassword(password: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(password);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return btoa(String.fromCharCode(...new Uint8Array(hash)));
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const computed = await hashPassword(password);
  return computed === hash;
}
