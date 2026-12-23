import { describe, expect, it } from 'vitest';
import worker from '../src/worker.js';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

function createTestDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const migration of [
    '0001_init.sql',
    '0002_indexes.sql',
    '0004_report_cancellations.sql',
    '0005_report_cancellation_limits.sql',
    '0006_stops_search_indexes.sql',
    '0007_routes_upper_index.sql'
  ]) {
    db.exec(readFileSync(new URL(`../migrations/${migration}`, import.meta.url), 'utf8'));
  }

  function prepare(sql, binds = []) {
    const statement = db.prepare(sql);
    return {
      bind: (...args) => prepare(sql, args),
      first: async () => statement.get(...binds) ?? null,
      all: async () => ({ results: statement.all(...binds) }),
      run: async () => ({ meta: { changes: statement.run(...binds).changes } }),
      execute: () => statement.columns().length
        ? { results: statement.all(...binds) }
        : { meta: { changes: statement.run(...binds).changes } }
    };
  }

  function batch(statements) {
    db.exec('BEGIN');
    try {
      const results = statements.map(statement => statement.execute());
      db.exec('COMMIT');
      return results;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return { prepare, batch };
}

function makeEnv(overrides = {}) {
  return {
    DB: createTestDb(),
    AUTO_APPROVE: 'true',
    SUBMISSIONS_PAUSED: 'false',
    DEDUPE_WINDOW_MINUTES: '15',
    RATE_LIMIT_PER_HOUR: '20',
    IP_HASH_SALT: 'test-salt',
    ADMIN_TOKEN: 'secret-admin',
    ...overrides
  };
}

describe('Cloudflare Worker API', () => {
  it('limits new pending cancellations from one connection but permits an idempotent retry', async () => {
    const env = makeEnv({ RATE_LIMIT_PER_HOUR: '1' });
    const cancel = (id, token) => worker.fetch(new Request(`https://spotghostbuses.ie/api/reports/${id}?pending=1`, {
      method: 'DELETE', headers: { 'CF-Connecting-IP': '192.0.2.1', 'X-Device-Token': token }
    }), env);
    const first = '11111111-1111-4111-8111-111111111111';
    const second = '22222222-2222-4222-8222-222222222222';
    expect((await cancel(first, 'device-a')).status).toBe(200);
    const limited = await cancel(second, 'device-b');
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toBeTruthy();
    expect((await cancel(first, 'device-a')).status).toBe(200);
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM report_cancellations').first()).toEqual({ count: 1 });
  });

  it('honours pending Undo before a delayed submission reaches its database write', async () => {
    const env = makeEnv();
    const base = 'https://spotghostbuses.ie/api/reports';
    const id = '11111111-1111-4111-8111-111111111111';
    const device = 'delayed-submit-device';
    const batch = env.DB.batch;
    let releaseInsert;
    const canInsert = new Promise(resolve => { releaseInsert = resolve; });
    let insertReached;
    const waitingToInsert = new Promise(resolve => { insertReached = resolve; });
    env.DB.batch = async statements => {
      if (insertReached) {
        insertReached();
        insertReached = null;
        await canInsert;
      }
      return batch(statements);
    };
    const create = worker.fetch(new Request(base, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Device-Token': device },
      body: JSON.stringify({ client_id: id, route: '14', behaviour: 'disappeared' })
    }), env);
    await waitingToInsert;
    const cancel = await worker.fetch(new Request(`${base}/${id}?pending=1`, {
      method: 'DELETE', headers: { 'X-Device-Token': device }
    }), env);
    releaseInsert();
    const delayedResponse = await create;
    const published = await (await worker.fetch(new Request(base), env)).json();
    expect(published.reports).toEqual([]);
    expect(cancel.status).toBe(200);
    expect(delayedResponse.status).toBe(409);
  });

  it('returns structured validation errors rather than SQLite failures', async () => {
    const env = makeEnv();
    for (const path of ['/api/reports?limit=oops', '/api/export.csv?offset=1.5', '/api/export.json?from=2026-02-30',
      '/api/reports?behaviour=unknown', '/api/stops/nearby', '/api/stops/nearby?lat=91&lon=0']) {
      const res = await worker.fetch(new Request(`https://spotghostbuses.ie${path}`), env);
      expect(res.status, path).toBe(400);
      expect(await res.json()).toMatchObject({ ok: false });
    }
  });

  it('counts approved reports beyond a single page and exposes CSV pagination', async () => {
    const env = makeEnv();
    await env.DB.prepare(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<10001)
      INSERT INTO reports (id, created_at, occurred_at, report_mode, route, stop_name, behaviour, status, dedupe_key, ip_hash, device_token_hash)
      SELECT CAST(n AS TEXT), ?, ?, 'now', '14', '', 'disappeared', 'approved', '', '', '' FROM seq`)
      .bind(new Date().toISOString(), new Date().toISOString()).run();
    const stats = await (await worker.fetch(new Request('https://spotghostbuses.ie/api/stats'), env)).json();
    expect(stats.total_approved_reports).toBe(10001);
    expect(stats.by_route).toEqual([{ route: '14', count: 10001 }]);
    const csv = await worker.fetch(new Request('https://spotghostbuses.ie/api/export.csv?limit=1'), env);
    expect(csv.headers.get('X-Total-Count')).toBe('10001');
    expect(csv.headers.get('Link')).toContain('offset=1');
  });

  it('returns healthy status and llms.txt', async () => {
    const env = makeEnv();
    const health = await worker.fetch(new Request('https://spotghostbuses.ie/api/health'), env);
    expect(health.status).toBe(200);
    const body = await health.json();
    expect(body.ok).toBe(true);
    expect(body.db_ok).toBe(true);

    const llms = await worker.fetch(new Request('https://spotghostbuses.ie/llms.txt'), env);
    expect(llms.status).toBe(200);
    expect(await llms.text()).toContain('GHOST route=14');
  });

  it('creates report-now, flags duplicate within window, and allows undo', async () => {
    const env = makeEnv();

    const createReq = () =>
      new Request('https://spotghostbuses.ie/api/reports', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '203.0.113.10',
          'X-Device-Token': 'dev-1'
        },
        body: JSON.stringify({
          report_mode: 'now',
          route: '14',
          stop_name: 'Ballinteer (Broadford Rd)',
          behaviour: 'disappeared',
          lat: 53.27829,
          lon: -6.25641
        })
      });

    const first = await worker.fetch(createReq(), env);
    expect(first.status).toBe(201);
    const firstJson = await first.json();
    expect(firstJson.status).toBe('approved');
    expect(firstJson.report).not.toHaveProperty('lat_coarse');
    expect(await env.DB.prepare('SELECT lat_coarse, lon_coarse FROM reports WHERE id = ?').bind(firstJson.id).first())
      .toEqual({ lat_coarse: null, lon_coarse: null });
    await env.DB.prepare('UPDATE reports SET lat_coarse = ?, lon_coarse = ? WHERE id = ?')
      .bind(53.278, -6.256, firstJson.id).run();
    for (const path of ['/api/reports', '/api/export.json']) {
      const data = await (await worker.fetch(new Request(`https://spotghostbuses.ie${path}`), env)).json();
      expect(data.reports[0]).not.toHaveProperty('lat_coarse');
      expect(data.reports[0]).not.toHaveProperty('lon_coarse');
    }
    const csv = await (await worker.fetch(new Request('https://spotghostbuses.ie/api/export.csv'), env)).text();
    expect(csv).not.toMatch(/lat_coarse|lon_coarse|53\.278|-6\.256/);

    // Second identical submission from same device within 15 min is flagged duplicate (not double-counted)
    const dup = await worker.fetch(createReq(), env);
    expect(dup.status).toBe(201);
    const dupJson = await dup.json();
    expect(dupJson.status).toBe('duplicate');

    const statsBeforeUndo = await (await worker.fetch(new Request('https://spotghostbuses.ie/api/stats'), env)).json();
    expect(statsBeforeUndo.total_approved_reports).toBe(1);

    // Another device on the same shared IP cannot withdraw the first report
    const hijack = await worker.fetch(
      new Request(`https://spotghostbuses.ie/api/reports/${firstJson.id}`, {
        method: 'DELETE',
        headers: { 'X-Device-Token': 'dev-other', 'CF-Connecting-IP': '203.0.113.10' }
      }),
      env
    );
    expect(hijack.status).toBe(403);

    // Undo withdraws the first report from the original device
    const undo = await worker.fetch(
      new Request(`https://spotghostbuses.ie/api/reports/${firstJson.id}`, {
        method: 'DELETE',
        headers: { 'X-Device-Token': 'dev-1', 'CF-Connecting-IP': '203.0.113.10' }
      }),
      env
    );
    expect(undo.status).toBe(200);

    const statsAfterUndo = await (await worker.fetch(new Request('https://spotghostbuses.ie/api/stats'), env)).json();
    expect(statsAfterUndo.total_approved_reports).toBe(0);
  });

  it('routes reports with links to manual moderation and lets admin approve', async () => {
    const env = makeEnv();
    const res = await worker.fetch(
      new Request('https://spotghostbuses.ie/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          report_mode: 'later',
          occurred_at: new Date(Date.now() - 3600_000).toISOString(),
          route: '15',
          stop_name: 'Rathmines',
          behaviour: 'never_came',
          note: 'See https://example.com'
        })
      }),
      env
    );
    const created = await res.json();
    expect(created.status).toBe('pending');

    // Unauthenticated admin request and spoofed CF-Access header are both rejected
    const unauth = await worker.fetch(new Request('https://spotghostbuses.ie/api/admin/reports?status=pending'), env);
    expect(unauth.status).toBe(401);
    const spoofed = await worker.fetch(
      new Request('https://spotghostbuses.ie/api/admin/reports?status=pending', {
        headers: { 'Cf-Access-Authenticated-User-Email': 'attacker@example.com' }
      }),
      env
    );
    expect(spoofed.status).toBe(401);

    // Admin approves
    const approve = await worker.fetch(
      new Request(`https://spotghostbuses.ie/api/admin/reports/${created.id}/moderate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-admin' },
        body: JSON.stringify({ action: 'approve', reason: 'Verified' })
      }),
      env
    );
    expect(approve.status).toBe(200);

    // Admin summary & full export work with token and reject without token
    expect((await worker.fetch(new Request('https://spotghostbuses.ie/api/admin/summary'), env)).status).toBe(401);
    const sumRes = await worker.fetch(
      new Request('https://spotghostbuses.ie/api/admin/summary', { headers: { Authorization: 'Bearer secret-admin' } }),
      env
    );
    expect(sumRes.status).toBe(200);
    const sumJson = await sumRes.json();
    expect(sumJson.by_status.approved).toBe(1);

    const adminCsv = await worker.fetch(
      new Request('https://spotghostbuses.ie/api/admin/export.csv', { headers: { Authorization: 'Bearer secret-admin' } }),
      env
    );
    expect(adminCsv.status).toBe(200);
    expect(await adminCsv.text()).toContain(',approved');

    const csvRes = await worker.fetch(new Request('https://spotghostbuses.ie/api/export.csv'), env);
    expect(csvRes.status).toBe(200);
    expect(await csvRes.text()).toContain('Rathmines');

    // Admin delete removes test report
    const delRes = await worker.fetch(
      new Request(`https://spotghostbuses.ie/api/admin/reports/${created.id}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer secret-admin' }
      }),
      env
    );
    expect(delRes.status).toBe(200);
    const afterDel = await (
      await worker.fetch(
        new Request('https://spotghostbuses.ie/api/admin/summary', { headers: { Authorization: 'Bearer secret-admin' } }),
        env
      )
    ).json();
    expect(afterDel.total_reports).toBe(0);
  });

  it('accepts agent one-line submissions and enforces kill-switch and rate limits', async () => {
    const env = makeEnv({ RATE_LIMIT_PER_HOUR: '2' });

    const agentRes = await worker.fetch(
      new Request('https://spotghostbuses.ie/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', 'CF-Connecting-IP': '198.51.100.5' },
        body: 'GHOST route=145 stop="Heuston Station" behaviour=shown_never_came'
      }),
      env
    );
    expect(agentRes.status).toBe(201);

    const second = await worker.fetch(
      new Request('https://spotghostbuses.ie/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', 'CF-Connecting-IP': '198.51.100.5' },
        body: 'GHOST route=27 stop="Eden Quay" behaviour=never_came'
      }),
      env
    );
    expect(second.status).toBe(201);

    // 3rd request hits rate limit of 2/hr
    const limited = await worker.fetch(
      new Request('https://spotghostbuses.ie/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', 'CF-Connecting-IP': '198.51.100.5' },
        body: 'GHOST route=16 stop="Ballinteer" behaviour=disappeared'
      }),
      env
    );
    expect(limited.status).toBe(429);

    // Kill-switch pauses submissions
    const pausedEnv = makeEnv({ SUBMISSIONS_PAUSED: 'true' });
    const paused = await worker.fetch(
      new Request('https://spotghostbuses.ie/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ route: '14', stop_name: 'Dundrum', behaviour: 'disappeared' })
      }),
      pausedEnv
    );
    expect(paused.status).toBe(503);
  });

  it('supports idempotent outbox retries and distinct earlier incidents', async () => {
    const env = makeEnv();
    const clientUuid = '11111111-1111-4111-8111-111111111111';

    const retryBody = JSON.stringify({
      client_id: clientUuid,
      report_mode: 'now',
      route: '14',
      stop_name: 'Dundrum Main St (Town Centre)',
      behaviour: 'disappeared'
    });

    const first = await worker.fetch(
      new Request('https://spotghostbuses.ie/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Device-Token': 'dev-retry' },
        body: retryBody
      }),
      env
    );
    expect(first.status).toBe(201);

    const retry = await worker.fetch(
      new Request('https://spotghostbuses.ie/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Device-Token': 'dev-retry' },
        body: retryBody
      }),
      { ...env, SUBMISSIONS_PAUSED: 'true', TURNSTILE_SECRET_KEY: 'test-secret', RATE_LIMIT_PER_HOUR: '1' }
    );
    expect(retry.status).toBe(200);
    const retryJson = await retry.json();
    expect(retryJson.id).toBe(clientUuid);
    expect(retryJson.idempotent).toBe(true);
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM moderation_log WHERE report_id = ?').bind(clientUuid).first())
      .toEqual({ count: 1 });

    // Two distinct earlier incidents for the same route/stop/behaviour are both approved
    const morning = await worker.fetch(
      new Request('https://spotghostbuses.ie/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Device-Token': 'dev-later' },
        body: JSON.stringify({
          report_mode: 'later',
          occurred_at: new Date(Date.now() - 8 * 3600_000).toISOString(),
          route: '14',
          stop_name: 'Ballinteer (Broadford Rd)',
          behaviour: 'disappeared'
        })
      }),
      env
    );
    const evening = await worker.fetch(
      new Request('https://spotghostbuses.ie/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Device-Token': 'dev-later' },
        body: JSON.stringify({
          report_mode: 'later',
          occurred_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
          route: '14',
          stop_name: 'Ballinteer (Broadford Rd)',
          behaviour: 'disappeared'
        })
      }),
      env
    );
    expect((await morning.json()).status).toBe('approved');
    expect((await evening.json()).status).toBe('approved');
  });

  it('enriches numeric stop_id with catalog stop_name, sets stats cache header, and handles /api/agent when Turnstile is enabled', async () => {
    const env = makeEnv({
      TURNSTILE_SECRET_KEY: 'turnstile-secret',
      AGENT_RATE_LIMIT_PER_HOUR: '1',
      AGENT_API_KEY: 'trusted-agent-key'
    });

    // Unverified /api/agent post without Turnstile token is accepted into pending queue under stricter rate limit
    const agentPending = await worker.fetch(
      new Request('https://spotghostbuses.com/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', 'CF-Connecting-IP': '198.51.100.77' },
        body: 'GHOST route=14 stop="2825" behaviour=disappeared'
      }),
      env
    );
    expect(agentPending.status).toBe(201);
    const pendingJson = await agentPending.json();
    expect(pendingJson.status).toBe('pending');
    expect(pendingJson.report.stop_name).toBe('Ballinteer (Broadford Rd)');

    // Second unverified /api/agent post from same IP hits stricter AGENT_RATE_LIMIT_PER_HOUR=1
    const agentRateLimited = await worker.fetch(
      new Request('https://spotghostbuses.com/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', 'CF-Connecting-IP': '198.51.100.77' },
        body: 'GHOST route=15 stop="1019" behaviour=never_came'
      }),
      env
    );
    expect(agentRateLimited.status).toBe(429);

    // Trusted AGENT_API_KEY bypasses Turnstile and auto-approves
    const agentTrusted = await worker.fetch(
      new Request('https://spotghostbuses.com/api/agent', {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain',
          Authorization: 'Bearer trusted-agent-key',
          'CF-Connecting-IP': '198.51.100.78'
        },
        body: 'GHOST route=14 stop="2829" behaviour=disappeared'
      }),
      env
    );
    expect(agentTrusted.status).toBe(201);
    const trustedJson = await agentTrusted.json();
    expect(trustedJson.status).toBe('approved');
    expect(trustedJson.report.stop_name).toBe('Dundrum Main St (Town Centre)');

    // Stats response includes short public cache header
    const statsRes = await worker.fetch(new Request('https://spotghostbuses.com/api/stats'), env);
    expect(statsRes.status).toBe(200);
    expect(statsRes.headers.get('Cache-Control')).toContain('max-age=30');

    // Health reports using_default_salt flag
    const defaultSaltHealth = await (
      await worker.fetch(new Request('https://spotghostbuses.com/api/health'), makeEnv({ IP_HASH_SALT: '' }))
    ).json();
    expect(defaultSaltHealth.using_default_salt).toBe(true);
  });

  it('enforces the canonical D1 stops table when populated and rejects invalid routes/stops', async () => {
    const env = makeEnv();
    await env.DB.prepare(
      `INSERT INTO stops (stop_id, stop_code, stop_name, lat, lon, routes_hint, feed_version)
       VALUES ('8250DB002825', '2825', 'Ballinteer (Broadford Rd)', 53.2782, -6.2564, '14,16', 'test-gtfs')`
    ).run();

    // Rejects non-canonical stop code and bogus route
    const badRoute = await worker.fetch(
      new Request('https://spotghostbuses.com/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ route: 'Null', stop_name: '2825', behaviour: 'disappeared' })
      }),
      env
    );
    expect(badRoute.status).toBe(400);

    const badStop = await worker.fetch(
      new Request('https://spotghostbuses.com/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ route: '14', stop_name: '999999', behaviour: 'disappeared' })
      }),
      env
    );
    expect(badStop.status).toBe(400);

    const longJunkStop = await worker.fetch(
      new Request('https://spotghostbuses.com/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ route: '14', stop_name: '5586666553', behaviour: 'disappeared' })
      }),
      env
    );
    expect(longJunkStop.status).toBe(400);

    // Accepts canonical stop code and enriches canonical stop name
    const good = await worker.fetch(
      new Request('https://spotghostbuses.com/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ route: '14', stop_name: '2825', behaviour: 'disappeared' })
      }),
      env
    );
    expect(good.status).toBe(201);
    const goodJson = await good.json();
    expect(goodJson.report.stop_id).toBe('2825');
    expect(goodJson.report.stop_name).toBe('Ballinteer (Broadford Rd)');

    // Route-filtered canonical stop search
    const byRoute = await (
      await worker.fetch(new Request('https://spotghostbuses.com/api/stops/search?route=14&limit=20'), env)
    ).json();
    expect(byRoute.ok).toBe(true);
    expect(byRoute.stops.length).toBe(1);
    expect(byRoute.stops[0].stop_code).toBe('2825');

    // Enforces canonical D1 routes table when populated
    await env.DB.prepare(
      `INSERT INTO routes (route_short_name, route_long_name, feed_version)
       VALUES ('14', 'Dundrum - Beaumont', 'test-gtfs')`
    ).run();
    const nonCanonicalRoute = await worker.fetch(
      new Request('https://spotghostbuses.com/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ route: '999Z', stop_name: '2825', behaviour: 'disappeared' })
      }),
      env
    );
    expect(nonCanonicalRoute.status).toBe(400);
  });

  it('enforces per-device burst cap even across rotating IPs', async () => {
    const env = makeEnv({ RATE_LIMIT_PER_HOUR: '20', DEVICE_BURST_LIMIT: '2', DEVICE_BURST_WINDOW_MINUTES: '10' });
    const send = (ip, route) =>
      worker.fetch(
        new Request('https://spotghostbuses.com/api/reports', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'CF-Connecting-IP': ip,
            'X-Device-Token': 'burst-device-1'
          },
          body: JSON.stringify({ route, stop_name: 'Dundrum', behaviour: 'disappeared' })
        }),
        env
      );
    expect((await send('198.51.100.1', '14')).status).toBe(201);
    expect((await send('198.51.100.2', '15')).status).toBe(201);
    const burstBlocked = await send('198.51.100.3', '16');
    expect(burstBlocked.status).toBe(429);
  });

  it('filters /api/stats by route, validates route param, and serves /api/stops/catalogue, /privacy, and dynamic health feed_version', async () => {
    const env = makeEnv({
      ASSETS: {
        fetch: async (req) => new Response(`asset:${new URL(req.url).pathname}`, { status: 200, headers: { 'Content-Type': 'text/html' } })
      }
    });

    await worker.fetch(new Request('https://spotghostbuses.com/api/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.10' },
      body: JSON.stringify({ route: '14', stop_name: 'Dundrum', behaviour: 'disappeared' })
    }), env);
    await worker.fetch(new Request('https://spotghostbuses.com/api/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.11' },
      body: JSON.stringify({ route: '15', stop_name: 'Rathmines', behaviour: 'never_came' })
    }), env);

    const filteredRes = await worker.fetch(new Request('https://spotghostbuses.com/api/stats?route=14'), env);
    expect(filteredRes.status).toBe(200);
    const filteredJson = await filteredRes.json();
    expect(filteredJson.route_filter).toBe('14');
    expect(filteredJson.total_approved_reports).toBe(1);
    expect(filteredJson.by_stop).toEqual([{ stop: 'Dundrum', count: 1 }]);
    expect(filteredJson.by_route.length).toBe(2);

    const invalidRouteRes = await worker.fetch(new Request('https://spotghostbuses.com/api/stats?route=bad!route!'), env);
    expect(invalidRouteRes.status).toBe(400);

    // Stops catalogue fallback when DB has no stops
    const seedCatRes = await worker.fetch(new Request('https://spotghostbuses.com/api/stops/catalogue'), env);
    expect(seedCatRes.status).toBe(200);
    expect(seedCatRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const seedCat = await seedCatRes.json();
    expect(seedCat.ok).toBe(true);
    expect(seedCat.stops.length).toBeGreaterThan(0);

    // Populated stops catalogue + health feed_version
    await env.DB.prepare(
      `INSERT INTO stops (stop_id, stop_code, stop_name, lat, lon, routes_hint, feed_version)
       VALUES ('8220DB002825', '2825', 'Ballinteer (Broadford Rd)', 53.2797, -6.2564, '14,16', 'tfi-2026-12')`
    ).run();
    const dbCat = await (await worker.fetch(new Request('https://spotghostbuses.com/api/stops/catalogue'), makeEnv({ DB: env.DB }))).json();
    expect(dbCat.feed_version).toBe('tfi-2026-12');
    expect(dbCat.stops[0].stop_code).toBe('2825');
    expect(dbCat.stops[0].routes).toEqual(['14', '16']);

    const healthJson = await (await worker.fetch(new Request('https://spotghostbuses.com/api/health'), env)).json();
    expect(healthJson.feed_version).toBe('tfi-2026-12');

    // /privacy serves privacy.html via ASSETS
    const privacyRes = await worker.fetch(new Request('https://spotghostbuses.com/privacy'), env);
    expect(privacyRes.status).toBe(200);
    expect(await privacyRes.text()).toBe('asset:/privacy.html');
  });
});
