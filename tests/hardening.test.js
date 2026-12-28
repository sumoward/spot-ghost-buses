import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/worker.js';
import { addressBucket } from '../src/lib/security.js';

const ORIGIN = 'https://spotghostbuses.com';

function createDb(skip = []) {
  const db = new DatabaseSync(':memory:');
  const dir = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(dir).sort()) {
    // Skip data-only GTFS imports: thousands of route/stop rows, no schema,
    // and re-applying them for every test env times the suite out.
    if (!skip.includes(file) && !/^\d+_gtfs_.*\.sql$/.test(file)) {
      db.exec(readFileSync(new URL(file, dir), 'utf8'));
    }
  }
  const prepare = (sql, binds = []) => {
    const st = db.prepare(sql);
    const run = () => ({ meta: { changes: st.run(...binds).changes } });
    return {
      bind: (...args) => prepare(sql, args),
      first: async () => st.get(...binds) ?? null,
      all: async () => ({ results: st.all(...binds) }),
      run: async () => run(),
      execute: () => (st.columns().length ? { results: st.all(...binds) } : run())
    };
  };
  return { raw: db, prepare, batch: async (list) => list.map((s) => s.execute()) };
}

const makeEnv = (extra = {}) => ({
  DB: createDb(), AUTO_APPROVE: 'true', IP_HASH_SALT: 'salt', ADMIN_TOKEN: 'admin', ...extra
});

async function report(env, { ip = '192.0.2.1', device = 'd', ...body } = {}) {
  const res = await worker.fetch(new Request(`${ORIGIN}/api/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, 'X-Device-Token': device },
    body: JSON.stringify({ route: '14', behaviour: 'disappeared', ...body })
  }), env);
  return { http: res.status, ...(await res.json()) };
}

const admin = (env, headers = {}, ip = '192.0.2.1') => worker.fetch(
  new Request(`${ORIGIN}/api/admin/summary`, { headers: { 'CF-Connecting-IP': ip, ...headers } }), env);

afterEach(() => vi.unstubAllGlobals());

describe('address buckets', () => {
  it('groups IPv6 by /64 and leaves IPv4 alone', () => {
    expect(addressBucket('192.0.2.7')).toBe('192.0.2.7');
    expect(addressBucket('::ffff:192.0.2.7')).toBe('192.0.2.7');
    expect(addressBucket('2001:db8::1')).toBe(addressBucket('2001:0DB8:0:0:ffff::2'));
    expect(addressBucket('2001:db8:0:1::1')).not.toBe(addressBucket('2001:db8::1'));
  });
});

describe('report abuse controls', () => {
  it('rate limits one IPv6 network that rotates addresses and device tokens', async () => {
    const env = makeEnv();
    const results = [];
    for (let i = 0; i < 60; i++) results.push(await report(env, { ip: `2001:db8::${i.toString(16)}`, device: `d${i}` }));
    expect(results.filter((r) => r.http === 201)).toHaveLength(20);
    expect(results.filter((r) => r.status === 'approved')).toHaveLength(3);
  });

  it('publishes a few matching reports from a shared address, then holds the rest', async () => {
    const env = makeEnv();
    const statuses = [];
    for (let i = 0; i < 5; i++) statuses.push((await report(env, { device: `p${i}` })).status);
    expect(statuses).toEqual(['approved', 'approved', 'approved', 'pending', 'pending']);
    expect((await report(env, { device: 'x', route: '15' })).status).toBe('approved');
  });

  it('holds notes and typed directions but not listed directions', async () => {
    const env = makeEnv();
    expect((await report(env, { note: 'Named person, 0871234567' })).status).toBe('pending');
    expect((await report(env, { device: 'b', direction: 'driver was J. Example' })).status).toBe('pending');
    expect((await report(env, { device: 'c', direction: 'Northbound (City / Beaumont)' })).status).toBe('approved');
    const publicCsv = await (await worker.fetch(new Request(`${ORIGIN}/api/export.csv`), env)).text();
    expect(publicCsv).not.toMatch(/0871234567|Example/);
  });
});

describe('Turnstile rollout', () => {
  it('advertises the site key only when the check is enforced', async () => {
    const health = async (extra) =>
      (await worker.fetch(new Request(`${ORIGIN}/api/health`), makeEnv({ TURNSTILE_SITE_KEY: 'site', ...extra }))).json();
    expect((await health()).turnstile_site_key).toBe('');
    expect((await health({ TURNSTILE_SECRET_KEY: 'secret' })).turnstile_site_key).toBe('site');
  });

  it('accepts every configured hostname and rejects others', async () => {
    const env = makeEnv({
      TURNSTILE_SECRET_KEY: 'secret', TURNSTILE_ACTION: 'report',
      TURNSTILE_HOSTNAME: 'spotghostbuses.com,www.spotghostbuses.com'
    });
    let hostname;
    vi.stubGlobal('fetch', async () => Response.json({ success: true, action: 'report', hostname }));
    hostname = 'www.spotghostbuses.com';
    expect((await report(env, { turnstile_token: 't' })).http).toBe(201);
    hostname = 'evil.example';
    expect((await report(env, { device: 'e', turnstile_token: 't' })).http).toBe(403);
    expect((await report(env, { device: 'n' })).http).toBe(403);
  });
});

describe('admin sign-in', () => {
  it('blocks a connection after repeated wrong tokens without affecting others', async () => {
    const env = makeEnv({ ADMIN_MAX_FAILURES: '3' });
    for (let i = 0; i < 3; i++) expect((await admin(env, { Authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await admin(env, { Authorization: 'Bearer admin' })).status).toBe(429);
    expect((await admin(env, { Authorization: 'Bearer admin' }, '192.0.2.99')).status).toBe(200);
  });

  it('still works before migration 0009 is applied', async () => {
    const env = makeEnv({ DB: createDb(['0009_admin_auth_failures.sql']) });
    expect((await admin(env, { Authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await admin(env, { Authorization: 'Bearer admin' })).status).toBe(200);
  });

  it('accepts a correctly signed Access token alone (PIN-only), not just the email header or bearer token', async () => {
    const enc = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
    const makeKeys = () => crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    const keys = await makeKeys();
    const other = await makeKeys();
    const jwk = { ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'k1' };
    vi.stubGlobal('fetch', async (url) => {
      expect(String(url)).toBe('https://team.cloudflareaccess.com/cdn-cgi/access/certs');
      return Response.json({ keys: [jwk] });
    });
    const sign = async (claims = {}, key = keys.privateKey) => {
      const body = `${enc({ alg: 'RS256', kid: 'k1' })}.${enc({
        iss: 'https://team.cloudflareaccess.com', aud: ['aud1'], email: 'brian@example.com',
        exp: Math.floor(Date.now() / 1000) + 60, ...claims
      })}`;
      const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(body));
      return `${body}.${Buffer.from(sig).toString('base64url')}`;
    };
    const env = makeEnv({
      REQUIRE_ACCESS_IDENTITY: 'true', ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com', ACCESS_AUD: 'aud1', ADMIN_MAX_FAILURES: '99'
    });
    const withJwt = async (jwt, token = 'admin') =>
      (await admin(env, { Authorization: `Bearer ${token}`, ...(jwt ? { 'Cf-Access-Jwt-Assertion': jwt } : {}) })).status;

    expect((await admin(env, { Authorization: 'Bearer admin', 'Cf-Access-Authenticated-User-Email': 'forged@x' })).status).toBe(401);
    // PIN-only: a valid signed assertion with no bearer token authorizes.
    expect((await admin(env, { 'Cf-Access-Jwt-Assertion': await sign() })).status).toBe(200);
    // A correct token on its own is not enough in Access mode.
    expect((await admin(env, { Authorization: 'Bearer admin' })).status).toBe(401);
    expect(await withJwt(await sign())).toBe(200);
    expect(await withJwt(await sign(), 'wrong')).toBe(401);
    expect(await withJwt(await sign({}, other.privateKey))).toBe(401);
    expect(await withJwt(await sign({ aud: ['other'] }))).toBe(401);
    expect(await withJwt(await sign({ exp: 1 }))).toBe(401);
    const unconfigured = makeEnv({ REQUIRE_ACCESS_IDENTITY: 'true' });
    expect((await admin(unconfigured, { Authorization: 'Bearer admin', 'Cf-Access-Jwt-Assertion': await sign() })).status).toBe(401);
    expect((await admin(unconfigured, { 'Cf-Access-Jwt-Assertion': await sign() })).status).toBe(401);
    // State-changing PIN-only calls need the custom CSRF header.
    const del = (headers) => worker.fetch(new Request(`${ORIGIN}/api/admin/reports/12345678`, {
      method: 'DELETE', headers: { 'CF-Connecting-IP': '192.0.2.1', ...headers }
    }), env);
    expect((await del({ 'Cf-Access-Jwt-Assertion': await sign() })).status).toBe(403);
    expect((await del({ 'Cf-Access-Jwt-Assertion': await sign(), 'X-Admin-Request': '1' })).status).toBe(404);
    // A missing ADMIN_TOKEN secret must not lock out a valid Access sign-in.
    const noTokenSecret = makeEnv({
      REQUIRE_ACCESS_IDENTITY: 'true', ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com', ACCESS_AUD: 'aud1',
      ADMIN_TOKEN: '', ADMIN_MAX_FAILURES: '99'
    });
    expect((await admin(noTokenSecret, { 'Cf-Access-Jwt-Assertion': await sign() })).status).toBe(200);
  });
});

it('retention removes hashes from old published reports and deletes old bug reports', async () => {
  const env = makeEnv();
  const { id } = await report(env);
  const recent = await report(env, { route: '15' });
  const raw = env.DB.raw;
  raw.prepare('UPDATE reports SET created_at = ? WHERE id = ?').run(new Date(Date.now() - 31 * 86400000).toISOString(), id);
  raw.exec("INSERT INTO bug_reports (id, created_at, message, contact, ip_hash) VALUES ('old', '2020-01-01', 'm', 'a@b.c', 'h')");
  raw.exec("INSERT INTO admin_auth_failures VALUES ('h', '2020-01-01')");
  await worker.scheduled({}, env);
  const row = (key) => raw.prepare('SELECT status, ip_hash, device_token_hash, dedupe_key FROM reports WHERE id = ?').get(key);
  expect({ ...row(id) }).toEqual({ status: 'approved', ip_hash: '', device_token_hash: '', dedupe_key: '' });
  expect(row(recent.id).ip_hash).not.toBe('');
  expect(raw.prepare('SELECT (SELECT COUNT(*) FROM bug_reports) + (SELECT COUNT(*) FROM admin_auth_failures) AS n').get().n).toBe(0);
});

it('health flags an ageing feed', async () => {
  const env = makeEnv();
  const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const health = async (version) => {
    env.DB.raw.prepare('INSERT OR REPLACE INTO routes VALUES (?, ?, ?, ?)').run('14', '', 'Dublin Bus', version);
    return (await worker.fetch(new Request(`${ORIGIN}/api/health`), env)).json();
  };
  expect(await health(`tfi-gtfs-${day(10)}`)).toMatchObject({ feed_age_days: 10, feed_stale: false });
  expect(await health(`tfi-gtfs-${day(46)}`)).toMatchObject({ feed_age_days: 46, feed_stale: true });
});

it('GTFS import keeps in-area routes, prefers Dublin Bus and removes retired rows', () => {
  const dir = mkdtempSync(join(tmpdir(), 'spot-gtfs-area-'));
  const db = new DatabaseSync(':memory:');
  try {
    const files = {
      'agency.txt': 'agency_id,agency_name\n1,Bus Éireann\n2,Dublin Bus\n3,Go-Ahead Ireland\n',
      'stops.txt': 'stop_id,stop_code,stop_name,stop_lat,stop_lon\nd1,1,Dublin,53.35,-6.26\nc1,2,Cork,51.9,-8.47\nblank,3,Blank,,\n',
      'routes.txt': 'route_id,agency_id,route_short_name,route_long_name\nbe,1,120,Dublin - Edenderry\ndb,2,120,Ashtown - Parnell St\ncork,1,201,Cork only\nga,3,S6,Tallaght - Blackrock\n',
      'trips.txt': 'trip_id,route_id\nt1,be\nt2,be\nt3,db\nt4,cork\nt5,ga\n',
      'stop_times.txt': 'trip_id,stop_id\nt1,d1\nt2,d1\nt3,d1\nt4,c1\nt5,d1\n'
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    db.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));
    db.exec("INSERT INTO routes VALUES ('145', 'Retired', 'Dublin Bus', 'old')");
    db.exec("INSERT INTO stops (stop_id, stop_name, lat, lon, feed_version) VALUES ('gone', 'Gone', 53.3, -6.2, 'old')");
    const script = fileURLToPath(new URL('../scripts/import-gtfs.mjs', import.meta.url));
    db.exec(execFileSync(process.execPath, [script, dir, 'v-2027-01-01'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    expect(db.prepare('SELECT route_short_name AS r, route_long_name AS n, operator AS o FROM routes ORDER BY r').all().map((x) => ({ ...x }))).toEqual([
      { r: '120', n: 'Ashtown - Parnell St', o: 'Dublin Bus' },
      { r: 'S6', n: 'Tallaght - Blackrock', o: 'Go-Ahead Ireland' }
    ]);
    expect(db.prepare('SELECT stop_id FROM stops').all().map((s) => s.stop_id)).toEqual(['d1']);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
