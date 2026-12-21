import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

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
});