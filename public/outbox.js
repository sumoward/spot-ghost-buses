function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error || new Error('Report storage transaction aborted.'));
  });
}

function createMemoryFallback({ readLegacy, newId }) {
  let legacy = null;
  try {
    legacy = readLegacy?.();
  } catch {
    // Ignore storage access errors in Safari Private Browsing
  }
  if (!legacy?.deviceToken && typeof newId !== 'function') {
    throw new Error('Report storage is unavailable on this device.');
  }
  const deviceToken = legacy?.deviceToken || newId();
  const map = new Map();
  if (Array.isArray(legacy?.reports)) {
    for (const r of legacy.reports) {
      if (typeof r?.local_id === 'string') {
        const { lat_coarse, lon_coarse, ...safe } = r;
        map.set(r.local_id, safe);
      }
    }
  }
  return {
    memory: true,
    deviceToken,
    list: async () => Array.from(map.values()).sort((a, b) => b.created_at.localeCompare(a.created_at)),
    put: async (record) => {
      map.set(record.local_id, record);
    },
    change: async (id, update) => {
      const current = map.get(id);
      if (!current) return null;
      const next = update(current);
      if (next) map.set(id, next);
      else map.delete(id);
      return next;
    }
  };
}

export function createOutbox({ indexedDB, readLegacy, clearLegacy, newId }) {
  let opening;

  async function open() {
    if (!indexedDB || typeof indexedDB.open !== 'function') {
      return createMemoryFallback({ readLegacy, newId });
    }
    try {
      const request = indexedDB.open('spot-ghost-buses', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('reports', { keyPath: 'local_id' });
        request.result.createObjectStore('settings');
      };
      const db = await requestResult(request);
      const tx = db.transaction(['reports', 'settings'], 'readwrite');
      const done = transactionDone(tx);
      const settings = tx.objectStore('settings');
      let legacy;
      try {
        legacy = readLegacy?.();
      } catch {
        // IndexedDB can still work when legacy storage is unavailable.
      }
      const storedToken = await requestResult(settings.get('deviceToken'));
      const deviceToken = storedToken || legacy?.deviceToken || newId();
      if (!storedToken) settings.put(deviceToken, 'deviceToken');
      if (Array.isArray(legacy?.reports)) {
        const reports = tx.objectStore('reports');
        for (const record of legacy.reports) {
          if (typeof record?.local_id !== 'string') continue;
          const migratedKey = `legacy-report:${record.local_id}`;
          if (await requestResult(settings.get(migratedKey))) continue;
          if ((await requestResult(reports.getKey(record.local_id))) === undefined) {
            const { lat_coarse, lon_coarse, ...safe } = record;
            reports.add(safe);
          }
          settings.put(true, migratedKey);
        }
      }
      await done;
      if (legacy) {
        try { clearLegacy?.(legacy, deviceToken); } catch {}
      }
      return { db, deviceToken };
    } catch {
      // Safari Private Browsing / restricted WebKit fallback
      return createMemoryFallback({ readLegacy, newId });
    }
  }

  function ready() {
    opening ||= open().catch(error => {
      opening = null;
      throw error;
    });
    return opening;
  }

  async function reports(mode, operation) {
    const state = await ready();
    if (state.memory) {
      return operation(state);
    }
    const tx = state.db.transaction('reports', mode);
    const done = transactionDone(tx);
    try {
      const result = await operation(tx.objectStore('reports'));
      await done;
      return result;
    } catch (error) {
      await done.catch(() => {});
      throw error;
    }
  }

  return {
    ready,
    list: () => reports('readonly', async store => {
      if (store.memory) return store.list();
      const items = await requestResult(store.getAll());
      return items.sort((a, b) => b.created_at.localeCompare(a.created_at));
    }),
    put: record => reports('readwrite', store => (store.memory ? store.put(record) : requestResult(store.put(record)))),
    change: (id, update) => reports('readwrite', async store => {
      if (store.memory) return store.change(id, update);
      const current = await requestResult(store.get(id));
      if (!current) return null;
      const next = update(current);
      if (next) store.put(next);
      else store.delete(id);
      return next;
    })
  };
}
