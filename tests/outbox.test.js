import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { createOutbox } from '../public/outbox.js';

const record = local_id => ({ local_id, created_at: '2026-12-21T15:00:00Z', route: '14' });

describe('IndexedDB outbox', () => {
  it('migrates legacy records and device identity once, without storing old GPS', async () => {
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
    expect(readLegacy).toHaveBeenCalledOnce();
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

  it('rejects when browser storage is unavailable', async () => {
    const outbox = createOutbox({ indexedDB: undefined });
    await expect(outbox.put(record('a'))).rejects.toThrow();
  });
});
