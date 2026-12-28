import {
  DUBLIN_ROUTES,
  DUBLIN_STOPS,
  FEED_VERSION,
  findNearbyStops,
  searchStops
} from './lib/dublin-data.js';
import {
  BEHAVIOURS,
  buildDedupeKey,
  getDublinHourAndDay,
  needsManualModeration,
  parseAgentLine,
  reportsToCsv,
  sha256Hex,
  validateReportPayload
} from './lib/validation.js';
import { addressBucket, verifyAccessIdentity } from './lib/security.js';

const PUBLIC_CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept, Content-Type'
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Permissions-Policy': 'camera=(), microphone=(), payment=(), geolocation=(self)'
};

const HTML_CSP =
  "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

const DASHBOARD_HTML_CSP =
  "default-src 'self'; script-src 'self' https://challenges.cloudflare.com https://maps.googleapis.com https://maps.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https:; connect-src 'self' https://challenges.cloudflare.com https://maps.googleapis.com https://maps.gstatic.com https://www.google.com/maps/vt; worker-src 'self' blob:; frame-src https://challenges.cloudflare.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

const CLIENT_REPORT_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS,
      ...extraHeaders
    }
  });
}

function getClientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    '127.0.0.1'
  );
}

// Every stored address hash goes through here so per-connection limits share one key.
function hashAddress(request, env) {
  return sha256Hex(`${env.IP_HASH_SALT || 'spot-ghost-buses-dev-salt'}:${addressBucket(getClientIp(request))}`);
}

// Comma-separated so the apex and www hostnames can both pass the bot check.
function turnstileHostnameAllowed(env, hostname) {
  const allowed = String(env.TURNSTILE_HOSTNAME || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  return !allowed.length || allowed.includes(String(hostname || '').toLowerCase());
}

function reportRateLimit(env) {
  return Math.max(1, Number(env.RATE_LIMIT_PER_HOUR || 20));
}

async function verifyTurnstile(token, ip, env) {
  if (!env?.TURNSTILE_SECRET_KEY) {
    return { ok: true, skipped: true };
  }
  if (!token) {
    return { ok: false, error: 'Please complete the bot check and try again.' };
  }
  const form = new URLSearchParams({
    secret: env.TURNSTILE_SECRET_KEY,
    response: token,
    remoteip: ip
  });
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form
    });
    if (!res.ok) {
      return { ok: false, status: 503, error: 'Bot check service temporarily unavailable. Please try again.' };
    }
    const data = await res.json();
    if (!data?.success || !turnstileHostnameAllowed(env, data.hostname) ||
        (env.TURNSTILE_ACTION && data.action !== env.TURNSTILE_ACTION)) {
      return { ok: false, error: 'Bot check failed. Please retry.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, status: 503, error: 'Bot check service temporarily unavailable. Please try again.' };
  }
}

function timingSafeEqualStr(a, b) {
  const strA = String(a || '');
  const strB = String(b || '');
  const len = Math.max(strA.length, strB.length);
  let diff = strA.length ^ strB.length;
  for (let i = 0; i < len; i++) {
    diff |= (strA.charCodeAt(i) || 0) ^ (strB.charCodeAt(i) || 0);
  }
  return diff === 0;
}

const ADMIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;

function hasAdminToken(request, env) {
  const auth = request.headers.get('Authorization') || '';
  return Boolean(env?.ADMIN_TOKEN) && auth.startsWith('Bearer ') &&
    timingSafeEqualStr(auth.slice('Bearer '.length), env.ADMIN_TOKEN);
}

/**
 * Returns { actor } when authorized, or { response } to send back.
 * Failures are counted per connection; the count is skipped (not enforced)
 * until migration 0009 has been applied.
 */
async function authorizeAdmin(request, env) {
  const unauthorized = { response: json({ ok: false, error: 'Unauthorized' }, 401) };
  const requireAccess = env?.REQUIRE_ACCESS_IDENTITY === 'true';
  // In Access mode a valid signed assertion is enough on its own (PIN-only
  // sign-in), so a missing ADMIN_TOKEN must not lock the admin out. Outside
  // Access mode the bearer token is the only credential and stays required.
  if (!requireAccess && !env?.ADMIN_TOKEN) return unauthorized;

  const email = requireAccess ? await verifyAccessIdentity(request, env) : null;
  const authorization = request.headers.get('Authorization');
  if (requireAccess && email && (!authorization || hasAdminToken(request, env))) {
    // PIN-only: a valid signed Access assertion authorizes on its own, before
    // the failure counter, so past token guesses cannot lock it out. A
    // correct bearer credential may accompany it (break-glass); a wrong one
    // falls through and is counted below, and a credential on its own — with
    // no valid assertion — is never enough in this mode.
    // Cookie-authenticated state changes need a custom header, which a
    // cross-site form/fetch cannot set without a CORS preflight: CSRF guard.
    if (!['GET', 'HEAD'].includes(request.method) && !hasAdminToken(request, env) &&
        request.headers.get('X-Admin-Request') !== '1') {
      return { response: json({ ok: false, error: 'Missing X-Admin-Request header.' }, 403) };
    }
    return { actor: email };
  }

  const maxFailures = Math.max(1, Number(env.ADMIN_MAX_FAILURES || 10));
  const now = Date.now();
  let ipHash = null;
  if (env.DB) {
    ipHash = await hashAddress(request, env);
    try {
      const row = await env.DB.prepare(
        'SELECT COUNT(*) AS cnt FROM admin_auth_failures WHERE ip_hash = ? AND created_at >= ?'
      ).bind(ipHash, new Date(now - ADMIN_FAILURE_WINDOW_MS).toISOString()).first();
      if (Number(row?.cnt || 0) >= maxFailures) {
        return { response: json({ ok: false, error: 'Too many failed sign-ins. Try again later.' }, 429, { 'Retry-After': '900' }) };
      }
    } catch {
      ipHash = null;
    }
  }

  if (!requireAccess && hasAdminToken(request, env)) {
    return { actor: 'admin-token' };
  }
  // Only count real guesses; a request with no credentials is not an attempt.
  if (ipHash && authorization) {
    await env.DB.prepare('INSERT INTO admin_auth_failures (ip_hash, created_at) VALUES (?, ?)')
      .bind(ipHash, new Date(now).toISOString()).run();
  }
  return unauthorized;
}

function isAgentKeyAuthorized(request, env) {
  if (!env?.AGENT_API_KEY) return false;
  const auth = request.headers.get('Authorization') || '';
  const prefix = 'Bearer ';
  if (!auth.startsWith(prefix)) return false;
  return timingSafeEqualStr(auth.slice(prefix.length), env.AGENT_API_KEY);
}

const CATALOGUE_TTL_MS = 5 * 60 * 1000;
const catalogueCache = new WeakMap();

function getDbCache(db) {
  if (!db || typeof db !== 'object') return null;
  let entry = catalogueCache.get(db);
  if (!entry) {
    entry = { routes: null, routesAt: 0, stops: null, stopsAt: 0 };
    catalogueCache.set(db, entry);
  }
  return entry;
}

const FEED_STALE_DAYS = 45;

function feedAge(version, now = Date.now()) {
  const date = String(version || '').match(/\d{4}-\d{2}-\d{2}$/)?.[0];
  const time = date ? Date.parse(`${date}T00:00:00Z`) : NaN;
  if (!Number.isFinite(time)) return { feed_age_days: null, feed_stale: true };
  const days = Math.max(0, Math.floor((now - time) / 86400000));
  return { feed_age_days: days, feed_stale: days > FEED_STALE_DAYS };
}

function inferDirectionsFromName(longName) {
  const parts = String(longName || '')
    .split(/\s*(?:—|–|\s-\s)\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length >= 2 && parts[0].toLowerCase() !== parts[parts.length - 1].toLowerCase()) {
    return [`Towards ${parts[parts.length - 1]}`, `Towards ${parts[0]}`];
  }
  return [];
}

function mapStopRow(s) {
  return {
    ...s,
    routes: s.routes_hint ? s.routes_hint.split(',').filter(Boolean) : []
  };
}

async function getRouteCatalogue(env) {
  const cache = getDbCache(env?.DB);
  if (cache?.routes && Date.now() - cache.routesAt < CATALOGUE_TTL_MS) {
    return cache.routes;
  }
  if (env?.DB) {
    try {
      const { results } = await env.DB.prepare(
        'SELECT route_short_name, route_long_name, feed_version FROM routes ORDER BY route_short_name'
      ).all();
      if (results.length) {
        const feedVersions = results.map((row) => row.feed_version).filter(Boolean).sort();
        const payload = {
          feed_version: feedVersions[feedVersions.length - 1] || FEED_VERSION,
          routes: results.map((row) => {
            const seed = DUBLIN_ROUTES.find((item) => item.route === row.route_short_name);
            const name = row.route_long_name || seed?.name || '';
            const directions = seed?.directions?.length ? seed.directions : inferDirectionsFromName(name);
            return { route: row.route_short_name, name, directions };
          })
        };
        if (cache) {
          cache.routes = payload;
          cache.routesAt = Date.now();
        }
        return payload;
      }
    } catch {
      // Fall back to the built-in catalogue until GTFS is imported.
    }
  }
  return { feed_version: FEED_VERSION, routes: DUBLIN_ROUTES };
}

async function getStopCatalogue(env) {
  const cache = getDbCache(env?.DB);
  if (cache?.stops && Date.now() - cache.stopsAt < CATALOGUE_TTL_MS) {
    return cache.stops;
  }
  if (env?.DB) {
    try {
      const { results } = await env.DB.prepare(
        `SELECT stop_id, stop_code, stop_name, lat, lon, routes_hint, feed_version
         FROM stops
         ORDER BY CAST(stop_code AS INTEGER) ASC, stop_name ASC`
      ).all();
      if (results && results.length > 0) {
        const feedVersions = results.map((row) => row.feed_version).filter(Boolean).sort();
        const payload = {
          feed_version: feedVersions[feedVersions.length - 1] || FEED_VERSION,
          stops: results.map((s) => {
            const code = String(s.stop_code || s.stop_id || '');
            return {
              stop_id: code,
              stop_code: code,
              stop_name: s.stop_name,
              lat: s.lat,
              lon: s.lon,
              routes: s.routes_hint ? s.routes_hint.split(',').filter(Boolean) : []
            };
          })
        };
        if (cache) {
          cache.stops = payload;
          cache.stopsAt = Date.now();
        }
        return payload;
      }
    } catch {
      // Fall back to the built-in seed catalogue until GTFS is imported.
    }
  }
  return {
    feed_version: FEED_VERSION,
    stops: DUBLIN_STOPS.map((s) => ({
      stop_id: String(s.stop_code || s.stop_id),
      stop_code: String(s.stop_code || s.stop_id),
      stop_name: s.stop_name,
      lat: s.lat,
      lon: s.lon,
      routes: Array.isArray(s.routes) ? s.routes : []
    }))
  };
}

async function searchStopsInDb(env, query, limit = 15, route = '') {
  const q = String(query || '').trim();
  const normRoute = String(route || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const safeLimit = Math.min(50, Math.max(1, Number(limit) || 15));
  if (env?.DB) {
    try {
      if (!q && !normRoute) {
        const { results } = await env.DB.prepare(
          'SELECT stop_id, stop_code, stop_name, lat, lon, routes_hint FROM stops ORDER BY stop_name ASC LIMIT ?'
        )
          .bind(safeLimit)
          .all();
        if (results && results.length > 0) return results.map(mapStopRow);
      } else if (!q && normRoute) {
        const routeNeedle = `,${normRoute},`;
        const { results } = await env.DB.prepare(
          `SELECT stop_id, stop_code, stop_name, lat, lon, routes_hint
           FROM stops
           WHERE instr(',' || upper(coalesce(routes_hint, '')) || ',', ?) > 0
           ORDER BY CAST(stop_code AS INTEGER) ASC, stop_name ASC
           LIMIT ?`
        )
          .bind(routeNeedle, safeLimit)
          .all();
        if (results && results.length > 0) return results.map(mapStopRow);
      } else if (q && normRoute) {
        const term = q.toLowerCase();
        const routeNeedle = `,${normRoute},`;
        const { results } = await env.DB.prepare(
          `SELECT stop_id, stop_code, stop_name, lat, lon, routes_hint
           FROM stops
           WHERE instr(',' || upper(coalesce(routes_hint, '')) || ',', ?) > 0
             AND (instr(lower(stop_code), ?) OR instr(lower(stop_id), ?) OR instr(lower(stop_name), ?))
           ORDER BY CASE WHEN lower(stop_code) = ? OR lower(stop_id) = ? THEN 0 ELSE 1 END, stop_name ASC
           LIMIT ?`
        )
          .bind(routeNeedle, term, term, term, term, term, safeLimit)
          .all();
        if (results && results.length > 0) return results.map(mapStopRow);
      } else {
        const term = q.toLowerCase();
        const { results } = await env.DB.prepare(
          `SELECT stop_id, stop_code, stop_name, lat, lon, routes_hint
           FROM stops
           WHERE instr(lower(stop_code), ?) OR instr(lower(stop_id), ?) OR instr(lower(stop_name), ?) OR instr(lower(routes_hint), ?)
           ORDER BY CASE WHEN lower(stop_code) = ? OR lower(stop_id) = ? THEN 0 ELSE 1 END, stop_name ASC
           LIMIT ?`
        )
          .bind(term, term, term, term, term, term, safeLimit)
          .all();
        if (results && results.length > 0) return results.map(mapStopRow);
      }
    } catch {
      // Fall back to built-in seed catalog if table not populated
    }
  }
  const pool = normRoute
    ? DUBLIN_STOPS.filter((s) => Array.isArray(s.routes) && s.routes.includes(normRoute))
    : DUBLIN_STOPS;
  return searchStops(q, pool.length ? pool : DUBLIN_STOPS, safeLimit);
}

async function findNearbyStopsInDb(env, lat, lon, limit = 5, maxMeters = 5000) {
  if (env?.DB) {
    try {
      const dLat = maxMeters / 111000;
      const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
      const dLon = maxMeters / (111000 * cosLat);
      const { results } = await env.DB.prepare(
        `SELECT stop_id, stop_code, stop_name, lat, lon, routes_hint
         FROM stops
         WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?
         ORDER BY ((lat - ?) * (lat - ?) + (lon - ?) * (lon - ?) * ?) ASC
         LIMIT 250`
      )
        .bind(lat - dLat, lat + dLat, lon - dLon, lon + dLon, lat, lat, lon, lon, cosLat * cosLat)
        .all();
      if (results && results.length > 0) {
        return findNearbyStops(lat, lon, results.map(mapStopRow), limit, maxMeters);
      }
    } catch {
      // Fall back to built-in seed catalog if table not populated
    }
  }
  return findNearbyStops(lat, lon, DUBLIN_STOPS, limit, maxMeters);
}

async function resolveCanonicalRouteAndStop(env, route, stopId, stopName) {
  const routeCode = String(route || '').trim().toUpperCase();
  const stopCode = String(stopId || '').trim();
  const name = String(stopName || '').trim();

  if (env?.DB && (routeCode || stopCode || name)) {
    try {
      const row = await env.DB.prepare(
        `SELECT
           EXISTS(SELECT 1 FROM routes LIMIT 1) AS has_routes,
           CASE WHEN ? != '' THEN (
             SELECT route_short_name FROM routes
             WHERE route_short_name = ? OR upper(route_short_name) = ?
             LIMIT 1
           ) END AS matched_route,
           EXISTS(SELECT 1 FROM stops LIMIT 1) AS has_stops,
           CASE WHEN ? != '' THEN (
             SELECT json_object('stop_id', coalesce(nullif(stop_code, ''), stop_id), 'stop_name', stop_name)
             FROM stops WHERE stop_code = ? OR stop_id = ? LIMIT 1
           ) END AS stop_by_code,
           CASE WHEN ? != '' THEN (
             SELECT json_object('stop_id', coalesce(nullif(stop_code, ''), stop_id), 'stop_name', stop_name)
             FROM stops WHERE lower(stop_name) = lower(?) LIMIT 1
           ) END AS stop_by_name`
      )
        .bind(
          routeCode, routeCode, routeCode,
          stopCode, stopCode, stopCode,
          name, name
        )
        .first();

      if (row) {
        let routeRes = { enforced: false, route: null };
        if (routeCode) {
          if (row.has_routes) {
            routeRes = {
              enforced: true,
              route: row.matched_route ? String(row.matched_route).toUpperCase() : null
            };
          } else {
            const seedRoute = DUBLIN_ROUTES.find((r) => r.route.toUpperCase() === routeCode);
            routeRes = { enforced: false, route: seedRoute ? seedRoute.route.toUpperCase() : null };
          }
        }

        let stopRes = { enforced: false, stop: null };
        if (stopCode || name) {
          if (row.has_stops) {
            const rawStop = row.stop_by_code || row.stop_by_name;
            const parsedStop = rawStop ? JSON.parse(rawStop) : null;
            stopRes = {
              enforced: true,
              stop: parsedStop
                ? { stop_id: String(parsedStop.stop_id), stop_name: parsedStop.stop_name }
                : null
            };
          } else {
            const seedStop = DUBLIN_STOPS.find(
              (s) =>
                (stopCode && (s.stop_code === stopCode || s.stop_id === stopCode)) ||
                (name && s.stop_name.toLowerCase() === name.toLowerCase())
            );
            stopRes = {
              enforced: false,
              stop: seedStop
                ? { stop_id: String(seedStop.stop_code || seedStop.stop_id), stop_name: seedStop.stop_name }
                : null
            };
          }
        }

        return { routeRes, stopRes };
      }
    } catch {
      // Fall back to seed catalogues below if tables are unavailable.
    }
  }

  const seedRoute = routeCode ? DUBLIN_ROUTES.find((r) => r.route.toUpperCase() === routeCode) : null;
  const seedStop = (stopCode || name)
    ? DUBLIN_STOPS.find(
        (s) =>
          (stopCode && (s.stop_code === stopCode || s.stop_id === stopCode)) ||
          (name && s.stop_name.toLowerCase() === name.toLowerCase())
      )
    : null;

  return {
    routeRes: { enforced: false, route: seedRoute ? seedRoute.route.toUpperCase() : null },
    stopRes: {
      enforced: false,
      stop: seedStop ? { stop_id: String(seedStop.stop_code || seedStop.stop_id), stop_name: seedStop.stop_name } : null
    }
  };
}

// The app offers a fixed list of directions per route. Anything else is free text.
async function isKnownDirection(env, { route, direction }) {
  if (!direction) return true;
  if (/^(?:north|south|east|west|in|out)bound$/i.test(direction)) return true;
  const { routes } = await getRouteCatalogue(env);
  return Boolean(routes.find((r) => r.route === route)?.directions?.includes(direction));
}

async function existingReport(env, id, deviceHash) {
  const stored = await env.DB.prepare(
    `SELECT id, created_at, occurred_at, report_mode, route, stop_id, stop_name,
       direction, behaviour, note, source, status, device_token_hash FROM reports WHERE id = ?`
  ).bind(id).first();
  if (!stored || stored.device_token_hash !== deviceHash) return null;
  const { device_token_hash, lat_coarse, lon_coarse, ip_hash, dedupe_key, ...report } = stored;
  return json({
    ok: true, id, status: report.status, duplicate: report.status === 'duplicate',
    idempotent: true, created_at: report.created_at, report
  });
}

async function handleCreateReport(request, env, rawPayload) {
  if (!env?.DB) return json({ ok: false, error: 'Database binding DB is not configured.' }, 500);
  if (env.REQUIRE_IP_HASH_SALT === 'true' && !env.IP_HASH_SALT) {
    return json({ ok: false, error: 'Submissions are temporarily unavailable.' }, 503);
  }
  if (env.REQUIRE_TURNSTILE_CONFIG === 'true' &&
      Boolean(env.TURNSTILE_SECRET_KEY) !== Boolean(env.TURNSTILE_SITE_KEY)) {
    return json({ ok: false, error: 'Bot check is temporarily unavailable.' }, 503);
  }
  const salt = env.IP_HASH_SALT || 'spot-ghost-buses-dev-salt';
  const ip = getClientIp(request);
  const ip_hash = await hashAddress(request, env);
  const deviceToken = String(rawPayload?.device_token || request.headers.get('X-Device-Token') || '').trim();
  const device_token_hash = deviceToken
    ? await sha256Hex(`${env.DEVICE_HASH_SALT || salt}:device:${deviceToken}`)
    : ip_hash;
  const rawClientId = typeof rawPayload.client_id === 'string' ? rawPayload.client_id.trim() : '';
  const clientId = deviceToken && CLIENT_REPORT_ID.test(rawClientId)
    ? rawClientId.toLowerCase()
    : null;
  if (clientId) {
    const existing = await existingReport(env, clientId, device_token_hash);
    if (existing) return existing;
  }

  if (String(env?.SUBMISSIONS_PAUSED || 'false').toLowerCase() === 'true') {
    return json(
      { ok: false, error: 'Submissions are temporarily paused while maintenance is underway.' },
      503
    );
  }

  const now = new Date();
  const { lat, lon, lat_coarse, lon_coarse, ...payload } = rawPayload;
  const validation = validateReportPayload(payload, now);
  if (!validation.ok) {
    return json({ ok: false, error: validation.errors[0], errors: validation.errors }, 400);
  }

  const report = validation.value;

  // Validate & canonicalize route and stop in a single D1 round-trip
  if (report.route || report.stop_id || report.stop_name) {
    const { routeRes, stopRes } = await resolveCanonicalRouteAndStop(
      env,
      report.route,
      report.stop_id,
      report.stop_name
    );
    if (report.route) {
      if (routeRes.route) {
        report.route = routeRes.route;
      } else if (routeRes.enforced) {
        return json(
          {
            ok: false,
            error: 'Choose a valid Dublin bus route from the canonical route list (for example 14, 39A, C1, or S6).'
          },
          400
        );
      }
    }
    if (report.stop_id || report.stop_name) {
      if (stopRes.stop) {
        report.stop_id = stopRes.stop.stop_id;
        report.stop_name = stopRes.stop.stop_name;
      } else if (stopRes.enforced) {
        return json(
          {
            ok: false,
            error: 'Choose a valid Dublin bus stop from the canonical stop list (for example 2825).'
          },
          400
        );
      }
    }
  }

  let forceAgentPending = false;
  if (report.source === 'agent' && env?.TURNSTILE_SECRET_KEY && !rawPayload?.turnstile_token) {
    if (!isAgentKeyAuthorized(request, env)) {
      // Allow external AI agents to submit per /llms.txt without a browser Turnstile token,
      // but hold unverified agent posts for manual moderation under a stricter rate limit.
      forceAgentPending = true;
    }
  } else {
    const turnstile = await verifyTurnstile(rawPayload?.turnstile_token, ip, env);
    if (!turnstile.ok) {
      return json({ ok: false, code: 'turnstile', error: turnstile.error }, turnstile.status || 403);
    }
  }

  // Rate limiting, per-device burst cap, and rolling dedupe window in a single D1 round-trip
  const baseMaxPerHour = reportRateLimit(env);
  const agentMaxPerHour = Math.max(1, Number(env?.AGENT_RATE_LIMIT_PER_HOUR || 5));
  const maxPerHour = forceAgentPending ? Math.min(baseMaxPerHour, agentMaxPerHour) : baseMaxPerHour;
  const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000).toISOString();

  const burstLimit = Math.max(1, Number(env?.DEVICE_BURST_LIMIT || 8));
  const burstWindowMins = Math.max(1, Number(env?.DEVICE_BURST_WINDOW_MINUTES || 10));
  const checkBurst = Boolean(deviceToken && burstLimit < maxPerHour);
  const burstSince = new Date(now.getTime() - burstWindowMins * 60 * 1000).toISOString();

  const dedupe_key = buildDedupeKey({
    route: report.route,
    stop_name: report.stop_name,
    direction: report.direction,
    behaviour: report.behaviour,
    device_token_hash,
    ip_hash
  });
  const dedupeMins = Math.max(1, Number(env?.DEDUPE_WINDOW_MINUTES || 15));
  const occurredMs = new Date(report.occurred_at).getTime();
  const dedupeFrom = new Date(occurredMs - dedupeMins * 60 * 1000).toISOString();
  const dedupeTo = new Date(occurredMs + dedupeMins * 60 * 1000).toISOString();

  const guardsRow = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM reports WHERE ip_hash = ? AND created_at >= ?) AS ip_cnt,
       CASE WHEN ? THEN (SELECT COUNT(*) FROM reports WHERE device_token_hash = ? AND created_at >= ?) ELSE 0 END AS burst_cnt,
       (SELECT id FROM reports WHERE dedupe_key = ? AND occurred_at >= ? AND occurred_at <= ? AND status IN ('approved', 'pending') LIMIT 1) AS dup_id,
       (SELECT COUNT(*) FROM reports WHERE ip_hash = ? AND occurred_at >= ? AND occurred_at <= ?
          AND route = ? AND stop_name = ? AND behaviour = ? AND status IN ('approved', 'pending')) AS repeat_cnt`
  )
    .bind(
      ip_hash,
      oneHourAgo,
      checkBurst ? 1 : 0,
      device_token_hash,
      burstSince,
      dedupe_key,
      dedupeFrom,
      dedupeTo,
      ip_hash,
      dedupeFrom,
      dedupeTo,
      report.route,
      report.stop_name,
      report.behaviour
    )
    .first();

  if (Number(guardsRow?.ip_cnt || 0) >= maxPerHour) {
    return json(
      { ok: false, error: 'Too many reports from this connection recently. Please wait a bit before submitting again.' },
      429,
      { 'Retry-After': '3600' }
    );
  }

  if (checkBurst && Number(guardsRow?.burst_cnt || 0) >= burstLimit) {
    return json(
      { ok: false, error: 'Too many reports from this device in a short time. Please wait a few minutes.' },
      429,
      { 'Retry-After': String(burstWindowMins * 60) }
    );
  }

  const existingDupId = guardsRow?.dup_id || null;

  // Several people at one stop can share an address (school or mobile network), so a few
  // matching reports are fine; past that they wait for review rather than being dropped.
  const maxRepeats = Math.max(1, Number(env?.ADDRESS_REPEAT_LIMIT || 3));
  const modCheck = needsManualModeration(report);
  const autoApprove = String(env?.AUTO_APPROVE ?? 'true').toLowerCase() === 'true';

  let status = 'pending';
  let modAction = 'auto_flag';
  let modReason = '';

  if (existingDupId) {
    status = 'duplicate';
    modAction = 'duplicate';
    modReason = `duplicate_of:${existingDupId}`;
  } else if (forceAgentPending) {
    status = 'pending';
    modAction = 'auto_flag';
    modReason = 'agent_unverified';
  } else if (modCheck.flagged) {
    status = 'pending';
    modAction = 'auto_flag';
    modReason = modCheck.reason;
  } else if (Number(guardsRow?.repeat_cnt || 0) >= maxRepeats) {
    status = 'pending';
    modAction = 'auto_flag';
    modReason = 'address_repeat';
  } else if (!await isKnownDirection(env, report)) {
    status = 'pending';
    modAction = 'auto_flag';
    modReason = 'free_text_direction';
  } else if (autoApprove) {
    status = 'approved';
    modAction = 'auto_approve';
    modReason = 'clean_report';
  } else {
    status = 'pending';
    modAction = 'auto_flag';
    modReason = 'manual_moderation_enabled';
  }

  const id = clientId || crypto.randomUUID();
  const created_at = now.toISOString();

  const insert = env.DB.prepare(
    `INSERT INTO reports (
      id, created_at, occurred_at, report_mode, route, stop_id, stop_name,
      direction, behaviour, note, lat_coarse, lon_coarse, source, status,
      dedupe_key, ip_hash, device_token_hash
    ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE NOT EXISTS (SELECT 1 FROM report_cancellations WHERE report_id = ? AND device_token_hash = ?)
    ON CONFLICT(id) DO NOTHING`
  )
    .bind(
      id,
      created_at,
      report.occurred_at,
      report.report_mode,
      report.route,
      report.stop_id,
      report.stop_name,
      report.direction,
      report.behaviour,
      report.note,
      report.lat_coarse,
      report.lon_coarse,
      report.source,
      status,
      dedupe_key,
      ip_hash,
      device_token_hash,
      id,
      device_token_hash
    );
  const [inserted] = await env.DB.batch([
    insert,
    env.DB.prepare(
      'INSERT INTO moderation_log (report_id, action, actor, reason, created_at) SELECT ?, ?, ?, ?, ? WHERE changes() = 1'
    ).bind(id, modAction, 'system', modReason, created_at)
  ]);
  if (!inserted.meta.changes) {
    return (clientId && await existingReport(env, id, device_token_hash)) ||
      json({ ok: false, error: 'Report could not be saved with that identifier.' }, 409);
  }

  return json(
    {
      ok: true,
      id,
      status,
      duplicate: status === 'duplicate',
      created_at,
      report: {
        id,
        created_at,
        ...payloadForResponse(report),
        status
      }
    },
    201
  );
}

function payloadForResponse({ lat_coarse, lon_coarse, ...report }) {
  return report;
}

async function handleWithdrawReport(request, env, id, pending) {
  if (!env?.DB) {
    return json({ ok: false, error: 'Database binding DB is not configured.' }, 500);
  }
  const salt = env.DEVICE_HASH_SALT || env.IP_HASH_SALT || 'spot-ghost-buses-dev-salt';
  const deviceToken = String(request.headers.get('X-Device-Token') || '').trim();
  if (!deviceToken) {
    return json({ ok: false, error: 'Missing device token.' }, 403);
  }
  const device_token_hash = await sha256Hex(`${salt}:device:${deviceToken}`);

  const row = await env.DB.prepare(
    'SELECT created_at, device_token_hash FROM reports WHERE id = ?'
  )
    .bind(id)
    .first();

  if (!row && !pending) {
    return json({ ok: false, error: 'Report not found.' }, 404);
  }
  if (row && row.device_token_hash !== device_token_hash) {
    return json({ ok: false, error: 'Only the device that submitted this report can undo it.' }, 403);
  }

  if (row && Date.now() - Date.parse(row.created_at) > 5 * 60 * 1000) {
    return json({ ok: false, error: 'Undo window has expired.' }, 409);
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const statements = [
    env.DB.prepare("UPDATE reports SET status = 'withdrawn' WHERE id = ? AND device_token_hash = ? AND status != 'withdrawn'")
      .bind(id, device_token_hash),
    env.DB.prepare(
      "INSERT INTO moderation_log (report_id, action, actor, reason, created_at) SELECT ?, 'withdraw', 'submitter', 'undo', ? WHERE changes() = 1"
    ).bind(id, nowIso)
  ];
  if (!row) {
    if (env.REQUIRE_IP_HASH_SALT === 'true' && !env.IP_HASH_SALT) {
      return json({ ok: false, error: 'Pending Undo is temporarily unavailable.' }, 503);
    }
    const ipHash = await hashAddress(request, env);
    const oneHourAgo = new Date(now.getTime() - 3600_000).toISOString();
    statements.push(
      env.DB.prepare(`INSERT INTO report_cancellations (report_id, device_token_hash, created_at, ip_hash)
        SELECT ?, ?, ?, ?
        WHERE (SELECT COUNT(*) FROM report_cancellations WHERE ip_hash = ? AND created_at >= ?) < ?
        ON CONFLICT DO NOTHING`).bind(id, device_token_hash, nowIso, ipHash, ipHash, oneHourAgo, reportRateLimit(env)),
      env.DB.prepare('SELECT 1 FROM report_cancellations WHERE report_id = ? AND device_token_hash = ?')
        .bind(id, device_token_hash)
    );
  }
  const [withdrawn, , , cancellation] = await env.DB.batch(statements);
  if (!row && !withdrawn.meta.changes && !cancellation.results.length) {
    return json({ ok: false, error: 'Too many pending withdrawals from this connection.' }, 429, { 'Retry-After': '3600' });
  }

  return json({ ok: true, id, status: 'withdrawn' });
}

function parseReportQuery(url, defaultLimit, maxLimit) {
  const route = url.searchParams.get('route')?.trim().toUpperCase() || '';
  const behaviour = url.searchParams.get('behaviour')?.trim().toLowerCase() || '';
  const parseDate = key => {
    const value = url.searchParams.get(key)?.trim();
    if (!value) return '';
    if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) return null;
    const time = new Date(value);
    if (!Number.isFinite(time.getTime()) || new Date(value.slice(0, 10)).toISOString().slice(0, 10) !== value.slice(0, 10)) return null;
    if (value.length === 10 && key === 'to') time.setUTCHours(23, 59, 59, 999);
    return time.toISOString();
  };
  const from = parseDate('from');
  const to = parseDate('to');
  const rawLimit = url.searchParams.get('limit') ?? String(defaultLimit);
  const rawOffset = url.searchParams.get('offset') ?? '0';
  const limit = Math.min(maxLimit, Number(rawLimit));
  const offset = Number(rawOffset);
  if (!/^\d+$/.test(rawLimit) || !/^\d+$/.test(rawOffset) || !Number.isSafeInteger(Number(rawLimit)) ||
      limit < 1 || !Number.isSafeInteger(offset) || (route && !/^[A-Z0-9]{1,8}$/.test(route)) ||
      (behaviour && !Object.hasOwn(BEHAVIOURS, behaviour)) || from === null || to === null || (from && to && from > to)) return null;
  return { route, behaviour, from, to, limit, offset };
}

async function queryApprovedReports(env, { route, behaviour, from, to, limit, offset }) {

  const clauses = ["status = 'approved'"];
  const binds = [];

  if (route) {
    clauses.push('route = ?');
    binds.push(route);
  }
  if (behaviour) {
    clauses.push('behaviour = ?');
    binds.push(behaviour);
  }
  if (from) {
    clauses.push('occurred_at >= ?');
    binds.push(from);
  }
  if (to) {
    clauses.push('occurred_at <= ?');
    binds.push(to);
  }

  const where = clauses.join(' AND ');
  const sql = `SELECT id, occurred_at, created_at, report_mode, route, stop_id, stop_name,
      direction, behaviour, note, source
    FROM reports
    WHERE ${where}
  ORDER BY occurred_at DESC, id DESC
    LIMIT ? OFFSET ?`;

  const listStmt = env.DB.prepare(sql).bind(...binds, limit, offset);
  const countStmt = env.DB.prepare(`SELECT COUNT(*) AS total FROM reports WHERE ${where}`).bind(...binds);

  let results;
  let countRow;
  if (typeof env.DB.batch === 'function') {
    const [listRes, countRes] = await env.DB.batch([listStmt, countStmt]);
    results = listRes?.results || [];
    countRow = countRes?.results?.[0] || null;
  } else {
    results = (await listStmt.all())?.results || [];
    countRow = await countStmt.first();
  }

  return {
    reports: (results || []).map(payloadForResponse),
    total: Number(countRow?.total || 0),
    limit,
    offset
  };
}

async function handleStats(env, url) {
  if (!env?.DB) {
    return json({ ok: false, error: 'Database binding DB is not configured.' }, 500, PUBLIC_CORS_HEADERS);
  }

  const routeFilter = url?.searchParams?.get('route')?.trim().toUpperCase() || '';
  if (routeFilter && !/^[A-Z0-9]{1,8}$/.test(routeFilter)) {
    return json({ ok: false, error: 'Invalid route filter.' }, 400, PUBLIC_CORS_HEADERS);
  }

  const cutoff = new Date(Date.now() - 30 * 86400000).toISOString();
  const routeClause = routeFilter ? ' AND route = ?' : '';
  const bindRoute = (stmt, ...extra) =>
    routeFilter ? stmt.bind(routeFilter, ...extra) : extra.length ? stmt.bind(...extra) : stmt;

  const [modes, routes, stops, behaviours, hours] = await env.DB.batch([
    bindRoute(
      env.DB.prepare(`SELECT report_mode, COUNT(*) AS count FROM reports WHERE status = 'approved'${routeClause} GROUP BY report_mode`)
    ),
    env.DB.prepare("SELECT route, COUNT(*) AS count FROM reports WHERE status = 'approved' AND route != '' GROUP BY route ORDER BY count DESC, route LIMIT 20"),
    bindRoute(
      env.DB.prepare(`SELECT CASE WHEN stop_id IS NOT NULL THEN
          'Stop ' || stop_id || COALESCE(' · ' || MAX(CASE WHEN stop_name NOT LIKE 'Stop %' THEN stop_name END), '')
          ELSE MIN(stop_name) END AS stop, COUNT(*) AS count
        FROM reports WHERE status = 'approved'${routeClause} AND (stop_id IS NOT NULL OR stop_name != '')
        GROUP BY stop_id, CASE WHEN stop_id IS NULL THEN lower(stop_name) END ORDER BY count DESC, stop LIMIT 20`)
    ),
    bindRoute(
      env.DB.prepare(`SELECT behaviour, COUNT(*) AS count FROM reports WHERE status = 'approved'${routeClause} GROUP BY behaviour`)
    ),
    routeFilter
      ? env.DB.prepare(`SELECT substr(occurred_at, 1, 13) || ':00:00.000Z' AS utc_hour, COUNT(*) AS count
          FROM reports WHERE status = 'approved' AND route = ? AND occurred_at >= ? GROUP BY utc_hour`).bind(routeFilter, cutoff)
      : env.DB.prepare(`SELECT substr(occurred_at, 1, 13) || ':00:00.000Z' AS utc_hour, COUNT(*) AS count
          FROM reports WHERE status = 'approved' AND occurred_at >= ? GROUP BY utc_hour`).bind(cutoff)
  ]);
  const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 }));
  const byDay = {};
  const byMode = { now: 0, later: 0, ...Object.fromEntries(modes.results.map(r => [r.report_mode, r.count])) };
  const byBehaviour = new Map(behaviours.results.map(r => [r.behaviour, r.count]));
  for (const row of hours.results) {
    const { hour, day } = getDublinHourAndDay(row.utc_hour);
    byHour[hour].count += row.count;
    byDay[day] = (byDay[day] || 0) + row.count;
  }
  const days = Object.keys(byDay).sort().map(day => ({ day, count: byDay[day] }));

  return json(
    {
      ok: true,
      label: 'Community ghost-bus reports (not official NTA cancellation figures)',
      ...(routeFilter ? { route_filter: routeFilter } : {}),
      total_approved_reports: byMode.now + byMode.later,
      by_mode: byMode,
      by_route: routes.results,
      by_stop: stops.results,
      by_behaviour: Object.entries(BEHAVIOURS).map(([key, label]) => ({ key, label, count: byBehaviour.get(key) || 0 })),
      time_window_start: cutoff,
      by_hour_dublin: byHour,
      by_day: days
    },
    200,
    { 'Cache-Control': 'public, max-age=30', ...PUBLIC_CORS_HEADERS }
  );
}


// --- Bug reports (menu "Report a bug" tab; private, admin-only) ---
async function notifyBugReport(env, bug) {
  // Optional email notification: active only when an EMAIL send binding and
  // BUG_NOTIFY_TO are configured (Cloudflare Email Service, verified domain
  // + destination). Without them the report is still stored for /admin.
  if (!env?.EMAIL || !env?.BUG_NOTIFY_TO) return;
  try {
    await env.EMAIL.send({
      to: env.BUG_NOTIFY_TO,
      from: env.BUG_NOTIFY_FROM || 'bugs@spotghostbuses.com',
      subject: 'Spot Ghost Buses bug report',
      text: `New bug report ${bug.id} at ${bug.created_at}\n\n${bug.message}\n\nContact: ${bug.contact || '(none given)'}\nPage: ${bug.page || ''}\nDevice: ${bug.user_agent || ''}\n\nManage: https://spotghostbuses.com/admin`
    });
  } catch { /* stored copy remains the source of truth */ }
}

async function handleCreateBugReport(request, env, body, ctx) {
  if (!env?.DB) return json({ ok: false, error: 'Database binding DB is not configured.' }, 500);
  // Honeypot: real users never fill the hidden "website" field.
  if (String(body?.website || '').trim()) return json({ ok: true, id: 'received' }, 201);
  const message = String(body?.message || '').trim();
  const contact = String(body?.contact || '').trim().slice(0, 200);
  if (message.length < 3) return json({ ok: false, error: 'Tell us what went wrong (a few words at least).' }, 400);
  if (message.length > 2000) return json({ ok: false, error: 'Bug report must be 2000 characters or fewer.' }, 400);
  const ip = getClientIp(request);
  const turnstile = await verifyTurnstile(body?.turnstile_token, ip, env);
  if (!turnstile.ok) return json({ ok: false, code: 'turnstile', error: turnstile.error }, turnstile.status || 403);
  const ip_hash = await hashAddress(request, env);
  const maxPerHour = Math.max(1, Number(env?.BUG_RATE_LIMIT_PER_HOUR || 5));
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const row = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM bug_reports WHERE ip_hash = ? AND created_at >= ?'
  ).bind(ip_hash, oneHourAgo).first();
  if (Number(row?.cnt || 0) >= maxPerHour) {
    return json({ ok: false, error: 'Too many bug reports from this connection recently. Please wait a bit.' }, 429, { 'Retry-After': '3600' });
  }
  const bug = {
    id: crypto.randomUUID(),
    created_at: new Date().toISOString(),
    message,
    contact,
    page: String(body?.page || '').trim().slice(0, 200),
    user_agent: String(request.headers.get('User-Agent') || '').slice(0, 300)
  };
  await env.DB.prepare(
    'INSERT INTO bug_reports (id, created_at, message, contact, page, user_agent, ip_hash, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(bug.id, bug.created_at, bug.message, bug.contact, bug.page, bug.user_agent, ip_hash, 'new').run();
  const notify = notifyBugReport(env, bug);
  if (ctx?.waitUntil) ctx.waitUntil(notify); else await notify;
  return json({ ok: true, id: bug.id, created_at: bug.created_at }, 201);
}

async function handleAdminBugList(request, env, url) {
  const auth = await authorizeAdmin(request, env);
  if (auth.response) return auth.response;
  if (!env?.DB) return json({ ok: false, error: 'Database binding DB is not configured.' }, 500);
  const status = url.searchParams.get('status') || 'all';
  if (!['all', 'new', 'read', 'done'].includes(status)) {
    return json({ ok: false, error: 'Invalid status filter.' }, 400);
  }
  const where = status === 'all' ? '' : 'WHERE status = ?';
  const stmt = env.DB.prepare(
    `SELECT id, created_at, message, contact, page, user_agent, status FROM bug_reports ${where} ORDER BY created_at DESC LIMIT 200`
  );
  const { results } = await (status === 'all' ? stmt : stmt.bind(status)).all();
  const counts = await env.DB.prepare('SELECT status, COUNT(*) AS cnt FROM bug_reports GROUP BY status').all();
  const by_status = { new: 0, read: 0, done: 0 };
  for (const r of counts.results || []) if (r.status in by_status) by_status[r.status] = Number(r.cnt || 0);
  return json({ ok: true, status, by_status, bug_reports: results || [] });
}

async function handleAdminBugStatus(request, env, id) {
  const auth = await authorizeAdmin(request, env);
  if (auth.response) return auth.response;
  if (!env?.DB) return json({ ok: false, error: 'Database binding DB is not configured.' }, 500);
  const body = await request.json().catch(() => null);
  const status = String(body?.status || '');
  if (!['new', 'read', 'done'].includes(status)) {
    return json({ ok: false, error: 'Status must be new, read or done.' }, 400);
  }
  const res = await env.DB.prepare('UPDATE bug_reports SET status = ? WHERE id = ?').bind(status, id).run();
  if (!Number(res?.meta?.changes || 0)) return json({ ok: false, error: 'Bug report not found.' }, 404);
  return json({ ok: true, id, status });
}

async function handleAdminSummary(request, env) {
  const auth = await authorizeAdmin(request, env);
  if (auth.response) return auth.response;
  if (!env?.DB) return json({ ok: false, error: 'Database binding DB is not configured.' }, 500);

  const { results: statusRows } = await env.DB.prepare(
    'SELECT status, COUNT(*) AS cnt FROM reports GROUP BY status'
    ).all();

  const counts = { approved: 0, pending: 0, duplicate: 0, rejected: 0, withdrawn: 0 };
  let total = 0;
  for (const row of statusRows || []) {
    const n = Number(row.cnt || 0);
    if (row.status in counts) counts[row.status] = n;
    total += n;
  }

  let stopsCount = 0;
  try {
    const sRow = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM stops').first();
    stopsCount = Number(sRow?.cnt || 0);
  } catch {
    stopsCount = 0;
  }

  let newBugReports = 0;
  try {
    const bRow = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM bug_reports WHERE status = 'new'").first();
    newBugReports = Number(bRow?.cnt || 0);
  } catch { newBugReports = 0; }

  return json({
    ok: true,
    new_bug_reports: newBugReports,
    total_reports: total,
    by_status: counts,
    stops_in_db: stopsCount,
    submissions_paused: String(env?.SUBMISSIONS_PAUSED || 'false').toLowerCase() === 'true',
    auto_approve: String(env?.AUTO_APPROVE ?? 'true').toLowerCase() === 'true'
  });
}

async function handleAdminList(request, env, url) {
  const auth = await authorizeAdmin(request, env);
  if (auth.response) return auth.response;

  const status = url.searchParams.get('status') || 'pending';
  const allowed = ['all', 'pending', 'approved', 'rejected', 'duplicate', 'withdrawn'];
  if (!allowed.includes(status)) {
    return json({ ok: false, error: 'Invalid status filter.' }, 400);
  }
  const route = url.searchParams.get('route')?.trim().toUpperCase() || '';

  const clauses = [];
  const binds = [];
  if (status !== 'all') {
    clauses.push('status = ?');
    binds.push(status);
  }
  if (route) {
    clauses.push('route = ?');
    binds.push(route);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const { results } = await env.DB.prepare(
    `SELECT id, created_at, occurred_at, report_mode, route, stop_id, stop_name,
      direction, behaviour, note, lat_coarse, lon_coarse, source, status
     FROM reports ${where} ORDER BY created_at DESC LIMIT 200`
  )
    .bind(...binds)
    .all();

  return json({ ok: true, status, reports: results || [] });
}

async function handleAdminDelete(request, env, id) {
  const auth = await authorizeAdmin(request, env);
  if (auth.response) return auth.response;
  if (!env?.DB) return json({ ok: false, error: 'Database binding DB is not configured.' }, 500);

  let changes = 0;
  if (typeof env.DB.batch === 'function') {
    const [, res] = await env.DB.batch([
      env.DB.prepare('DELETE FROM moderation_log WHERE report_id = ?').bind(id),
      env.DB.prepare('DELETE FROM reports WHERE id = ?').bind(id)
    ]);
    changes = Number(res?.meta?.changes || 0);
  } else {
    await env.DB.prepare('DELETE FROM moderation_log WHERE report_id = ?').bind(id).run();
    const res = await env.DB.prepare('DELETE FROM reports WHERE id = ?').bind(id).run();
    changes = Number(res?.meta?.changes || 0);
  }
  if (!changes) {
    return json({ ok: false, error: 'Report not found.' }, 404);
  }
  return json({ ok: true, id, deleted: true });
}

async function handleAdminExport(request, env, format) {
  const auth = await authorizeAdmin(request, env);
  if (auth.response) return auth.response;
  if (!env?.DB) return json({ ok: false, error: 'Database binding DB is not configured.' }, 500);

  const { results } = await env.DB.prepare(
    `SELECT id, occurred_at, created_at, report_mode, route, stop_id, stop_name,
      direction, behaviour, note, lat_coarse, lon_coarse, source, status
     FROM reports ORDER BY occurred_at DESC LIMIT 10000`
  ).all();

  const rows = results || [];
  if (format === 'json') {
    return json(
      { exported_at: new Date().toISOString(), scope: 'admin_all_statuses', total: rows.length, reports: rows },
      200,
      { 'Content-Disposition': 'attachment; filename="spot-ghost-buses-admin-export.json"' }
    );
  }

  const baseCsv = reportsToCsv(rows).trimEnd().split('\n');
  const header = `${baseCsv[0]},status`;
  const lines = [header];
  for (let i = 0; i < rows.length; i++) {
    lines.push(`${baseCsv[i + 1]},${rows[i].status || ''}`);
  }
  return new Response(lines.join('\n') + '\n', {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="spot-ghost-buses-admin-export.csv"',
      ...SECURITY_HEADERS
    }
  });
}

async function handleAdminModerate(request, env, id) {
  const auth = await authorizeAdmin(request, env);
  if (auth.response) return auth.response;

  const body = await request.json().catch(() => ({}));
  const actionMap = {
    approve: 'approved',
    reject: 'rejected',
    duplicate: 'duplicate'
  };
  const nextStatus = Object.hasOwn(actionMap, body?.action) ? actionMap[body.action] : null;
  if (!nextStatus) {
    return json({ ok: false, error: 'action must be approve, reject, or duplicate.' }, 400);
  }

  const reason = String(body?.reason || '').slice(0, 200);
  const nowIso = new Date().toISOString();

  if (typeof env.DB.batch === 'function') {
    const [updated] = await env.DB.batch([
      env.DB.prepare('UPDATE reports SET status = ? WHERE id = ?').bind(nextStatus, id),
      env.DB.prepare(
        'INSERT INTO moderation_log (report_id, action, actor, reason, created_at) SELECT ?, ?, ?, ?, ? WHERE changes() = 1'
      ).bind(id, body.action, auth.actor, reason, nowIso)
    ]);
    if (!updated?.meta?.changes) {
      return json({ ok: false, error: 'Report not found.' }, 404);
    }
  } else {
    const updated = await env.DB.prepare('UPDATE reports SET status = ? WHERE id = ?')
      .bind(nextStatus, id)
      .run();
    if (!updated?.meta?.changes) {
      return json({ ok: false, error: 'Report not found.' }, 404);
    }
    await env.DB.prepare(
      'INSERT INTO moderation_log (report_id, action, actor, reason, created_at) VALUES (?, ?, ?, ?, ?)'
    )
      .bind(id, body.action, auth.actor, reason, nowIso)
      .run();
  }

  return json({ ok: true, id, status: nextStatus });
}

function buildLlmsTxt(origin) {
  return [
    '# Spot Ghost Buses — AI Agent Instructions',
    '',
    'Spot Ghost Buses collects community reports of Dublin "ghost buses" (buses shown on TFI Live or stop displays that vanish or never arrive).',
    'Public counts are community reports, never official NTA cancellation statistics.',
    '',
    '## Submit a report via API',
    `POST ${origin}/api/agent`,
    'Content-Type: text/plain',
    '',
    'One-line format:',
    'GHOST route=14 stop="Ballinteer (Broadford Rd)" behaviour=disappeared direction="Northbound" time=2026-12-21T08:15:00Z',
    '',
    'Allowed behaviour values: disappeared | shown_never_came | never_came | drove_past_full',
    'An optional note="..." is held for human review before the report is published. Do not include personal details.',
    'Omit time= for a live "now" report; include ISO-8601 time= for an earlier incident.',
    '',
    '## Query public open data',
    `- GET ${origin}/api/stats`,
    `- GET ${origin}/api/stats?route=14`,
    `- GET ${origin}/api/reports?route=14&limit=50`,
    `- GET ${origin}/api/export.csv`,
    `- GET ${origin}/api/export.json`,
    `- GET ${origin}/api/stops/catalogue`,
    `- GET ${origin}/api/stops/nearby?lat=53.2782&lon=-6.2564`,
    '',
    '## Evidence archive',
    'FOI source records: https://github.com/sumoward/dublin-ghost-buses',
    'App source code: https://github.com/sumoward/spot-ghost-buses'
  ].join('\n');
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (
      request.method === 'OPTIONS' &&
      ['/api/stats', '/api/reports', '/api/routes', '/api/stops/catalogue'].includes(pathname)
    ) {
      return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, ...PUBLIC_CORS_HEADERS } });
    }

    if (pathname === '/privacy' && request.method === 'GET' && env?.ASSETS) {
      const assetUrl = new URL(request.url);
      assetUrl.pathname = '/privacy.html';
      const assetRes = await env.ASSETS.fetch(new Request(assetUrl, request));
      const headers = new Headers(assetRes.headers);
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
        if (!headers.has(k)) headers.set(k, v);
      }
      if (!headers.has('Content-Security-Policy')) {
        headers.set('Content-Security-Policy', HTML_CSP);
      }
      return new Response(assetRes.body, { status: assetRes.status, statusText: assetRes.statusText, headers });
    }

    if (pathname === '/dashboard' && request.method === 'GET' && env?.ASSETS) {
      const assetUrl = new URL(request.url);
      assetUrl.pathname = '/dashboard.html';
      const assetRes = await env.ASSETS.fetch(new Request(assetUrl, request));
      const headers = new Headers(assetRes.headers);
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
        if (!headers.has(k)) headers.set(k, v);
      }
      if (!headers.has('Content-Security-Policy')) {
        headers.set('Content-Security-Policy', DASHBOARD_HTML_CSP);
      }
      const routeParam = (url.searchParams.get('route') || '').trim().toUpperCase();
      if (routeParam && /^[A-Z0-9]{1,8}$/.test(routeParam)) {
        const safeRoute = routeParam.replace(/[^A-Z0-9]/g, '');
        const html = (await assetRes.text())
          .replace(
            '<title>Dashboard · Spot Ghost Buses</title>',
            `<title>Route ${safeRoute} Ghost Buses · Spot Ghost Buses</title>\n  <meta property="og:title" content="Route ${safeRoute} Ghost Buses — Dublin Community Tally">\n  <meta property="og:description" content="Live community-submitted ghost bus sightings for Dublin Bus Route ${safeRoute}. Open data, separate from official NTA statistics.">\n  <meta property="og:image" content="https://spotghostbuses.com/assets/og-preview.png">`
          );
        return new Response(html, { status: assetRes.status, statusText: assetRes.statusText, headers });
      }
      return new Response(assetRes.body, { status: assetRes.status, statusText: assetRes.statusText, headers });
    }

    if (pathname === '/llms.txt' && request.method === 'GET') {
      return new Response(buildLlmsTxt(url.origin), {
        headers: { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS }
      });
    }

    if (pathname === '/api/health' && request.method === 'GET') {
      let dbOk = false;
      let activeFeedVersion = FEED_VERSION;
      if (env?.DB) {
        try {
          const row = await env.DB.prepare(
            `SELECT 1 AS ok,
                    COALESCE(
                      (SELECT MAX(feed_version) FROM routes),
                      (SELECT MAX(feed_version) FROM stops)
                    ) AS feed_version`
          ).first();
          dbOk = Boolean(row?.ok);
          if (row?.feed_version) activeFeedVersion = row.feed_version;
        } catch {
          try {
            await env.DB.prepare('SELECT 1 AS ok').first();
            dbOk = true;
          } catch {
            dbOk = false;
          }
        }
      }
      return json({
        ok: true,
        service: 'spot-ghost-buses',
        db_ok: dbOk,
        submissions_paused: String(env?.SUBMISSIONS_PAUSED || 'false').toLowerCase() === 'true',
        auto_approve: String(env?.AUTO_APPROVE ?? 'true').toLowerCase() === 'true',
        // Without the secret the check is not enforced, so do not make browsers load it.
        turnstile_site_key: env?.TURNSTILE_SECRET_KEY ? env.TURNSTILE_SITE_KEY || '' : '',
        turnstile_action: env?.TURNSTILE_ACTION || 'report',
        using_default_salt: !env?.IP_HASH_SALT,
        feed_version: activeFeedVersion,
        ...feedAge(activeFeedVersion)
      });
    }

    if (pathname === '/api/maps-config' && request.method === 'GET') {
      return json(
        {
          ok: true,
          apiKey: env?.GOOGLE_MAPS_CLIENT_KEY || '',
          mapId: env?.GOOGLE_MAPS_MAP_ID || 'DEMO_MAP_ID'
        },
        200,
        { 'Cache-Control': 'no-store' }
      );
    }

    if (pathname === '/api/routes' && request.method === 'GET') {
      return json(
        { ok: true, ...await getRouteCatalogue(env) },
        200,
        { 'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400', ...PUBLIC_CORS_HEADERS }
      );
    }

    if (pathname === '/api/stops/catalogue' && request.method === 'GET') {
      return json(
        { ok: true, ...await getStopCatalogue(env) },
        200,
        { 'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800', ...PUBLIC_CORS_HEADERS }
      );
    }

    if (pathname === '/api/stops/nearby' && request.method === 'GET') {
      const rawLat = url.searchParams.get('lat')?.trim();
      const rawLon = url.searchParams.get('lon')?.trim();
      const lat = Number(rawLat);
      const lon = Number(rawLon);
      if (!rawLat || !rawLon || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        return json({ ok: false, error: 'Provide valid lat and lon query parameters.' }, 400);
      }
      const stops = await findNearbyStopsInDb(env, lat, lon, 5, 5000);
      return json({ ok: true, stops });
    }

    if (pathname === '/api/stops/search' && request.method === 'GET') {
      const q = url.searchParams.get('q') || '';
      const route = url.searchParams.get('route') || '';
      const rawLimit = url.searchParams.get('limit');
      const limit = rawLimit ? Math.min(50, Math.max(1, Number(rawLimit) || 15)) : 15;
      if (q.length > 120) return json({ ok: false, error: 'Stop search must be 120 characters or fewer.' }, 400);
      const stops = await searchStopsInDb(env, q, limit, route);
      return json(
        { ok: true, stops },
        200,
        { 'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600' }
      );
    }

    if (pathname === '/api/reports' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return json({ ok: false, error: 'Invalid JSON body.' }, 400);
      }
      return handleCreateReport(request, env, body);
    }

    if (pathname === '/api/reports' && request.method === 'GET') {
      if (!env?.DB) return json({ ok: false, error: 'Database binding DB is not configured.' }, 500, PUBLIC_CORS_HEADERS);
      const query = parseReportQuery(url, 50, 200);
      if (!query) return json({ ok: false, error: 'Invalid report filters or pagination.' }, 400, PUBLIC_CORS_HEADERS);
      const data = await queryApprovedReports(env, query);
      return json(
        {
          ok: true,
          label: 'Community ghost-bus reports (not official NTA cancellation figures)',
          ...data
        },
        200,
        PUBLIC_CORS_HEADERS
      );
    }

    const reportDeleteMatch = pathname.match(/^\/api\/reports\/([a-f0-9-]{8,64})$/i);
    if (reportDeleteMatch && request.method === 'DELETE') {
      const id = reportDeleteMatch[1];
      const pending = url.searchParams.get('pending') === '1' && CLIENT_REPORT_ID.test(id);
      return handleWithdrawReport(request, env, pending ? id.toLowerCase() : id, pending);
    }

    if (pathname === '/api/agent' && request.method === 'POST') {
      const contentType = request.headers.get('Content-Type') || '';
      let rawText = '';
      let turnstile_token = '';
      let device_token = '';
      let source = 'agent';

      if (contentType.includes('application/json')) {
        const body = await request.json().catch(() => ({}));
        rawText = body?.text || body?.line || '';
        turnstile_token = body?.turnstile_token || '';
        device_token = body?.device_token || '';
        if (body?.source === 'paste') source = 'paste';
      } else {
        rawText = await request.text();
      }

      const parsed = parseAgentLine(rawText);
      if (!parsed.ok) {
        return json({ ok: false, error: parsed.error }, 400);
      }
      return handleCreateReport(request, env, {
        ...parsed.payload,
        source,
        turnstile_token,
        device_token
      });
    }

    if (pathname === '/api/stats' && request.method === 'GET') {
      return handleStats(env, url);
    }

    if (pathname === '/api/export.json' && request.method === 'GET') {
      if (!env?.DB) return json({ ok: false, error: 'Database binding DB is not configured.' }, 500);
      const query = parseReportQuery(url, 500, 5000);
      if (!query) return json({ ok: false, error: 'Invalid report filters or pagination.' }, 400);
      const data = await queryApprovedReports(env, query);
      return json(
        {
          exported_at: new Date().toISOString(),
          licence: 'CC BY 4.0',
          label: 'Community ghost-bus reports (not official NTA cancellation figures)',
          ...data
        },
        200,
        { 'Content-Disposition': 'attachment; filename="spot-ghost-buses-reports.json"' }
      );
    }

    if (pathname === '/api/export.csv' && request.method === 'GET') {
      if (!env?.DB) return json({ ok: false, error: 'Database binding DB is not configured.' }, 500);
      const query = parseReportQuery(url, 500, 5000);
      if (!query) return json({ ok: false, error: 'Invalid report filters or pagination.' }, 400);
      const data = await queryApprovedReports(env, query);
      const csv = reportsToCsv(data.reports, { includeLocation: false });
      if (data.offset + data.reports.length < data.total) {
        url.searchParams.set('offset', String(data.offset + data.reports.length));
      }
      return new Response(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="spot-ghost-buses-reports.csv"',
          'X-Total-Count': String(data.total),
          ...(data.offset + data.reports.length < data.total ? { Link: `<${url}>; rel="next"` } : {}),
          ...SECURITY_HEADERS
        }
      });
    }

    if (pathname === '/api/admin/summary' && request.method === 'GET') {
      return handleAdminSummary(request, env);
    }

    if (pathname === '/api/admin/export.csv' && request.method === 'GET') {
      return handleAdminExport(request, env, 'csv');
    }

    if (pathname === '/api/admin/export.json' && request.method === 'GET') {
      return handleAdminExport(request, env, 'json');
    }

    if (pathname === '/api/admin/reports' && request.method === 'GET') {
      return handleAdminList(request, env, url);
    }

    const adminDeleteMatch = pathname.match(/^\/api\/admin\/reports\/([a-f0-9-]{8,64})$/i);
    if (adminDeleteMatch && request.method === 'DELETE') {
      return handleAdminDelete(request, env, adminDeleteMatch[1]);
    }

    const adminModerateMatch = pathname.match(/^\/api\/admin\/reports\/([a-f0-9-]{8,64})\/moderate$/i);
    if (adminModerateMatch && request.method === 'POST') {
      return handleAdminModerate(request, env, adminModerateMatch[1]);
    }

    if (pathname === '/api/bug-report' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return json({ ok: false, error: 'Invalid JSON body.' }, 400);
      }
      return handleCreateBugReport(request, env, body, ctx);
    }

    if (pathname === '/api/admin/bug-reports' && request.method === 'GET') {
      return handleAdminBugList(request, env, url);
    }

    const adminBugMatch = pathname.match(/^\/api\/admin\/bug-reports\/([a-f0-9-]{8,64})\/status$/i);
    if (adminBugMatch && request.method === 'POST') {
      return handleAdminBugStatus(request, env, adminBugMatch[1]);
    }

    if (pathname.startsWith('/api/')) {
      return json({ ok: false, error: 'Not found.' }, 404);
    }

    if (env.REQUIRE_ACCESS_IDENTITY === 'true' &&
        ['/admin', '/admin.html'].includes(pathname) &&
        !await verifyAccessIdentity(request, env)) {
      return json({ ok: false, error: 'Unauthorized' }, 401);
    }

    // Serve static PWA assets with security headers & smart caching
    if (env?.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      const headers = new Headers(assetRes.headers);
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
        if (!headers.has(k)) headers.set(k, v);
      }
      const ct = headers.get('Content-Type') || '';
      if (ct.includes('text/html') && !headers.has('Content-Security-Policy')) {
        headers.set('Content-Security-Policy', HTML_CSP);
      }
      if (pathname === '/sw.js') {
        headers.set('Cache-Control', 'no-cache');
      } else if (pathname.startsWith('/assets/')) {
        headers.set('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
      }
      return new Response(assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers
      });
    }

    return new Response('Not found', { status: 404 });
  },

  async scheduled(_event, env) {
    if (!env?.DB) return;
    const days = Math.max(7, Number(env?.PENDING_RETENTION_DAYS || 90));
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    // ON DELETE CASCADE on moderation_log(report_id) removes child rows atomically with the parent report
    await env.DB.prepare(
      "DELETE FROM reports WHERE status IN ('pending', 'rejected', 'duplicate', 'withdrawn') AND created_at < ?"
    )
      .bind(cutoff)
      .run();
    await env.DB.prepare('DELETE FROM report_cancellations WHERE created_at < ?').bind(cutoff).run();

    const cutoffFor = (value, fallback, min) =>
      new Date(Date.now() - Math.max(min, Number(value || fallback)) * 86400000).toISOString();
    // Published reports stay, but lose the hashes (the dedupe key embeds one) once abuse checks no longer need them.
    await env.DB.prepare(
      "UPDATE reports SET ip_hash = '', device_token_hash = '', dedupe_key = '' WHERE created_at < ? AND ip_hash != ''"
    ).bind(cutoffFor(env.HASH_RETENTION_DAYS, 30, 1)).run();
    for (const [sql, before] of [
      ['DELETE FROM bug_reports WHERE created_at < ?', cutoffFor(env.BUG_RETENTION_DAYS, 90, 7)],
      ['DELETE FROM admin_auth_failures WHERE created_at < ?', cutoffFor(1, 1, 1)]
    ]) {
      try {
        await env.DB.prepare(sql).bind(before).run();
      } catch { /* table arrives with migration 0008 / 0009 */ }
    }
  }
};
