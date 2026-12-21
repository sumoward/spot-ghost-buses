import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const { reportIncidentTime, toDatetimeLocalValue } = runInNewContext(
  app.replace(/^import .*;$/m, '').replace(/\ninit\(\);\s*$/, '\n({ reportIncidentTime, toDatetimeLocalValue });'),
  { window: {}, createOutbox: () => ({}) }
);

it('preserves the exact incident time of an edited report unless the date is changed', () => {
  const original = '2026-12-20T12:34:56.789Z';
  const displayed = toDatetimeLocalValue(new Date(original));
  const changed = toDatetimeLocalValue(new Date('2026-12-20T13:10:00.000Z'));
  expect(reportIncidentTime('now', changed, original)).toBe(original);
  expect(reportIncidentTime('later', displayed, original)).toBe(original);
  expect(reportIncidentTime('later', changed, original)).toBe('2026-12-20T13:10:00.000Z');
});
