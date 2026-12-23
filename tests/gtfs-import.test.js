import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import worker from '../src/worker.js';

it('imports GTFS stops, route hints and catalogue version into SQLite', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'spot-gtfs-'));
  const db = new DatabaseSync(':memory:');
  try {
    writeFileSync(join(dir, 'stops.txt'), 'stop_id,stop_code,stop_name,stop_lat,stop_lon\ns1,555,"Stop, Central",53.35,-6.26\n');
    writeFileSync(join(dir, 'routes.txt'), 'route_id,route_short_name,route_long_name\nr1,42,Central Route\n');
    writeFileSync(join(dir, 'trips.txt'), 'trip_id,route_id\nt1,r1\n');
    writeFileSync(join(dir, 'stop_times.txt'), 'trip_id,stop_id\nt1,s1\n');
    const script = fileURLToPath(new URL('../scripts/import-gtfs.mjs', import.meta.url));
    db.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));
    db.exec(execFileSync(process.execPath, [script, dir, 'fixture-version'], { encoding: 'utf8' }));
    expect(db.prepare('SELECT stop_name, routes_hint FROM stops WHERE stop_id = ?').get('s1'))
      .toEqual({ stop_name: 'Stop, Central', routes_hint: '42' });
    const env = { DB: { prepare: sql => ({ all: async () => ({ results: db.prepare(sql).all() }) }) } };
    const res = await worker.fetch(new Request('https://spotghostbuses.ie/api/routes'), env);
    expect(await res.json()).toEqual({
      ok: true, feed_version: 'fixture-version', routes: [{ route: '42', name: 'Central Route', directions: [] }]
    });
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('preserves all routes (>12) on busy stops in natural numeric order and infers route directions', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'spot-gtfs-busy-'));
  const db = new DatabaseSync(':memory:');
  try {
    const routeNames = ['1', '4', '7', '7A', '9', '11', '13', '14', '15', '16', '27', '39A', '46A', '88', '145', 'C1'];
    writeFileSync(join(dir, 'stops.txt'), 'stop_id,stop_code,stop_name,stop_lat,stop_lon\ns_hub,273,"O\'Connell Street",53.3498,-6.2603\n');
    writeFileSync(
      join(dir, 'routes.txt'),
      'route_id,route_short_name,route_long_name\n' +
        routeNames.map((r, i) => `r${i},${r},"Dundrum - Beaumont"`).join('\n') + '\n'
    );
    writeFileSync(
      join(dir, 'trips.txt'),
      'trip_id,route_id\n' + routeNames.map((_, i) => `t${i},r${i}`).join('\n') + '\n'
    );
    writeFileSync(
      join(dir, 'stop_times.txt'),
      'trip_id,stop_id\n' + routeNames.map((_, i) => `t${i},s_hub`).join('\n') + '\n'
    );
    const script = fileURLToPath(new URL('../scripts/import-gtfs.mjs', import.meta.url));
    db.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));
    db.exec(execFileSync(process.execPath, [script, dir, 'busy-version'], { encoding: 'utf8' }));
    const row = db.prepare('SELECT routes_hint FROM stops WHERE stop_id = ?').get('s_hub');
    expect(row.routes_hint.split(',').length).toBe(16);
    expect(row.routes_hint.split(',')[0]).toBe('1');
    expect(row.routes_hint.split(',')).toContain('145');
    expect(row.routes_hint.split(',')).toContain('C1');

    const env = { DB: { prepare: sql => ({ all: async () => ({ results: db.prepare(sql).all() }) }) } };
    const res = await worker.fetch(new Request('https://spotghostbuses.ie/api/routes'), env);
    const json = await res.json();
    expect(json.routes.find((r) => r.route === '88')?.directions).toEqual(['Towards Beaumont', 'Towards Dundrum']);
    expect(json.routes.find((r) => r.route === '14')?.directions?.length).toBe(2);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
