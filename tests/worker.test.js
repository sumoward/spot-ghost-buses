import { describe, expect, it } from 'vitest';
import worker from '../src/worker.js';

/**
 * Lightweight in-memory D1 mock supporting the SQL queries used by src/worker.js.
 */
function createMockDb() {
  const reports = [];
  const moderationLog = [];

  function prepare(sql) {
    return {
      _binds: [],
      bind(...args) {
        this._binds = args;
        return this;
      },
      async first() {
        const res = await this.all();
        return res.results[0] ?? null;
      },
      async all() {
        const q = sql.replace(/\s+/g, ' ').trim();

        if (q === 'SELECT 1 AS ok') {
          return { results: [{ ok: 1 }] };
        }
        if (q.startsWith('SELECT stop_id, stop_code')) {
          return { results: [] };
        }
        if (q.startsWith('SELECT COUNT(*) AS cnt FROM reports WHERE ip_hash = ? AND created_at >= ?')) {
          const [ipHash, since] = this._binds;
          const cnt = reports.filter((r) => r.ip_hash === ipHash && r.created_at >= since).length;
          return { results: [{ cnt }] };
        }
        if (q.startsWith("SELECT id FROM reports WHERE dedupe_key = ? AND occurred_at >= ? AND occurred_at <= ? AND status IN ('approved', 'pending')")) {
          const [key, fromIso, toIso] = this._binds;
          const hit = reports.find(
            (r) =>
              r.dedupe_key === key &&
              r.occurred_at >= fromIso &&
              r.occurred_at <= toIso &&
              (r.status === 'approved' || r.status === 'pending')
          );
          return { results: hit ? [{ id: hit.id }] : [] };
        }
        if (q.startsWith('SELECT id, created_at, occurred_at, report_mode, route, stop_id, stop_name,')) {
          const [id] = this._binds;
          const hit = reports.find((r) => r.id === id);
          return { results: hit ? [hit] : [] };
        }
        if (q.startsWith('SELECT id, created_at, device_token_hash, ip_hash, status FROM reports WHERE id = ?')) {
          const [id] = this._binds;
          const hit = reports.find((r) => r.id === id);
          return { results: hit ? [hit] : [] };
        }
        if (q.startsWith("SELECT route, stop_id, stop_name, behaviour, report_mode, occurred_at FROM reports WHERE status = 'approved'")) {
          return {
            results: reports
              .filter((r) => r.status === 'approved')
              .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
          };
        }
        if (q === 'SELECT status, COUNT(*) AS cnt FROM reports GROUP BY status') {
          const map = {};
          for (const r of reports) map[r.status] = (map[r.status] || 0) + 1;
          return { results: Object.entries(map).map(([status, cnt]) => ({ status, cnt })) };
        }
        if (q === 'SELECT COUNT(*) AS cnt FROM stops') {
          return { results: [{ cnt: 0 }] };
        }
        if (q.startsWith('SELECT id, occurred_at, created_at, report_mode, route, stop_id, stop_name, direction, behaviour, note, lat_coarse, lon_coarse, source, status FROM reports ORDER BY occurred_at DESC')) {
          return { results: [...reports].sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)) };
        }
        if (q.includes('FROM reports') && q.includes('ORDER BY created_at DESC LIMIT 200')) {
          let rows = [...reports];
          let idx = 0;
          if (q.includes('status = ?')) {
            const st = this._binds[idx++];
            rows = rows.filter((r) => r.status === st);
          }
          if (q.includes('route = ?')) {
            const rt = this._binds[idx++];
            rows = rows.filter((r) => r.route === rt);
          }
          return { results: rows.sort((a, b) => b.created_at.localeCompare(a.created_at)) };
        }
        if (q.startsWith('SELECT COUNT(*) AS total FROM reports WHERE')) {
          const filtered = filterApproved(q, this._binds, reports);
          return { results: [{ total: filtered.length }] };
        }
        if (q.startsWith('SELECT id, occurred_at, created_at, report_mode, route')) {
          const limit = this._binds[this._binds.length - 2];
          const offset = this._binds[this._binds.length - 1];
          const filterBinds = this._binds.slice(0, -2);
          const filtered = filterApproved(q, filterBinds, reports).sort((a, b) =>
            b.occurred_at.localeCompare(a.occurred_at)
          );
          return { results: filtered.slice(offset, offset + limit) };
        }

        throw new Error(`Unhandled mock query: ${q}`);
      },
      async run() {
        const q = sql.replace(/\s+/g, ' ').trim();
        if (q.startsWith('INSERT INTO reports')) {
          const [
            id,
            created_at,
            occurred_at,
            report_mode,
            route,
            stop_id,
            stop_name,
            direction,
            behaviour,
            note,
            lat_coarse,
            lon_coarse,
            source,
            status,
            dedupe_key,
            ip_hash,
            device_token_hash
          ] = this._binds;
          reports.push({
            id,
            created_at,
            occurred_at,
            report_mode,
            route,
            stop_id,
            stop_name,
            direction,
            behaviour,
            note,
            lat_coarse,
            lon_coarse,
            source,
            status,
            dedupe_key,
            ip_hash,
            device_token_hash
          });
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('INSERT INTO moderation_log')) {
          moderationLog.push(this._binds);
          return { meta: { changes: 1 } };
        }
        if (q.startsWith("UPDATE reports SET status = 'withdrawn' WHERE id = ?")) {
          const [id] = this._binds;
          const hit = reports.find((r) => r.id === id);
          if (!hit) return { meta: { changes: 0 } };
          hit.status = 'withdrawn';
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('UPDATE reports SET status = ? WHERE id = ?')) {
          const [status, id] = this._binds;
          const hit = reports.find((r) => r.id === id);
          if (!hit) return { meta: { changes: 0 } };
          hit.status = status;
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('DELETE FROM moderation_log WHERE report_id = ?')) {
          const [id] = this._binds;
          for (let i = moderationLog.length - 1; i >= 0; i--) {
            if (moderationLog[i][0] === id) moderationLog.splice(i, 1);
          }
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('DELETE FROM reports WHERE id = ?')) {
          const [id] = this._binds;
          const idx = reports.findIndex((r) => r.id === id);
          if (idx === -1) return { meta: { changes: 0 } };
          reports.splice(idx, 1);
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('DELETE FROM moderation_log WHERE report_id IN')) {
          const [cutoff] = this._binds;
          const expiredIds = new Set(
            reports.filter((r) => r.status !== 'approved' && r.created_at < cutoff).map((r) => r.id)
          );
          let removed = 0;
          for (let i = moderationLog.length - 1; i >= 0; i--) {
            if (expiredIds.has(moderationLog[i][0])) {
              moderationLog.splice(i, 1);
              removed++;
            }
          }
          return { meta: { changes: removed } };
        }
        if (q.startsWith('DELETE FROM reports WHERE status IN')) {
          const [cutoff] = this._binds;
          let removed = 0;
          for (let i = reports.length - 1; i >= 0; i--) {
            if (reports[i].status !== 'approved' && reports[i].created_at < cutoff) {
              reports.splice(i, 1);
              removed++;
            }
          }
          return { meta: { changes: removed } };
        }
        throw new Error(`Unhandled mock run: ${q}`);
      }
    };
  }

  return { prepare, _reports: reports, _moderationLog: moderationLog };
}

function filterApproved(q, binds, reports) {
  let rows = reports.filter((r) => r.status === 'approved');
  let i = 0;
  if (q.includes('route = ?')) {
    const val = binds[i++];
    rows = rows.filter((r) => r.route === val);
  }
  if (q.includes('behaviour = ?')) {
    const val = binds[i++];
    rows = rows.filter((r) => r.behaviour === val);
  }
  if (q.includes('occurred_at >= ?')) {
    const val = binds[i++];
    rows = rows.filter((r) => r.occurred_at >= val);
  }
  if (q.includes('occurred_at <= ?')) {
    const val = binds[i++];
    rows = rows.filter((r) => r.occurred_at <= val);
  }
  return rows;
}

function makeEnv(overrides = {}) {
  return {
    DB: createMockDb(),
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
    expect(firstJson.report.lat_coarse).toBe(53.278);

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
      env
    );
    expect(retry.status).toBe(200);
    const retryJson = await retry.json();
    expect(retryJson.id).toBe(clientUuid);
    expect(retryJson.idempotent).toBe(true);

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
});
