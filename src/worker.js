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

const PUBLIC_CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept, Content-Type'
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY'
};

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
      return { ok: false, error: 'Bot check service temporarily unavailable. Please try again.' };
    }
    const data = await res.json();
    if (!data?.success) {
      return { ok: false, error: 'Bot check failed. Please retry.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Bot check service temporarily unavailable. Please try again.' };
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

function isAdminAuthorized(request, env) {
  if (!env?.ADMIN_TOKEN) {
    return { ok: false, actor: null };
  }
  const auth = request.headers.get('Authorization') || '';
  const prefix = 'Bearer ';
  if (!auth.startsWith(prefix)) {
    return { ok: false, actor: null };
  }
  const token = auth.slice(prefix.length);
  if (!timingSafeEqualStr(token, env.ADMIN_TOKEN)) {
    return { ok: false, actor: null };
  }
  const cfEmail = request.headers.get('Cf-Access-Authenticated-User-Email');
  return { ok: true, actor: cfEmail || 'admin-token' };
}

function isAgentKeyAuthorized(request, env) {
  if (!env?.AGENT_API_KEY) return false;
  const auth = request.headers.get('Authorization') || '';
  const prefix = 'Bearer ';
  if (!auth.startsWith(prefix)) return false;
  return timingSafeEqualStr(auth.slice(prefix.length), env.AGENT_API_KEY);
}

function mapStopRow(s) {
  return {
    ...s,
    routes: s.routes_hint ? s.routes_hint.split(',').filter(Boolean) : []
  };
}

async function searchStopsInDb(env, query, limit = 10) {
  const q = String(query || '').trim();
  if (env?.DB) {
    try {
      if (!q) {
        const { results } = await env.DB.prepare(
          'SELECT stop_id, stop_code, stop_name, lat, lon, routes_hint FROM stops ORDER BY stop_name ASC LIMIT ?'
        )
          .bind(limit)
          .all();
        if (results && results.length > 0) return results.map(mapStopRow);
      } else {
        const like = `%${q.toLowerCase()}%`;
        const { results } = await env.DB.prepare(
          `SELECT stop_id, stop_code, stop_name, lat, lon, routes_hint
           FROM stops
           WHERE lower(stop_code) LIKE ? OR lower(stop_id) LIKE ? OR lower(stop_name) LIKE ? OR lower(routes_hint) LIKE ?
           ORDER BY CASE WHEN lower(stop_code) = ? OR lower(stop_id) = ? THEN 0 ELSE 1 END, stop_name ASC
           LIMIT ?`
        )
          .bind(like, like, like, like, q.toLowerCase(), q.toLowerCase(), limit)
          .all();
        if (results && results.length > 0) return results.map(mapStopRow);
      }
    } catch {
      // Fall back to built-in seed catalog if table not populated
    }
  }
  return searchStops(q, DUBLIN_STOPS, limit);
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
         LIMIT 250`
      )
        .bind(lat - dLat, lat + dLat, lon - dLon, lon + dLon)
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

async function lookupStopName(env, stopId) {
  if (!stopId) return null;
  const code = String(stopId).trim();
  if (env?.DB) {
    try {
      const row = await env.DB.prepare(
        'SELECT stop_id, stop_code, stop_name FROM stops WHERE stop_code = ? OR stop_id = ? LIMIT 1'
      )
        .bind(code, code)
        .first();
      if (row?.stop_name) return row.stop_name;
    } catch {
      // Fall back to seed stops
    }
  }
  const seed = DUBLIN_STOPS.find((s) => s.stop_code === code || s.stop_id === code);
  return seed ? seed.stop_name : null;
}

async function handleCreateReport(request, env, rawPayload) {
  if (String(env?.SUBMISSIONS_PAUSED || 'false').toLowerCase() === 'true') {
    return json(
      { ok: false, error: 'Submissions are temporarily paused while maintenance is underway.' },
      503
    );
  }

  if (!env?.DB) {
    return json({ ok: false, error: 'Database binding DB is not configured.' }, 500);
  }

  const now = new Date();
  const validation = validateReportPayload(rawPayload, now);
  if (!validation.ok) {
    return json({ ok: false, error: validation.errors[0], errors: validation.errors }, 400);
  }

  const ip = getClientIp(request);
  const report = validation.value;

  // Enrich generic "Stop 2825" names from GTFS/seed catalog when possible
  if (report.stop_id && (!report.stop_name || report.stop_name === `Stop ${report.stop_id}`)) {
    const resolvedName = await lookupStopName(env, report.stop_id);
    if (resolvedName) {
      report.stop_name = resolvedName;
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
      return json({ ok: false, error: turnstile.error }, 403);
    }
  }

  const salt = env?.IP_HASH_SALT || 'spot-ghost-buses-dev-salt';
  const ip_hash = await sha256Hex(`${salt}:${ip}`);
  const deviceToken = String(rawPayload?.device_token || request.headers.get('X-Device-Token') || '').trim();
  const device_token_hash = deviceToken
    ? await sha256Hex(`${salt}:device:${deviceToken}`)
    : ip_hash;

  // Rate limiting per IP hash per rolling hour (stricter for unverified agent posts)
  const baseMaxPerHour = Math.max(1, Number(env?.RATE_LIMIT_PER_HOUR || 20));
  const agentMaxPerHour = Math.max(1, Number(env?.AGENT_RATE_LIMIT_PER_HOUR || 5));
  const maxPerHour = forceAgentPending ? Math.min(baseMaxPerHour, agentMaxPerHour) : baseMaxPerHour;
  const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
  const rateRow = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM reports WHERE ip_hash = ? AND created_at >= ?'
  )
    .bind(ip_hash, oneHourAgo)
    .first();

  if (Number(rateRow?.cnt || 0) >= maxPerHour) {
    return json(
      { ok: false, error: 'Too many reports from this connection recently. Please wait a bit before submitting again.' },
      429
    );
  }

  // Idempotent outbox retry: if client_id is a valid UUID and already exists for this device, return it
  const rawClientId = String(rawPayload?.client_id || '').trim();
  const clientId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawClientId)
    ? rawClientId.toLowerCase()
    : null;

  let resolvedId = clientId || crypto.randomUUID();
  if (clientId && deviceToken) {
    const existingById = await env.DB.prepare(
      `SELECT id, created_at, occurred_at, report_mode, route, stop_id, stop_name,
        direction, behaviour, note, lat_coarse, lon_coarse, source, status, device_token_hash
       FROM reports WHERE id = ?`
    )
      .bind(clientId)
      .first();
    if (existingById) {
      if (existingById.device_token_hash === device_token_hash) {
        const { device_token_hash: _ignored, ...storedReport } = existingById;
        return json(
          {
            ok: true,
            id: existingById.id,
            status: existingById.status,
            duplicate: existingById.status === 'duplicate',
            idempotent: true,
            created_at: existingById.created_at,
            report: storedReport
          },
          200
        );
      }
      resolvedId = crypto.randomUUID();
    }
  } else if (clientId) {
    resolvedId = crypto.randomUUID();
  }

  const dedupe_key = buildDedupeKey({
    route: report.route,
    stop_name: report.stop_name,
    direction: report.direction,
    behaviour: report.behaviour,
    device_token_hash,
    ip_hash
  });

  // Rolling dedupe window on occurred_at (catches boundary-straddling live duplicates while allowing distinct earlier incidents)
  const dedupeMins = Math.max(1, Number(env?.DEDUPE_WINDOW_MINUTES || 15));
  const occurredMs = new Date(report.occurred_at).getTime();
  const dedupeFrom = new Date(occurredMs - dedupeMins * 60 * 1000).toISOString();
  const dedupeTo = new Date(occurredMs + dedupeMins * 60 * 1000).toISOString();
  const existingDup = await env.DB.prepare(
    "SELECT id FROM reports WHERE dedupe_key = ? AND occurred_at >= ? AND occurred_at <= ? AND status IN ('approved', 'pending') LIMIT 1"
  )
    .bind(dedupe_key, dedupeFrom, dedupeTo)
    .first();

  const modCheck = needsManualModeration(report);
  const autoApprove = String(env?.AUTO_APPROVE ?? 'true').toLowerCase() === 'true';

  let status = 'pending';
  let modAction = 'auto_flag';
  let modReason = '';

  if (existingDup) {
    status = 'duplicate';
    modAction = 'duplicate';
    modReason = `duplicate_of:${existingDup.id}`;
  } else if (forceAgentPending) {
    status = 'pending';
    modAction = 'auto_flag';
    modReason = 'agent_unverified';
  } else if (modCheck.flagged) {
    status = 'pending';
    modAction = 'auto_flag';
    modReason = modCheck.reason;
  } else if (autoApprove) {
    status = 'approved';
    modAction = 'auto_approve';
    modReason = 'clean_report';
  } else {
    status = 'pending';
    modAction = 'auto_flag';
    modReason = 'manual_moderation_enabled';
  }

  const id = resolvedId;
  const created_at = now.toISOString();

  await env.DB.prepare(
    `INSERT INTO reports (
      id, created_at, occurred_at, report_mode, route, stop_id, stop_name,
      direction, behaviour, note, lat_coarse, lon_coarse, source, status,
      dedupe_key, ip_hash, device_token_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
      device_token_hash
    )
    .run();

  await env.DB.prepare(
    'INSERT INTO moderation_log (report_id, action, actor, reason, created_at) VALUES (?, ?, ?, ?, ?)'
  )
    .bind(id, modAction, 'system', modReason, created_at)
    .run();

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
        ...report,
        status
      }
    },
    201
  );
}

async function handleWithdrawReport(request, env, id) {
  if (!env?.DB) {
    return json({ ok: false, error: 'Database binding DB is not configured.' }, 500);
  }
  const salt = env?.IP_HASH_SALT || 'spot-ghost-buses-dev-salt';
  const deviceToken = String(request.headers.get('X-Device-Token') || '').trim();
  if (!deviceToken) {
    return json({ ok: false, error: 'Missing device token.' }, 403);
  }
  const device_token_hash = await sha256Hex(`${salt}:device:${deviceToken}`);

  const row = await env.DB.prepare(
    'SELECT id, created_at, device_token_hash, ip_hash, status FROM reports WHERE id = ?'
  )
    .bind(id)
    .first();

  if (!row) {
    return json({ ok: false, error: 'Report not found.' }, 404);
  }
  if (row.device_token_hash !== device_token_hash) {
    return json({ ok: false, error: 'Only the device that submitted this report can undo it.' }, 403);
  }

  const ageMs = Date.now() - new Date(row.created_at).getTime();
  if (ageMs > 5 * 60 * 1000) {
    return json({ ok: false, error: 'Undo window has expired.' }, 409);
  }

  const nowIso = new Date().toISOString();
  await env.DB.prepare("UPDATE reports SET status = 'withdrawn' WHERE id = ?").bind(id).run();
  await env.DB.prepare(
    "INSERT INTO moderation_log (report_id, action, actor, reason, created_at) VALUES (?, 'withdraw', 'submitter', 'undo', ?)"
  )
    .bind(id, nowIso)
    .run();

  return json({ ok: true, id, status: 'withdrawn' });
}

async function queryApprovedReports(env, url, defaultLimit = 50, maxLimit = 500) {
  const route = url.searchParams.get('route')?.trim().toUpperCase() || '';
  const behaviour = url.searchParams.get('behaviour')?.trim().toLowerCase() || '';
  const from = url.searchParams.get('from')?.trim() || '';
  const to = url.searchParams.get('to')?.trim() || '';
  const limit = Math.min(maxLimit, Math.max(1, Number(url.searchParams.get('limit') || defaultLimit)));
  const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));

  const clauses = ["status = 'approved'"];
  const binds = [];

  if (route) {
    clauses.push('route = ?');
    binds.push(route);
  }
  if (behaviour && BEHAVIOURS[behaviour]) {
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
      direction, behaviour, note, lat_coarse, lon_coarse, source
    FROM reports
    WHERE ${where}
    ORDER BY occurred_at DESC
    LIMIT ? OFFSET ?`;

  const { results } = await env.DB.prepare(sql)
    .bind(...binds, limit, offset)
    .all();

  const countRow = await env.DB.prepare(`SELECT COUNT(*) AS total FROM reports WHERE ${where}`)
    .bind(...binds)
    .first();

  return {
    reports: results || [],
    total: Number(countRow?.total || 0),
    limit,
    offset
  };
}

async function handleStats(env) {
  if (!env?.DB) {
    return json({ ok: false, error: 'Database binding DB is not configured.' }, 500, PUBLIC_CORS_HEADERS);
  }

  const { results } = await env.DB.prepare(
    "SELECT route, stop_id, stop_name, behaviour, report_mode, occurred_at FROM reports WHERE status = 'approved' ORDER BY occurred_at DESC LIMIT 10000"
  ).all();

  const rows = results || [];
  const byRoute = {};
  const byStop = {};
  const byBehaviour = {};
  const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 }));
  const byDay = {};
  const byMode = { now: 0, later: 0 };

  for (const row of rows) {
    if (row.route) {
      byRoute[row.route] = (byRoute[row.route] || 0) + 1;
    }
    const stopKey = row.stop_id
      ? `id:${String(row.stop_id).trim()}`
      : row.stop_name
        ? `name:${row.stop_name.trim().toLowerCase()}`
        : '';
    if (stopKey) {
      const stopLabel = row.stop_id && row.stop_name && !row.stop_name.startsWith('Stop ')
        ? `Stop ${row.stop_id} · ${row.stop_name}`
        : row.stop_name || `Stop ${row.stop_id}`;
      if (!byStop[stopKey]) {
        byStop[stopKey] = { stop: stopLabel, count: 0 };
      } else if (stopLabel.includes(' · ') && !byStop[stopKey].stop.includes(' · ')) {
        byStop[stopKey].stop = stopLabel;
      }
      byStop[stopKey].count += 1;
    }
    byBehaviour[row.behaviour] = (byBehaviour[row.behaviour] || 0) + 1;
    if (row.report_mode === 'later') byMode.later += 1;
    else byMode.now += 1;

    const { hour, day } = getDublinHourAndDay(row.occurred_at);
    if (hour >= 0 && hour < 24) byHour[hour].count += 1;
    byDay[day] = (byDay[day] || 0) + 1;
  }

  const topRoutes = Object.entries(byRoute)
    .map(([route, count]) => ({ route, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);

  const topStops = Object.values(byStop)
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);

  const behaviours = Object.entries(BEHAVIOURS).map(([key, label]) => ({
    key,
    label,
    count: byBehaviour[key] || 0
  }));

  const days = Object.entries(byDay)
    .map(([day, count]) => ({ day, count }))
    .sort((a, b) => a.day.localeCompare(b.day))
    .slice(-30);

  return json(
    {
      ok: true,
      label: 'Community ghost-bus reports (not official NTA cancellation figures)',
      total_approved_reports: rows.length,
      by_mode: byMode,
      by_route: topRoutes,
      by_stop: topStops,
      by_behaviour: behaviours,
      by_hour_dublin: byHour,
      by_day: days
    },
    200,
    { 'Cache-Control': 'public, max-age=30', ...PUBLIC_CORS_HEADERS }
  );
}

async function handleAdminSummary(request, env) {
  const auth = isAdminAuthorized(request, env);
  if (!auth.ok) return json({ ok: false, error: 'Unauthorized' }, 401);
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

  return json({
    ok: true,
    total_reports: total,
    by_status: counts,
    stops_in_db: stopsCount,
    submissions_paused: String(env?.SUBMISSIONS_PAUSED || 'false').toLowerCase() === 'true',
    auto_approve: String(env?.AUTO_APPROVE ?? 'true').toLowerCase() === 'true'
  });
}

async function handleAdminList(request, env, url) {
  const auth = isAdminAuthorized(request, env);
  if (!auth.ok) return json({ ok: false, error: 'Unauthorized' }, 401);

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
  const auth = isAdminAuthorized(request, env);
  if (!auth.ok) return json({ ok: false, error: 'Unauthorized' }, 401);
  if (!env?.DB) return json({ ok: false, error: 'Database binding DB is not configured.' }, 500);

  await env.DB.prepare('DELETE FROM moderation_log WHERE report_id = ?').bind(id).run();
  const res = await env.DB.prepare('DELETE FROM reports WHERE id = ?').bind(id).run();
  if (!res?.meta?.changes) {
    return json({ ok: false, error: 'Report not found.' }, 404);
  }
  return json({ ok: true, id, deleted: true });
}

async function handleAdminExport(request, env, format) {
  const auth = isAdminAuthorized(request, env);
  if (!auth.ok) return json({ ok: false, error: 'Unauthorized' }, 401);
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
  const auth = isAdminAuthorized(request, env);
  if (!auth.ok) return json({ ok: false, error: 'Unauthorized' }, 401);

  const body = await request.json().catch(() => ({}));
  const actionMap = {
    approve: 'approved',
    reject: 'rejected',
    duplicate: 'duplicate'
  };
  const nextStatus = actionMap[body?.action];
  if (!nextStatus) {
    return json({ ok: false, error: 'action must be approve, reject, or duplicate.' }, 400);
  }

  const reason = String(body?.reason || '').slice(0, 200);
  const nowIso = new Date().toISOString();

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
    'GHOST route=14 stop="Ballinteer (Broadford Rd)" behaviour=disappeared direction="Northbound" time=2026-12-21T08:15:00Z note="Counted down to 1 min then vanished"',
    '',
    'Allowed behaviour values: disappeared | shown_never_came | never_came | drove_past_full',
    'Omit time= for a live "now" report; include ISO-8601 time= for an earlier incident.',
    '',
    '## Query public open data',
    `- GET ${origin}/api/stats`,
    `- GET ${origin}/api/reports?route=14&limit=50`,
    `- GET ${origin}/api/export.csv`,
    `- GET ${origin}/api/export.json`,
    `- GET ${origin}/api/stops/nearby?lat=53.2782&lon=-6.2564`,
    '',
    '## Evidence archive',
    'FOI source records: https://github.com/sumoward/dublin-ghost-buses',
    'App source code: https://github.com/sumoward/spot-ghost-buses'
  ].join('\n');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === 'OPTIONS' && (pathname === '/api/stats' || pathname === '/api/reports')) {
      return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, ...PUBLIC_CORS_HEADERS } });
    }

    if (pathname === '/dashboard' && request.method === 'GET' && env?.ASSETS) {
      const assetUrl = new URL(request.url);
      assetUrl.pathname = '/dashboard.html';
      const assetRes = await env.ASSETS.fetch(new Request(assetUrl, request));
      const headers = new Headers(assetRes.headers);
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
        if (!headers.has(k)) headers.set(k, v);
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
      if (env?.DB) {
        try {
          await env.DB.prepare('SELECT 1 AS ok').first();
          dbOk = true;
        } catch {
          dbOk = false;
        }
      }
      return json({
        ok: true,
        service: 'spot-ghost-buses',
        db_ok: dbOk,
        submissions_paused: String(env?.SUBMISSIONS_PAUSED || 'false').toLowerCase() === 'true',
        auto_approve: String(env?.AUTO_APPROVE ?? 'true').toLowerCase() === 'true',
        turnstile_site_key: env?.TURNSTILE_SITE_KEY || '',
        using_default_salt: !env?.IP_HASH_SALT,
        feed_version: FEED_VERSION
      });
    }

    if (pathname === '/api/routes' && request.method === 'GET') {
      return json(
        { ok: true, feed_version: FEED_VERSION, routes: DUBLIN_ROUTES },
        200,
        { 'Cache-Control': 'public, max-age=300' }
      );
    }

    if (pathname === '/api/stops/nearby' && request.method === 'GET') {
      const lat = Number(url.searchParams.get('lat'));
      const lon = Number(url.searchParams.get('lon'));
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        return json({ ok: false, error: 'Provide valid lat and lon query parameters.' }, 400);
      }
      const stops = await findNearbyStopsInDb(env, lat, lon, 5, 5000);
      return json({ ok: true, stops });
    }

    if (pathname === '/api/stops/search' && request.method === 'GET') {
      const q = url.searchParams.get('q') || '';
      const stops = await searchStopsInDb(env, q, 10);
      return json({ ok: true, stops });
    }

    if (pathname === '/api/reports' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== 'object') {
        return json({ ok: false, error: 'Invalid JSON body.' }, 400);
      }
      return handleCreateReport(request, env, body);
    }

    if (pathname === '/api/reports' && request.method === 'GET') {
      if (!env?.DB) return json({ ok: false, error: 'Database binding DB is not configured.' }, 500, PUBLIC_CORS_HEADERS);
      const data = await queryApprovedReports(env, url, 50, 200);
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
      return handleWithdrawReport(request, env, reportDeleteMatch[1]);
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
      return handleStats(env);
    }

    if (pathname === '/api/export.json' && request.method === 'GET') {
      if (!env?.DB) return json({ ok: false, error: 'Database binding DB is not configured.' }, 500);
      const data = await queryApprovedReports(env, url, 500, 5000);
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
      const data = await queryApprovedReports(env, url, 500, 5000);
      const csv = reportsToCsv(data.reports);
      return new Response(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="spot-ghost-buses-reports.csv"',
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

    if (pathname.startsWith('/api/')) {
      return json({ ok: false, error: 'Not found.' }, 404);
    }

    // Serve static PWA assets with security headers
    if (env?.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      const headers = new Headers(assetRes.headers);
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
        if (!headers.has(k)) headers.set(k, v);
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
  }
};
