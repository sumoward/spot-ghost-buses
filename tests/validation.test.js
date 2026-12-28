import { describe, expect, it } from 'vitest';
import {
  buildDedupeKey,
  getDublinHourAndDay,
  needsManualModeration,
  parseAgentLine,
  reportsToCsv,
  roundCoarseCoord,
  validateReportPayload
} from '../src/lib/validation.js';
import { findNearbyStops, searchStops } from '../src/lib/dublin-data.js';

describe('validation & helpers', () => {
  it('validates a live report-now payload and rounds GPS to ~100m', () => {
    const now = new Date('2026-12-21T08:30:00Z');
    const res = validateReportPayload(
      {
        report_mode: 'now',
        route: 'route 14',
        stop_name: 'Ballinteer (Broadford Rd)',
        direction: 'Northbound',
        behaviour: 'disappeared',
        lat: 53.2782456,
        lon: -6.2564123
      },
      now
    );

    expect(res.ok).toBe(true);
    expect(res.value.route).toBe('14');
    expect(res.value.lat_coarse).toBe(53.278);
    expect(res.value.lon_coarse).toBe(-6.256);
    expect(res.value.report_mode).toBe('now');
  });

  it('validates a report-later payload with an earlier timestamp', () => {
    const now = new Date('2026-12-21T17:00:00Z');
    const res = validateReportPayload(
      {
        report_mode: 'later',
        route: '39a',
        stop_name: 'UCD Belfield',
        behaviour: 'shown_never_came',
        occurred_at: '2026-12-21T08:15:00Z'
      },
      now
    );
    expect(res.ok).toBe(true);
    expect(res.value.route).toBe('39A');
    expect(res.value.report_mode).toBe('later');
    expect(res.value.occurred_at).toBe('2026-12-21T08:15:00.000Z');
  });

  it('accepts a stop-number-only quick sighting without a route and stamps current time', () => {
    const now = new Date('2026-12-21T17:45:00Z');
    const res = validateReportPayload(
      {
        stop_name: '2825'
      },
      now
    );
    expect(res.ok).toBe(true);
    expect(res.value.route).toBe('');
    expect(res.value.stop_id).toBe('2825');
    expect(res.value.stop_name).toBe('Stop 2825');
    expect(res.value.occurred_at).toBe('2026-12-21T17:45:00.000Z');
    expect(res.value.behaviour).toBe('disappeared');
  });

  it('accepts a route-only quick sighting without a stop and rejects when both are empty', () => {
    const now = new Date('2026-12-21T18:20:00Z');
    const routeOnly = validateReportPayload({ route: '14' }, now);
    expect(routeOnly.ok).toBe(true);
    expect(routeOnly.value.route).toBe('14');
    expect(routeOnly.value.stop_name).toBe('');
    expect(routeOnly.value.stop_id).toBe(null);

    const empty = validateReportPayload({}, now);
    expect(empty.ok).toBe(false);
  });

  it('rejects future timestamps and coordinates outside Greater Dublin', () => {
    const now = new Date('2026-12-21T12:00:00Z');
    const future = validateReportPayload(
      {
        route: '14',
        stop_name: 'Dundrum',
        occurred_at: '2026-12-22T12:00:00Z'
      },
      now
    );
    expect(future.ok).toBe(false);

    const outside = validateReportPayload(
      {
        route: '14',
        stop_name: 'Dundrum',
        lat: 40.7128,
        lon: -74.006
      },
      now
    );
    expect(outside.ok).toBe(false);
  });

  it('flags links and profanity for manual moderation', () => {
    expect(needsManualModeration({ stop_name: 'Dundrum', direction: '', note: 'Check https://spam.example' }).flagged).toBe(true);
    expect(needsManualModeration({ stop_name: 'Dundrum', direction: '', note: 'Counted down to 1 min and vanished' })).toEqual({ flagged: true, reason: 'has_note' });
    expect(needsManualModeration({ stop_name: 'Dundrum', direction: 'Northbound', note: '' }).flagged).toBe(false);
  });

  it('parses the agent GHOST one-line format', () => {
    const parsed = parseAgentLine(
      'GHOST route=14 stop="Ballinteer (Broadford Rd)" behaviour=disappeared time=2026-12-21T08:15:00Z note="Vanished at 1 min"'
    );
    expect(parsed.ok).toBe(true);
    expect(parsed.payload.route).toBe('14');
    expect(parsed.payload.stop_name).toBe('Ballinteer (Broadford Rd)');
    expect(parsed.payload.report_mode).toBe('later');
    expect(parsed.payload.note).toBe('Vanished at 1 min');
  });

  it('serializes CSV with proper quoting and neutralizes formula injection', () => {
    const csv = reportsToCsv([
      {
        id: '1',
        occurred_at: '2026-12-21T08:15:00Z',
        created_at: '2026-12-21T08:16:00Z',
        report_mode: 'now',
        route: '14',
        stop_id: '2825',
        stop_name: 'Ballinteer, "Broadford"',
        direction: 'Northbound',
        behaviour: 'disappeared',
        note: '=HYPERLINK("http://evil.example","click")',
        lat_coarse: 53.278,
        lon_coarse: -6.256,
        source: 'pwa'
      }
    ]);
    expect(csv).toContain('"Ballinteer, ""Broadford"""');
    expect(csv).toContain('"\'=HYPERLINK(""http://evil.example"",""click"")"');
    expect(csv).toContain(',53.278,-6.256,');
  });

  it('finds nearest Dublin stops and searches by name/code/route', () => {
    const nearby = findNearbyStops(53.2783, -6.2563);
    expect(nearby.length).toBeGreaterThan(0);
    expect(nearby[0].stop_id).toBe('2825');
    expect(searchStops('Dundrum')[0].stop_name).toContain('Dundrum');
  });

  it('rounds coarse coords and builds dedupe keys deterministically', () => {
    expect(roundCoarseCoord(53.349812)).toBe(53.35);
    expect(roundCoarseCoord(null)).toBeNull();
    const k1 = buildDedupeKey({
      route: '14',
      stop_name: 'Dundrum',
      behaviour: 'disappeared',
      device_token_hash: 'abc',
      ip_hash: 'def'
    });
    const k2 = buildDedupeKey({
      route: '14',
      stop_name: 'dundrum',
      behaviour: 'disappeared',
      device_token_hash: 'abc',
      ip_hash: 'xyz'
    });
    expect(k1).toBe(k2);
    const { day } = getDublinHourAndDay('2026-12-21T08:15:00Z');
    expect(day).toBe('2026-12-21');
  });

  it('rejects non-route words like Null and overlong numeric stop codes', () => {
    const now = new Date('2026-12-21T12:00:00Z');
    expect(validateReportPayload({ route: 'Null', stop_name: '2825' }, now).ok).toBe(false);
    expect(validateReportPayload({ route: 'TEST', stop_name: '2825' }, now).ok).toBe(false);
    expect(validateReportPayload({ route: '14', stop_name: '5586666553' }, now).ok).toBe(false);
    expect(validateReportPayload({ route: 'Null', stop_name: '5586666553' }, now).ok).toBe(false);
    expect(validateReportPayload({ route: 'E2', stop_name: '2825' }, now).ok).toBe(true);
    expect(validateReportPayload({ route: '39A', stop_name: '2825' }, now).ok).toBe(true);
  });
});
