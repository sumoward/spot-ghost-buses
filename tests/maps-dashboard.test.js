import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import worker from '../src/worker.js';
import { DUBLIN_STOPS } from '../src/lib/dublin-data.js';
import { buildMapStops, initDashboardMap } from '../public/dashboard-map.js';

describe('Google Maps dashboard integration', () => {
  afterEach(() => vi.unstubAllGlobals());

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

  it('does not define checked-in Maps variable values and preserves dashboard variables', () => {
    const config = readFileSync(resolve('wrangler.toml'), 'utf-8');
    expect(config).not.toMatch(/^\s*GOOGLE_MAPS_(CLIENT_KEY|MAP_ID)\s*=/m);
    expect(config).toMatch(/^keep_vars\s*=\s*true$/m);
  });

  it('ships the vendored Apache-2.0 license', () => {
    const license = readFileSync(resolve('public/vendor/js-api-loader/LICENSE'), 'utf-8');
    expect(license).toContain('Apache License');
    expect(license).toContain('Version 2.0, January 2004');
  });

  it('only allows Google Maps on the dashboard in Worker and static CSP rules', async () => {
    const env = { ASSETS: { fetch: () => new Response('<html></html>', {
      headers: { 'Content-Type': 'text/html' }
    }) } };
    const csp = async (pathname) => {
      const response = await worker.fetch(new Request(`https://spotghostbuses.com${pathname}`), env);
      return response.headers.get('Content-Security-Policy');
    };
    const homeCsp = await csp('/');
    const dashboardCsp = await csp('/dashboard');
    expect(homeCsp).not.toMatch(/google(?:apis)?\.com|gstatic\.com|blob:/);
    expect(await csp('/privacy')).toBe(homeCsp);
    expect(await csp('/dashboard?route=14')).toBe(dashboardCsp);
    const scriptSrc = dashboardCsp.split('; ').find((directive) => directive.startsWith('script-src '));
    expect(scriptSrc).toContain('https://maps.googleapis.com');
    expect(scriptSrc).not.toMatch(/unsafe-inline|unsafe-eval/);
    const connectSrc = dashboardCsp.split('; ').find((directive) => directive.startsWith('connect-src '));
    expect(connectSrc.split(' ')).toContain('https://www.google.com/maps/vt');
    const headers = readFileSync(resolve('public/_headers'), 'utf-8');
    expect(headers).toContain(`/*\n  Content-Security-Policy: ${homeCsp}\n`);
    for (const pathname of ['/dashboard', '/dashboard.html']) {
      expect(headers).toContain(`${pathname}\n  ! Content-Security-Policy\n  Content-Security-Policy: ${dashboardCsp}\n`);
    }
  });

  it('rejects missing, blank and out-of-range coordinates without discarding valid zeroes', () => {
    const stops = [
      { stop_id: 'null', lat: null, lon: 0 },
      { stop_id: 'empty', lat: 0, lon: '' },
      { stop_id: 'blank', lat: ' ', lon: 0 },
      { stop_id: 'missing', lat: 0 },
      { stop_id: 'too-far-north', lat: 90.1, lon: 0 },
      { stop_id: 'too-far-west', lat: 0, lon: -180.1 },
      { stop_id: 'zero', lat: '0', lon: 0 },
      { stop_id: 'limits', lat: -90, lon: '180' }
    ];
    expect(buildMapStops(stops, []).map(({ stop_id, lat, lng }) => [stop_id, lat, lng]))
      .toEqual([['zero', 0, 0], ['limits', -90, 180]]);
  });

  it.each(['', '14'])('caps markers at 150 and prioritizes highest sighting counts (route "%s")', (route) => {
    const stops = Array.from({ length: 200 }, (_, i) => ({
      stop_id: String(i), lat: 53, lon: -6, routes: ['14']
    }));
    const reports = [{ stop_id: '198' }, { stop_id: '199' }, { stop_id: '199' }];
    const mapped = buildMapStops(stops, reports, route);
    expect(mapped).toHaveLength(150);
    expect(mapped.slice(0, 2).map(({ stop_id, sightings }) => [stop_id, sightings]))
      .toEqual([['199', 2], ['198', 1]]);
  });

  it('shows a no-key alert without offering or loading the map', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ apiKey: '' })));
    const alertEl = { hidden: true };
    const containerEl = { hidden: true };
    const promptEl = { hidden: true };
    const buttonEl = new EventTarget();
    const loadStops = vi.fn();
    await initDashboardMap({ alertEl, containerEl, promptEl, buttonEl, loadStops });
    buttonEl.dispatchEvent(new Event('click'));
    expect(alertEl.hidden).toBe(false);
    expect(alertEl.textContent).toContain('not configured');
    expect(containerEl.hidden).toBe(true);
    expect(promptEl.hidden).toBe(true);
    expect(loadStops).not.toHaveBeenCalled();
  });

  it('only starts the map flow on click and displays catalogue errors independently', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ apiKey: 'test-client-key-placeholder' })));
    const alertEl = { hidden: true };
    const containerEl = { hidden: true };
    const promptEl = { hidden: true };
    const buttonEl = new EventTarget();
    const loadStops = vi.fn().mockRejectedValue(new Error('catalogue unavailable'));
    await initDashboardMap({ alertEl, containerEl, promptEl, buttonEl, loadStops });
    expect(promptEl.hidden).toBe(false);
    expect(alertEl.hidden).toBe(true);
    expect(containerEl.hidden).toBe(true);
    expect(loadStops).not.toHaveBeenCalled();
    buttonEl.dispatchEvent(new Event('click'));
    expect(loadStops).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(alertEl.textContent).toContain('catalogue unavailable'));
    expect(alertEl.hidden).toBe(false);
    expect(containerEl.hidden).toBe(true);
    expect(buttonEl.disabled).toBe(false);
  });

  it('does not add usage attribution or draw a polyline from stop order', () => {
    const mapScript = readFileSync(resolve('public/dashboard-map.js'), 'utf-8');
    expect(mapScript).not.toMatch(/internalUsageAttributionIds|Polyline/);
  });
});
