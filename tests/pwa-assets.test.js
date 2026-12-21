import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

function readPublic(relativePath) {
  return readFileSync(fileURLToPath(new URL(`../public/${relativePath}`, import.meta.url)), 'utf8');
}

describe('PWA assets', () => {
  it('ships a valid web app manifest with required install fields', () => {
    const manifest = JSON.parse(readPublic('manifest.webmanifest'));

    expect(manifest.name).toBeTypeOf('string');
    expect(manifest.name.length).toBeGreaterThan(0);
    expect(manifest.short_name).toBeTypeOf('string');
    expect(manifest.short_name.length).toBeGreaterThan(0);
    expect(manifest.start_url).toBe('/');
    expect(['standalone', 'fullscreen', 'minimal-ui']).toContain(manifest.display);
    expect(Array.isArray(manifest.icons)).toBe(true);
    expect(manifest.icons.length).toBeGreaterThan(0);
    for (const icon of manifest.icons) {
      expect(icon.src).toMatch(/^\/assets\//);
      expect(icon.sizes).toMatch(/^\d+x\d+$/);
    }
  });

  it('index.html links the manifest and loads the app script', () => {
    const html = readPublic('index.html');

    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest">');
    expect(html).toContain('<script type="module" src="/app.js"></script>');
  });

  it('app script registers the service worker', () => {
    const app = readPublic('app.js');

    expect(app).toContain("navigator.serviceWorker.register('/sw.js')");
  });

  it('service worker defines install/activate/fetch handlers and a cache name', () => {
    const sw = readPublic('sw.js');

    expect(sw).toMatch(/self\.addEventListener\(\s*['"]install['"]/);
    expect(sw).toMatch(/self\.addEventListener\(\s*['"]activate['"]/);
    expect(sw).toMatch(/self\.addEventListener\(\s*['"]fetch['"]/);
    expect(sw).toMatch(/const CACHE_NAME = '[^']+'/);
    expect(sw).toContain('caches.open(CACHE_NAME)');
  });

  it('loads the hero on demand and confines offline handling to the public shell', async () => {
    const origin = 'https://spotghostbuses.ie';
    const hero = '/assets/stencil-storm.webp';
    const handlers = {};
    const entries = new Map();
    const cache = {
      addAll: vi.fn(async () => {}),
      match: vi.fn(async request => entries.get(request.url || origin + request)),
      put: vi.fn(async (request, response) => { entries.set(request.url, response); })
    };
    const fetch = vi.fn(async request => new Response(new URL(request.url).pathname));
    runInNewContext(readPublic('sw.js'), {
      self: {
        location: { origin },
        addEventListener: (type, handler) => { handlers[type] = handler; },
        skipWaiting: vi.fn()
      },
      URL, Response, fetch,
      Request: class extends Request {
        constructor(path, options) { super(new URL(path, origin), options); }
      },
      caches: { open: async () => cache }
    });
    const install = { waitUntil: vi.fn() };
    handlers.install(install);
    await install.waitUntil.mock.calls[0][0];
    const precached = cache.addAll.mock.calls[0][0].map(request => new URL(request.url).pathname);
    expect(precached).toContain('/outbox.js');
    expect(precached).not.toContain(hero);

    const request = (path, mode = 'same-origin') => {
      const respondWith = vi.fn();
      handlers.fetch({ request: { url: origin + path, mode, method: 'GET' }, respondWith });
      return respondWith.mock.calls[0]?.[0];
    };
    await request(hero);
    await request(hero);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(request(hero + '?variant=1')).toBeUndefined();
    expect(request('/assets/stencil-storm.jpg')).toBeUndefined();
    expect(request('/admin', 'navigate')).toBeUndefined();
    expect(request('/admin.html', 'navigate')).toBeUndefined();
    expect(request('/api/health')).toBeUndefined();

    await request('/', 'navigate');
    await request('/', 'navigate');
    expect(fetch).toHaveBeenCalledTimes(3);
    fetch.mockRejectedValueOnce(new TypeError('offline'));
    expect(await (await request('/?mode=now', 'navigate')).text()).toBe('/');
  });
});