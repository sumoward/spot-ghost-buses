import { describe, expect, it } from 'vitest';
import worker from '../src/worker.js';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

function createTestDb() {
  const db = new DatabaseSync(':memory:');
  for (const migration of ['0001_init.sql', '0008_bug_reports.sql']) {
    db.exec(readFileSync(new URL(`../migrations/${migration}`, import.meta.url), 'utf8'));
  }
  function prepare(sql, binds = []) {
    const statement = db.prepare(sql);
    return {
      bind: (...args) => prepare(sql, args),
      first: async () => statement.get(...binds) ?? null,
      all: async () => ({ results: statement.all(...binds) }),
      run: async () => ({ meta: { changes: statement.run(...binds).changes } })
    };
  }
  return { prepare, batch: async (stmts) => stmts.map((s) => s.run()) };
}

function makeEnv(overrides = {}) {
  return { DB: createTestDb(), IP_HASH_SALT: 'test-salt', ADMIN_TOKEN: 'test-admin', ...overrides };
}

function post(env, body, ip = '192.0.2.9') {
  return worker.fetch(new Request('https://spotghostbuses.com/api/bug-report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, 'User-Agent': 'test-agent' },
    body: JSON.stringify(body)
  }), env);
}

describe('bug reports', () => {
  it('stores a bug report and lists it for admin only', async () => {
    const env = makeEnv();
    const res = await post(env, { message: 'Route list will not open', contact: 'a@example.com', page: '/?tab=bug' });
    expect(res.status).toBe(201);
    const { id } = await res.json();
    expect(id).toBeTruthy();

    const unauth = await worker.fetch(new Request('https://spotghostbuses.com/api/admin/bug-reports'), env);
    expect(unauth.status).toBe(401);

    const list = await worker.fetch(new Request('https://spotghostbuses.com/api/admin/bug-reports', {
      headers: { Authorization: 'Bearer test-admin' }
    }), env);
    const data = await list.json();
    expect(data.by_status.new).toBe(1);
    expect(data.bug_reports[0]).toMatchObject({ message: 'Route list will not open', contact: 'a@example.com', status: 'new' });

    const done = await worker.fetch(new Request(`https://spotghostbuses.com/api/admin/bug-reports/${id}/status`, {
      method: 'POST',
      headers: { Authorization: 'Bearer test-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'done' })
    }), env);
    expect(done.status).toBe(200);
  });

  it('rejects empty and oversized messages, silently drops honeypot spam', async () => {
    const env = makeEnv();
    expect((await post(env, { message: 'x' })).status).toBe(400);
    expect((await post(env, { message: 'y'.repeat(2001) })).status).toBe(400);
    const spam = await post(env, { message: 'buy stuff now please', website: 'http://spam.example' });
    expect(spam.status).toBe(201);
    const row = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM bug_reports').first();
    expect(row.cnt).toBe(0);
  });

  it('rate limits per connection', async () => {
    const env = makeEnv({ BUG_RATE_LIMIT_PER_HOUR: '2' });
    expect((await post(env, { message: 'first bug here' })).status).toBe(201);
    expect((await post(env, { message: 'second bug here' })).status).toBe(201);
    expect((await post(env, { message: 'third bug here' })).status).toBe(429);
    expect((await post(env, { message: 'other person bug' }, '192.0.2.10')).status).toBe(201);
  });
});
