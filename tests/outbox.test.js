import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { createOutbox } from '../public/outbox.js';

const record = local_id => ({ local_id, created_at: '2026-12-21T15:00:00Z', route: '14' });

describe('IndexedDB outbox', () => {
  it('migrates legacy records and device identity idempotently across tabs, without storing old GPS', async () => {
    const indexedDB = new IDBFactory();
    const readLegacy = vi.fn(() => ({
      deviceToken: 'legacy-token',
      reports: [{ ...record('old'), lat_coarse: 53.278, lon_coarse: -6.256 }]
    }));
    const options = { indexedDB, readLegacy, clearLegacy: vi.fn(), newId: () => 'new-token' };
    const first = createOutbox(options);
    const second = createOutbox(options);
    const devices = await Promise.all([first.ready(), second.ready()]);
    expect(devices.map(device => device.deviceToken)).toEqual(['legacy-token', 'legacy-token']);
    expect(await second.list()).toEqual([record('old')]);
    expect(readLegacy).toHaveBeenCalledTimes(2);
  });

  it('commits separate writes across tabs and does not recreate a cancelled row', async () => {
    const options = { indexedDB: new IDBFactory(), readLegacy: () => ({}), newId: () => 'device' };
    const first = createOutbox(options);
    const second = createOutbox(options);
    await Promise.all([first.put(record('a')), second.put(record('b'))]);
    expect((await first.list()).map(row => row.local_id)).toEqual(['a', 'b']);
    await second.change('a', () => null);
    expect(await first.change('a', row => ({ ...row, delivery: 'sending' }))).toBeNull();
    expect(await second.list()).toEqual([record('b')]);
  });

  it('recovers records written by an old tab after the first migration without overwriting newer copies', async () => {
    let legacy = { deviceToken: 'original-device', reports: [record('first')] };
    const options = {
      indexedDB: new IDBFactory(),
      readLegacy: () => legacy,
      clearLegacy: () => { legacy = {}; },
      newId: () => 'new-device'
    };
    const first = createOutbox(options);
    await first.change('first', row => ({ ...row, synced: true }));
    legacy = { reports: [record('first'), record('late')] };
    const reopened = createOutbox(options);
    expect((await reopened.ready()).deviceToken).toBe('original-device');
    expect(await reopened.list()).toEqual([{ ...record('first'), synced: true }, record('late')]);
    expect(legacy).toEqual({});
  });

  it('rejects when browser storage is unavailable', async () => {
    const outbox = createOutbox({ indexedDB: undefined });
    await expect(outbox.put(record('a'))).rejects.toThrow();
  });

  it('does not resurrect a removed report from a stale legacy snapshot', async () => {
    const oldReport = record('legacy');
    const differentReport = record('new');
    let legacy = { reports: [oldReport] };
    const options = {
      indexedDB: new IDBFactory(),
      readLegacy: () => legacy,
      clearLegacy: () => { legacy = {}; },
      newId: () => 'device'
    };
    const first = createOutbox(options);
    expect(await first.list()).toEqual([oldReport]);
    await first.change(oldReport.local_id, () => null);
    legacy = { reports: [oldReport, differentReport] };
    expect(await createOutbox(options).list()).toEqual([differentReport]);
  });
});
