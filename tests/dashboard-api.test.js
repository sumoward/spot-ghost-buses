import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import worker from '../src/worker.js';

const dashboard = readFileSync(new URL('../public/dashboard.html', import.meta.url), 'utf8');
const index = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const contract = readFileSync(new URL('../docs/API-CONTRACT.md', import.meta.url), 'utf8');

describe('public dashboard + API exposure', () => {
  it('dashboard consumes the implemented public endpoints and fields', () => {
    expect(dashboard).toContain("fetchJson('/api/stats')");
    expect(dashboard).toContain("fetchJson('/api/reports?limit=20')");
    expect(dashboard).toContain('stats.total_approved_reports');
    expect(dashboard).toContain('stats.by_route');
    expect(dashboard).toContain('stats.by_behaviour');
    expect(index).toContain('href="/dashboard"');
    expect(contract).toContain('GET /api/stats');
    expect(contract).toContain('GET /api/reports');
  });

  it('answers CORS preflight for public read endpoints', async () => {
    for (const path of ['/api/stats', '/api/reports']) {
      const res = await worker.fetch(new Request(`https://spotghostbuses.ie${path}`, { method: 'OPTIONS' }), {});
      expect(res.status).toBe(204);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
      expect(res.headers.get('Access-Control-Allow-Methods')).toContain('GET');
    }
  });

  it('serves dashboard.html at /dashboard through assets', async () => {
    const env = {
      ASSETS: {
        fetch: async (request) => new Response(`asset:${new URL(request.url).pathname}`, { status: 200 })
      }
    };
    const res = await worker.fetch(new Request('https://spotghostbuses.ie/dashboard'), env);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('asset:/dashboard.html');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('public stats/reports errors still carry CORS headers', async () => {
    for (const path of ['/api/stats', '/api/reports']) {
      const res = await worker.fetch(new Request(`https://spotghostbuses.ie${path}`), {});
      expect(res.status).toBe(500);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    }
  });
});
