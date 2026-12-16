const DB_NAME = 'hipdf_activity_files';
const DB_VERSION = 1;
const STORE_NAME = 'files';
const DEFAULT_MAX_FILES_PER_USER = 20;

export interface StoredActivityFile {
  activityId: string;
  userId: string;
  fileName: string;
  mimeType: string;
  blob: Blob;
  savedAtMs: number;
}

interface StoredActivityFileRow {
  activityId: string;
  userId: string;
  fileName: string;
  mimeType: string;
  buffer: ArrayBuffer;
  savedAtMs: number;
}

function isIndexedDbAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && 'indexedDB' in window && Boolean(window.indexedDB);
  } catch {
    return false;
  }
}

function openActivityFilesDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDbAvailable()) {
      reject(new Error('IndexedDB non disponibile'));
      return;
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'activityId' });
        store.createIndex('userId', 'userId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Errore apertura archivio locale'));
  });
}

async function pruneOldUserFiles(
  db: IDBDatabase,
  userId: string,
  maxPerUser: number
): Promise<void> {
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('userId');
      const req = index.getAll(IDBKeyRange.only(userId));

      req.onsuccess = () => {
        const rows = (req.result as StoredActivityFileRow[] | undefined) ?? [];
        if (rows.length > maxPerUser) {
          rows.sort((a, b) => b.savedAtMs - a.savedAtMs);
          const toDelete = rows.slice(maxPerUser);
          for (const row of toDelete) {
            store.delete(row.activityId);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function saveActivityFile(params: {
  activityId: string;
  userId: string;
  fileName: string;
  blob: Blob;
  maxPerUser?: number;
}): Promise<boolean> {
  if (!isIndexedDbAvailable()) return false;
  let db: IDBDatabase | null = null;
  try {
    const buffer = await params.blob.arrayBuffer();
    db = await openActivityFilesDb();

    const row: StoredActivityFileRow = {
      activityId: params.activityId,
      userId: params.userId,
      fileName: params.fileName,
      mimeType: params.blob.type || 'application/octet-stream',
      buffer,
      savedAtMs: Date.now(),
    };

    await new Promise<void>((resolve, reject) => {
      if (!db) {
        reject(new Error('Database locale non pronto'));
        return;
      }
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(row);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Errore salvataggio file locale'));
      tx.onabort = () => reject(tx.error ?? new Error('Salvataggio file locale annullato'));
    });

    await pruneOldUserFiles(db, params.userId, params.maxPerUser ?? DEFAULT_MAX_FILES_PER_USER);
    return true;
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

export async function getActivityFile(
  activityId: string,
  userId: string
): Promise<StoredActivityFile | null> {
  if (!isIndexedDbAvailable()) return null;
  let db: IDBDatabase | null = null;
  try {
    db = await openActivityFilesDb();
    const row = await new Promise<StoredActivityFileRow | undefined>((resolve, reject) => {
      if (!db) {
        resolve(undefined);
        return;
      }
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(activityId);
      req.onsuccess = () => resolve(req.result as StoredActivityFileRow | undefined);
      req.onerror = () => reject(req.error ?? new Error('Errore lettura file locale'));
    });

    if (!row || row.userId !== userId || !(row.buffer instanceof ArrayBuffer)) {
      return null;
    }

    return {
      activityId: row.activityId,
      userId: row.userId,
      fileName: row.fileName,
      mimeType: row.mimeType || 'application/octet-stream',
      blob: new Blob([row.buffer], { type: row.mimeType || 'application/octet-stream' }),
      savedAtMs: row.savedAtMs,
    };
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

export async function listAvailableActivityFileIds(userId: string): Promise<Set<string>> {
  const ids = new Set<string>();
  if (!isIndexedDbAvailable() || !userId) return ids;
  let db: IDBDatabase | null = null;
  try {
    db = await openActivityFilesDb();
    const keys = await new Promise<IDBValidKey[]>((resolve) => {
      if (!db) {
        resolve([]);
        return;
      }
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('userId');
      const req = index.getAllKeys(IDBKeyRange.only(userId));
      req.onsuccess = () => resolve(req.result ?? []);
      req.onerror = () => resolve([]);
    });

    for (const key of keys) {
      if (typeof key === 'string') {
        ids.add(key);
      }
    }
    return ids;
  } catch {
    return ids;
  } finally {
    db?.close();
  }
}

export async function deleteActivityFile(activityId: string): Promise<void> {
  if (!isIndexedDbAvailable() || !activityId) return;
  let db: IDBDatabase | null = null;
  try {
    db = await openActivityFilesDb();
    await new Promise<void>((resolve) => {
      if (!db) {
        resolve();
        return;
      }
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(activityId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // Non-fatal cleanup
  } finally {
    db?.close();
  }
}
