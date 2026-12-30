import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createOutbox } from '../public/outbox.js';

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const { reportIncidentTime, toDatetimeLocalValue } = runInNewContext(
  app.replace(/^import .*;$/m, '').replace(/\ninit\(\);\s*$/, '\n({ reportIncidentTime, toDatetimeLocalValue });'),
  { window: {}, createOutbox: () => ({}) }
);

it('preserves the exact incident time of an edited report unless the date is changed', () => {
  const original = '2026-12-20T12:34:56.789Z';
  const displayed = toDatetimeLocalValue(new Date(original));
  const changed = toDatetimeLocalValue(new Date('2026-12-20T13:10:00.000Z'));
  const live = { report_mode: 'now', occurred_at: original };
  const earlier = { report_mode: 'later', occurred_at: original };
  expect(reportIncidentTime('now', changed, live)).toBe(original);
  expect(reportIncidentTime('later', displayed, earlier)).toBe(original);
  expect(reportIncidentTime('later', changed, earlier)).toBe('2026-12-20T13:10:00.000Z');
  expect(reportIncidentTime('later', displayed, live)).toBe(original);
  expect(reportIncidentTime('later', changed, live)).toBe('2026-12-20T13:10:00.000Z');
});

it('keeps the original instant when switching to an unchanged Earlier time during Dublin clock rollback', () => {
  const original = { report_mode: 'now', occurred_at: '2026-10-25T01:30:45.123Z' };
  const prefilled = toDatetimeLocalValue(new Date(original.occurred_at));
  expect(reportIncidentTime('later', prefilled, original)).toBe(original.occurred_at);
});

it('uses the current time when changing a failed earlier report to Now', () => {
  const original = { report_mode: 'later', occurred_at: '2099-01-01T12:34:56.789Z' };
  const before = Date.now();
  const submitted = Date.parse(reportIncidentTime('now', '', original));
  expect(submitted).toBeGreaterThanOrEqual(before);
  expect(submitted).toBeLessThanOrEqual(Date.now());
});

it.each(['legacy-device', null])('shares device identity with an open legacy tab (previous token: %s)', async previousToken => {
  const entries = new Map(previousToken ? [['sgb_device_token', previousToken]] : []);
  const localStorage = {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key)
  };
  const outbox = runInNewContext(
    app.replace(/^import .*;$/m, '').replace(/\ninit\(\);\s*$/, '\noutbox;'),
    { window: { indexedDB: new IDBFactory() }, createOutbox, localStorage, crypto }
  );
  const { deviceToken } = await outbox.ready();
  let legacyToken = localStorage.getItem('sgb_device_token');
  if (!legacyToken) {
    legacyToken = 'replacement-legacy-device';
    localStorage.setItem('sgb_device_token', legacyToken);
  }
  expect(deviceToken).toBe(legacyToken);
});

it('timeoutSignal delegates to AbortSignal.timeout without recursing and validates routes/stops', () => {
  const sentinel = { aborted: false };
  let calledWith = null;
  const helpers = runInNewContext(
    app.replace(/^import .*;$/m, '').replace(/\ninit\(\);\s*$/, '\n({ timeoutSignal, isValidRoute, normalizeRouteInput, resolveStopInput });'),
    {
      window: {},
      createOutbox: () => ({}),
      AbortSignal: {
        timeout: (ms) => {
          calledWith = ms;
          return sentinel;
        }
      }
    }
  );
  expect(helpers.timeoutSignal(8000)).toBe(sentinel);
  expect(calledWith).toBe(8000);
  expect(helpers.isValidRoute(helpers.normalizeRouteInput('Null'))).toBe(false);
  expect(helpers.isValidRoute(helpers.normalizeRouteInput('14'))).toBe(true);
  expect(helpers.isValidRoute(helpers.normalizeRouteInput('39a'))).toBe(true);
  expect(helpers.resolveStopInput('5586666553')?.invalid).toBe(true);
  expect(helpers.resolveStopInput('2825')?.stop_id).toBe('2825');
});

it('shows only the custom stop suggestion list, not a native datalist too', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  expect(html).not.toContain('<datalist');
  expect(html).not.toContain('list="stop-datalist"');
  expect(app).not.toContain('populateStopDatalist');
});
