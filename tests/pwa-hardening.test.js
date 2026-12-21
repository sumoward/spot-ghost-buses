import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

function readRepo(relativePath) {
  return readFileSync(fileURLToPath(new URL(`../${relativePath}`, import.meta.url)), 'utf8');
}

describe('GTFS --silent fix', () => {
  it('documents the npm alias with --silent so the SQL redirect stays clean', () => {
    expect(readRepo('docs/GTFS-IMPORT.md')).toContain('npm run --silent gtfs:import --');
    expect(readRepo('README.md')).toContain('npm run --silent gtfs:import --');
    expect(readRepo('docs/GTFS-IMPORT.md')).not.toContain('npm run gtfs:import --');
  });

  it('import script tolerates a forwarded --silent and rejects unknown flags', () => {
    const script = readRepo('scripts/import-gtfs.mjs');
    expect(script).toContain("arg === '--silent'");
    expect(script).toContain('Unknown option');
    // Positional args must come from the filtered list, not raw argv slots,
    // otherwise `--silent` would be mistaken for the GTFS directory.
    expect(script).toContain('const gtfsDir = positionalArgs[0];');
  });
});

describe('PWA hardening', () => {
  it('service worker never intercepts cross-origin requests', () => {
    const sw = readRepo('public/sw.js');
    expect(sw).toContain('url.origin !== self.location.origin');
  });

  it('service worker only deletes its own caches on activate', () => {
    const sw = readRepo('public/sw.js');
    expect(sw).toContain("const CACHE_PREFIX = 'spot-ghost-buses-';");
    expect(sw).toContain('key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME');
  });

  it('escapeHtml also escapes single quotes for attribute contexts', () => {
    const app = readRepo('public/app.js');
    expect(app).toContain(".replace(/'/g, '&#39;')");
  });
});
