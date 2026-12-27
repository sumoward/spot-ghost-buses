import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import worker from '../src/worker.js';
import { DUBLIN_STOPS } from '../src/lib/dublin-data.js';
import { buildMapStops } from '../public/dashboard-map.js';

describe('Google Maps dashboard integration', () => {
  it('GET /api/maps-config returns empty apiKey and DEMO_MAP_ID when unset', async () => {
    const res = await worker.fetch(new Request('https://spotghostbuses.com/api/maps-config'), {});
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const body = await res.json();
    expect(body).toEqual({ ok: true, apiKey: '', mapId: 'DEMO_MAP_ID' });
  });

  it('GET /api/maps-config returns configured client key and custom mapId', async () => {
    const env = {
      GOOGLE_MAPS_CLIENT_KEY: 'test-client-key-placeholder',
      GOOGLE_MAPS_MAP_ID: 'custom_ft_map_id'
    };
    const res = await worker.fetch(new Request('https://spotghostbuses.com/api/maps-config'), env);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      ok: true,
      apiKey: 'test-client-key-placeholder',
      mapId: 'custom_ft_map_id'
    });
  });

  it('buildMapStops filters by activeRoute and counts sightings per stop', () => {
    const reports = [
      { stop_id: '2825', route: '14', behaviour: 'vanished_from_rtpi' },
      { stop_id: '2825', route: '14', behaviour: 'never_arrived' },
      { stop_id: '2829', route: '14', behaviour: 'cancelled_last_minute' }
    ];
    const mapped = buildMapStops(DUBLIN_STOPS, reports, '14');
    expect(mapped.length).toBeGreaterThan(3);
    expect(mapped.every((s) => s.routes.includes('14'))).toBe(true);

    const ballinteer = mapped.find((s) => s.stop_id === '2825');
    expect(ballinteer?.sightings).toBe(2);
    expect(ballinteer?.latest_behaviour).toBe('vanished from rtpi');

    const dundrum = mapped.find((s) => s.stop_id === '2829');
    expect(dundrum?.sightings).toBe(1);
  });

  it('dashboard.html uses #route-map with role=alert and no raw maps.googleapis.com script tag', () => {
    const html = readFileSync(resolve('public/dashboard.html'), 'utf-8');
    expect(html).toContain('id="route-map"');
    expect(html).toContain('id="map-alert"');
    expect(html).toContain('role="alert"');
    expect(html).not.toMatch(/maps\.googleapis\.com\/maps\/api\/js/i);
  });
});
