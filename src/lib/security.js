// Client-address bucketing and Cloudflare Access token verification.

/**
 * Collapse an address to the unit one subscriber controls. An IPv6 customer
 * normally holds a whole /64, so hashing the full address would let one
 * connection rotate past every per-connection limit. IPv4 is unchanged.
 */
export function addressBucket(ip) {
  const raw = String(ip || '').trim().toLowerCase().split('%')[0];
  if (!raw.includes(':')) return raw;
  const mapped = raw.match(/^(?:0*:)*:?(?:0*:)*ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return mapped[1];
  const [head, tail] = raw.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined
    ? left
    : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

const CERTS_TTL_MS = 60 * 60 * 1000;
const certsCache = new Map();

function decodeBase64Url(value) {
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function decodeJson(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}

async function accessKey(teamDomain, kid) {
  const cached = certsCache.get(teamDomain);
  if (cached && Date.now() - cached.at < CERTS_TTL_MS && cached.keys.some((k) => k.kid === kid)) {
    return cached.keys.find((k) => k.kid === kid);
  }
  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) return null;
  const { keys = [] } = await res.json();
  certsCache.set(teamDomain, { keys, at: Date.now() });
  return keys.find((k) => k.kid === kid) || null;
}

/**
 * Verify the signed Cloudflare Access assertion and return the user's email,
 * or null. The plain Cf-Access-Authenticated-User-Email header is never
 * trusted: any client can send it to a hostname that Access does not cover.
 */
export async function verifyAccessIdentity(request, env, now = Date.now()) {
  const teamDomain = String(env?.ACCESS_TEAM_DOMAIN || '').trim().replace(/^https:\/\//, '').replace(/\/+$/, '');
  const audience = String(env?.ACCESS_AUD || '').trim();
  const token = request.headers.get('Cf-Access-Jwt-Assertion') || '';
  const parts = token.split('.');
  if (!teamDomain || !audience || parts.length !== 3) return null;
  try {
    const header = decodeJson(parts[0]);
    if (header.alg !== 'RS256' || !header.kid) return null;
    const jwk = await accessKey(teamDomain, header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: jwk.kty, n: jwk.n, e: jwk.e },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      decodeBase64Url(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    if (!valid) return null;
    const claims = decodeJson(parts[1]);
    const seconds = Math.floor(now / 1000);
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (claims.iss !== `https://${teamDomain}` || !audiences.includes(audience)) return null;
    if (!(Number(claims.exp) > seconds) || (claims.nbf && Number(claims.nbf) > seconds + 60)) return null;
    return claims.email || null;
  } catch {
    return null;
  }
}
