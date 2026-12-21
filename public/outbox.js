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

export function createOutbox({ indexedDB, readLegacy, clearLegacy, newId }) {
  let opening;

  async function open() {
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
  }

  function ready() {
    opening ||= open().catch(error => {
      opening = null;
      throw error;
    });
    return opening;
  }

  async function reports(mode, operation) {
    const { db } = await ready();
    const tx = db.transaction('reports', mode);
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
      const items = await requestResult(store.getAll());
      return items.sort((a, b) => b.created_at.localeCompare(a.created_at));
    }),
    put: record => reports('readwrite', store => requestResult(store.put(record))),
    change: (id, update) => reports('readwrite', async store => {
      const current = await requestResult(store.get(id));
      if (!current) return null;
      const next = update(current);
      if (next) store.put(next);
      else store.delete(id);
      return next;
    })
  };
}
