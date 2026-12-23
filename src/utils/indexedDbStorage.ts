import { Transaction, Category, UserProfile, RecurringBill, Client, InvoiceRecord } from '../types';
import { DEFAULT_CATEGORIES, DEFAULT_PROFILE, STORAGE_KEYS } from './financeUtils';

const DB_NAME = 'BusinessExpenseTrackerDB';
const DB_VERSION = 3;
const WORKSPACE_USER_ID_KEY = 'bet_workspace_user_id_v1';
const LAST_SAVED_KEY = 'bet_storage_last_saved_at';

export interface StoragePersistResult {
  ok: boolean;
  persistedTo: 'indexeddb' | 'localStorage' | 'none';
  error?: string;
  quotaExceeded?: boolean;
}

export interface StorageHealthInfo {
  indexedDbAvailable: boolean;
  isPersisted: boolean;
  usageBytes: number | null;
  quotaBytes: number | null;
  lastSavedAt: string | null;
}

export interface DBSchema {
  transactions: Transaction[];
  categories: Category[];
  profile: UserProfile;
  recurringBills: RecurringBill[];
  clients: Client[];
  invoices: InvoiceRecord[];
  storageWarning?: string;
}

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = String((err as any).name || '');
  const code = Number((err as any).code || 0);
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || code === 22 || code === 1014;
}

function normalizeBusinessId(businessId?: string): string {
  const cleaned = (businessId || 'default').trim();
  return cleaned || 'default';
}

function getProfileRecordId(businessId: string): string {
  return businessId === 'default' ? 'current' : `biz:${businessId}`;
}

function getLocalStorageKey(baseKey: string, businessId: string): string {
  return businessId === 'default' ? baseKey : `${baseKey}_${businessId}`;
}

/**
 * Generates or retrieves a stable workspace UUID used to associate subscriptions
 * in the persistent billing database without requiring a separate cloud login.
 */
export const getOrCreateWorkspaceUserId = (): string => {
  if (typeof window === 'undefined') return 'anon_workspace';
  try {
    const existing = localStorage.getItem(WORKSPACE_USER_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,80}$/.test(existing)) {
      return existing;
    }
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `ws_${crypto.randomUUID().replace(/-/g, '')}`
        : `ws_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
    localStorage.setItem(WORKSPACE_USER_ID_KEY, id);
    return id;
  } catch {
    return `ws_${Date.now()}`;
  }
};

/**
 * Requests browser persistent storage so IndexedDB is protected from automatic eviction
 * under low-disk conditions.
 */
export const requestPersistentStorage = async (): Promise<boolean> => {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
      const alreadyPersisted = await navigator.storage.persisted?.();
      if (alreadyPersisted) return true;
      return await navigator.storage.persist();
    }
  } catch {
    // Non-fatal: browser may not support storage.persist()
  }
  return false;
};

/**
 * Returns honest local storage quota & persistence diagnostics.
 */
export const getStorageHealth = async (): Promise<StorageHealthInfo> => {
  const indexedDbAvailable = typeof window !== 'undefined' && Boolean(window.indexedDB);
  let isPersisted = false;
  let usageBytes: number | null = null;
  let quotaBytes: number | null = null;

  try {
    if (typeof navigator !== 'undefined' && navigator.storage) {
      if (typeof navigator.storage.persisted === 'function') {
        isPersisted = await navigator.storage.persisted();
      }
      if (typeof navigator.storage.estimate === 'function') {
        const est = await navigator.storage.estimate();
        usageBytes = typeof est.usage === 'number' ? est.usage : null;
        quotaBytes = typeof est.quota === 'number' ? est.quota : null;
      }
    }
  } catch {
    // Ignore estimate failure
  }

  let lastSavedAt: string | null = null;
  try {
    lastSavedAt = localStorage.getItem(LAST_SAVED_KEY);
  } catch {
    lastSavedAt = null;
  }

  return { indexedDbAvailable, isPersisted, usageBytes, quotaBytes, lastSavedAt };
};

/**
 * Open or upgrade the IndexedDB database with backward-compatible v3 migrations.
 * Never deletes or clears existing object stores or user data.
 */
const openDB = (): Promise<IDBDatabase> => {
  if (cachedDbPromise) {
    return cachedDbPromise;
  }

  cachedDbPromise = new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      cachedDbPromise = null;
      reject(new Error('IndexedDB is not available in this environment.'));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      const upgradeTx = (event.target as IDBOpenDBRequest).transaction;

      // Transactions store
      let txStore: IDBObjectStore;
      if (!db.objectStoreNames.contains('transactions')) {
        txStore = db.createObjectStore('transactions', { keyPath: 'id' });
      } else {
        txStore = upgradeTx!.objectStore('transactions');
      }
      if (!txStore.indexNames.contains('date')) txStore.createIndex('date', 'date', { unique: false });
      if (!txStore.indexNames.contains('type')) txStore.createIndex('type', 'type', { unique: false });
      if (!txStore.indexNames.contains('category')) txStore.createIndex('category', 'category', { unique: false });
      if (!txStore.indexNames.contains('clientId')) txStore.createIndex('clientId', 'clientId', { unique: false });
      if (!txStore.indexNames.contains('account')) txStore.createIndex('account', 'account', { unique: false });
      if (!txStore.indexNames.contains('businessId')) txStore.createIndex('businessId', 'businessId', { unique: false });

      // Categories store
      let catStore: IDBObjectStore;
      if (!db.objectStoreNames.contains('categories')) {
        catStore = db.createObjectStore('categories', { keyPath: 'id' });
      } else {
        catStore = upgradeTx!.objectStore('categories');
      }
      if (!catStore.indexNames.contains('businessId')) catStore.createIndex('businessId', 'businessId', { unique: false });

      // Recurring bills store
      let billStore: IDBObjectStore;
      if (!db.objectStoreNames.contains('recurring_bills')) {
        billStore = db.createObjectStore('recurring_bills', { keyPath: 'id' });
      } else {
        billStore = upgradeTx!.objectStore('recurring_bills');
      }
      if (!billStore.indexNames.contains('businessId')) billStore.createIndex('businessId', 'businessId', { unique: false });

      // Profiles store (keyed by 'current' for default workspace and 'biz:<id>' for extra businesses)
      if (!db.objectStoreNames.contains('profiles')) {
        db.createObjectStore('profiles', { keyPath: 'id' });
      }

      // Dedicated receipts binary/dataURL store (avoids 5MB localStorage limits)
      if (!db.objectStoreNames.contains('receipts')) {
        db.createObjectStore('receipts', { keyPath: 'id' });
      }

      // Clients store
      let clientStore: IDBObjectStore;
      if (!db.objectStoreNames.contains('clients')) {
        clientStore = db.createObjectStore('clients', { keyPath: 'id' });
      } else {
        clientStore = upgradeTx!.objectStore('clients');
      }
      if (!clientStore.indexNames.contains('name')) clientStore.createIndex('name', 'name', { unique: false });
      if (!clientStore.indexNames.contains('businessId')) clientStore.createIndex('businessId', 'businessId', { unique: false });

      // New v3 stores (backward-compatible additions)
      if (!db.objectStoreNames.contains('invoices')) {
        const invStore = db.createObjectStore('invoices', { keyPath: 'id' });
        invStore.createIndex('businessId', 'businessId', { unique: false });
        invStore.createIndex('clientId', 'clientId', { unique: false });
        invStore.createIndex('issueDate', 'issueDate', { unique: false });
      }

      if (!db.objectStoreNames.contains('safety_snapshots')) {
        db.createObjectStore('safety_snapshots', { keyPath: 'id' });
      }

      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };

    request.onblocked = () => {
      console.warn('[Storage Layer] IndexedDB upgrade blocked by another open tab. Please close other tabs and reload.');
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        cachedDbPromise = null;
      };
      db.onclose = () => {
        cachedDbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      cachedDbPromise = null;
      reject(request.error || new Error('Failed to open IndexedDB database.'));
    };
  });

  return cachedDbPromise;
};

const getAllFromStore = async <T>(storeName: string): Promise<T[]> => {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, 'readonly');
    const store = transaction.objectStore(storeName);
    const request = store.getAll();
    request.onsuccess = () => resolve((request.result || []) as T[]);
    request.onerror = () => reject(request.error || new Error(`Failed reading ${storeName}`));
    transaction.onabort = () => reject(transaction.error || new Error(`Aborted reading ${storeName}`));
  });
};

/**
 * Replaces ONLY records belonging to the specified businessId in a single atomic transaction.
 * Other business workspaces in the same object store are preserved untouched.
 */
const replaceBusinessRecordsInStore = async <T extends { id: string; businessId?: string }>(
  storeName: string,
  items: T[],
  businessId: string
): Promise<void> => {
  const targetBiz = normalizeBusinessId(businessId);
  const db = await openDB();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, 'readwrite');
    const store = transaction.objectStore(storeName);

    const existingReq = store.getAll();
    existingReq.onsuccess = () => {
      const existing = (existingReq.result || []) as T[];
      const incomingIds = new Set(items.map((item) => item.id));

      // Delete only records belonging to targetBiz that are no longer in `items`
      for (const rec of existing) {
        const recBiz = normalizeBusinessId(rec.businessId);
        if (recBiz === targetBiz && !incomingIds.has(rec.id)) {
          store.delete(rec.id);
        }
      }

      // Put all incoming records tagged with targetBiz
      for (const item of items) {
        store.put({ ...item, businessId: targetBiz });
      }
    };
    existingReq.onerror = () => reject(existingReq.error || new Error(`Failed scanning ${storeName}`));

    transaction.oncomplete = () => {
      try {
        localStorage.setItem(LAST_SAVED_KEY, new Date().toISOString());
      } catch {
        // Ignore non-fatal timestamp error
      }
      resolve();
    };
    transaction.onerror = () => reject(transaction.error || new Error(`Failed writing ${storeName}`));
    transaction.onabort = () => reject(transaction.error || new Error(`Transaction aborted on ${storeName}`));
  });
};

const putSingleProfileRecord = async (recordId: string, profile: UserProfile): Promise<void> => {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('profiles', 'readwrite');
    const store = transaction.objectStore('profiles');
    store.put({ id: recordId, profile });
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('Failed saving profile'));
    transaction.onabort = () => reject(transaction.error || new Error('Aborted saving profile'));
  });
};

function stripInlineReceiptsForMirror(txs: Transaction[]): Transaction[] {
  return txs.map((t) => {
    if (t.receipt && t.receipt.length > 1000) {
      return { ...t, receipt: undefined };
    }
    return t;
  });
}

async function persistScopedStore<T extends { id: string; businessId?: string }>(
  storeName: string,
  localStorageBaseKey: string,
  items: T[],
  businessId: string,
  mirrorTransform?: (list: T[]) => T[]
): Promise<StoragePersistResult> {
  const targetBiz = normalizeBusinessId(businessId);
  const mirrorKey = getLocalStorageKey(localStorageBaseKey, targetBiz);
  let idbOk = false;
  let idbErr: unknown = null;

  try {
    await replaceBusinessRecordsInStore(storeName, items, targetBiz);
    idbOk = true;
  } catch (err) {
    idbErr = err;
    console.error(`[Storage Layer] IndexedDB write failed for ${storeName}:`, err);
  }

  let lsOk = false;
  let lsErr: unknown = null;
  try {
    const toMirror = mirrorTransform ? mirrorTransform(items) : items;
    localStorage.setItem(mirrorKey, JSON.stringify(toMirror));
    lsOk = true;
  } catch (err) {
    lsErr = err;
    if (!idbOk) {
      console.error(`[Storage Layer] localStorage fallback failed for ${mirrorKey}:`, err);
    }
  }

  if (idbOk) {
    return { ok: true, persistedTo: 'indexeddb' };
  }
  if (lsOk) {
    return {
      ok: true,
      persistedTo: 'localStorage',
      error: `IndexedDB unavailable; saved backup mirror in localStorage (${String((idbErr as any)?.message || idbErr)}).`,
      quotaExceeded: isQuotaError(idbErr),
    };
  }
  return {
    ok: false,
    persistedTo: 'none',
    error: `Failed to save ${storeName}. Storage may be full or restricted.`,
    quotaExceeded: isQuotaError(idbErr) || isQuotaError(lsErr),
  };
}

/**
 * Loads all durable data for the given businessId with lossless backward-compatible
 * migration from localStorage. Never seeds fake/demo data and never silently wipes records.
 */
export const loadDurableData = async (businessId: string = 'default'): Promise<DBSchema> => {
  const targetBiz = normalizeBusinessId(businessId);
  const profileRecordId = getProfileRecordId(targetBiz);
  const workspaceUserId = getOrCreateWorkspaceUserId();

  // Kick off persistent storage request in background
  requestPersistentStorage().catch(() => {});

  try {
    const [allTxs, allCats, allBills, allProfiles, allClients, allInvoices] = await Promise.all([
      getAllFromStore<Transaction>('transactions'),
      getAllFromStore<Category>('categories'),
      getAllFromStore<RecurringBill>('recurring_bills'),
      getAllFromStore<{ id: string; profile: UserProfile }>('profiles'),
      getAllFromStore<Client>('clients'),
      getAllFromStore<InvoiceRecord>('invoices'),
    ]);

    let txs = allTxs.filter((t) => normalizeBusinessId(t.businessId) === targetBiz);
    let cats = allCats.filter((c) => normalizeBusinessId(c.businessId) === targetBiz);
    let bills = allBills.filter((b) => normalizeBusinessId(b.businessId) === targetBiz);
    let clients = allClients.filter((c) => normalizeBusinessId(c.businessId) === targetBiz);
    const invoices = allInvoices.filter((inv) => normalizeBusinessId(inv.businessId) === targetBiz);
    let activeProfile = allProfiles.find((p) => p.id === profileRecordId)?.profile;

    // Backward-compatible migration from localStorage (read-only until verified persisted)
    const lsTxKey = getLocalStorageKey(STORAGE_KEYS.TRANSACTIONS, targetBiz);
    const lsCatKey = getLocalStorageKey(STORAGE_KEYS.CATEGORIES, targetBiz);
    const lsProfKey = getLocalStorageKey(STORAGE_KEYS.PROFILE, targetBiz);
    const lsClientKey = getLocalStorageKey(STORAGE_KEYS.CLIENTS, targetBiz);
    const lsBillsKey = getLocalStorageKey('finance_app_recurring_bills', targetBiz);

    if (txs.length === 0) {
      const migratedTxs = safeJsonParse<Transaction[]>(localStorage.getItem(lsTxKey), []);
      if (Array.isArray(migratedTxs) && migratedTxs.length > 0) {
        txs = migratedTxs.map((t) => ({ ...t, businessId: targetBiz }));
        await replaceBusinessRecordsInStore('transactions', txs, targetBiz);
      }
    }

    if (cats.length === 0) {
      const migratedCats = safeJsonParse<Category[]>(localStorage.getItem(lsCatKey), []);
      if (Array.isArray(migratedCats) && migratedCats.length > 0) {
        cats = migratedCats.map((c) => ({ ...c, businessId: targetBiz }));
        await replaceBusinessRecordsInStore('categories', cats, targetBiz);
      }
    }

    if (clients.length === 0) {
      const migratedClients = safeJsonParse<Client[]>(localStorage.getItem(lsClientKey), []);
      if (Array.isArray(migratedClients) && migratedClients.length > 0) {
        clients = migratedClients.map((c) => ({ ...c, businessId: targetBiz }));
        await replaceBusinessRecordsInStore('clients', clients, targetBiz);
      }
    }

    if (bills.length === 0) {
      const migratedBills = safeJsonParse<RecurringBill[]>(localStorage.getItem(lsBillsKey), []);
      if (Array.isArray(migratedBills) && migratedBills.length > 0) {
        bills = migratedBills.map((b) => ({ ...b, businessId: targetBiz }));
        await replaceBusinessRecordsInStore('recurring_bills', bills, targetBiz);
      }
    }

    if (!activeProfile) {
      const migratedProf = safeJsonParse<UserProfile | null>(localStorage.getItem(lsProfKey), null);
      if (migratedProf && typeof migratedProf === 'object') {
        activeProfile = {
          ...migratedProf,
          workspaceUserId: migratedProf.workspaceUserId || workspaceUserId,
        };
        await putSingleProfileRecord(profileRecordId, activeProfile);
      }
    } else if (!activeProfile.workspaceUserId) {
      activeProfile = { ...activeProfile, workspaceUserId };
    }

    return {
      transactions: txs,
      categories: cats.length > 0 ? cats : DEFAULT_CATEGORIES.map((c) => ({ ...c, businessId: targetBiz })),
      profile: activeProfile || { ...DEFAULT_PROFILE, workspaceUserId },
      recurringBills: bills,
      clients,
      invoices,
    };
  } catch (err) {
    console.error('[Storage Layer] IndexedDB read failed; falling back to localStorage mirror without wiping IndexedDB:', err);
    const lsTxKey = getLocalStorageKey(STORAGE_KEYS.TRANSACTIONS, targetBiz);
    const lsCatKey = getLocalStorageKey(STORAGE_KEYS.CATEGORIES, targetBiz);
    const lsProfKey = getLocalStorageKey(STORAGE_KEYS.PROFILE, targetBiz);
    const lsClientKey = getLocalStorageKey(STORAGE_KEYS.CLIENTS, targetBiz);
    const lsBillsKey = getLocalStorageKey('finance_app_recurring_bills', targetBiz);

    const storedTxs = safeJsonParse<Transaction[]>(localStorage.getItem(lsTxKey), []);
    const storedCats = safeJsonParse<Category[]>(localStorage.getItem(lsCatKey), []);
    const storedProf = safeJsonParse<UserProfile | null>(localStorage.getItem(lsProfKey), null);
    const storedClients = safeJsonParse<Client[]>(localStorage.getItem(lsClientKey), []);
    const storedBills = safeJsonParse<RecurringBill[]>(localStorage.getItem(lsBillsKey), []);

    return {
      transactions: Array.isArray(storedTxs) ? storedTxs : [],
      categories: Array.isArray(storedCats) && storedCats.length > 0 ? storedCats : DEFAULT_CATEGORIES,
      profile: storedProf ? { ...storedProf, workspaceUserId: storedProf.workspaceUserId || workspaceUserId } : { ...DEFAULT_PROFILE, workspaceUserId },
      recurringBills: Array.isArray(storedBills) ? storedBills : [],
      clients: Array.isArray(storedClients) ? storedClients : [],
      invoices: [],
      storageWarning: 'Browser IndexedDB could not be opened. Running in fallback read mode from localStorage mirror; export a JSON backup immediately.',
    };
  }
};

export const persistTransactions = async (
  txs: Transaction[],
  businessId: string = 'default'
): Promise<StoragePersistResult> => {
  return persistScopedStore('transactions', STORAGE_KEYS.TRANSACTIONS, txs, businessId, stripInlineReceiptsForMirror);
};

export const persistCategories = async (
  cats: Category[],
  businessId: string = 'default'
): Promise<StoragePersistResult> => {
  return persistScopedStore('categories', STORAGE_KEYS.CATEGORIES, cats, businessId);
};

export const persistProfile = async (
  profile: UserProfile,
  businessId: string = 'default'
): Promise<StoragePersistResult> => {
  const targetBiz = normalizeBusinessId(businessId);
  const recordId = getProfileRecordId(targetBiz);
  const mirrorKey = getLocalStorageKey(STORAGE_KEYS.PROFILE, targetBiz);

  let idbOk = false;
  let idbErr: unknown = null;
  try {
    await putSingleProfileRecord(recordId, profile);
    idbOk = true;
  } catch (err) {
    idbErr = err;
    console.error('[Storage Layer] IndexedDB profile save failed:', err);
  }

  let lsOk = false;
  try {
    localStorage.setItem(mirrorKey, JSON.stringify(profile));
    lsOk = true;
  } catch (err) {
    if (!idbOk) console.error('[Storage Layer] localStorage profile mirror save failed:', err);
  }

  if (idbOk) return { ok: true, persistedTo: 'indexeddb' };
  if (lsOk) {
    return {
      ok: true,
      persistedTo: 'localStorage',
      error: `IndexedDB profile save failed (${String((idbErr as any)?.message || idbErr)}).`,
    };
  }
  return {
    ok: false,
    persistedTo: 'none',
    error: 'Failed to save workspace profile. Browser storage may be full or blocked.',
    quotaExceeded: isQuotaError(idbErr),
  };
};

export const persistRecurringBills = async (
  bills: RecurringBill[],
  businessId: string = 'default'
): Promise<StoragePersistResult> => {
  return persistScopedStore('recurring_bills', 'finance_app_recurring_bills', bills, businessId);
};

export const persistClients = async (
  clients: Client[],
  businessId: string = 'default'
): Promise<StoragePersistResult> => {
  return persistScopedStore('clients', STORAGE_KEYS.CLIENTS, clients, businessId);
};

export const persistInvoices = async (
  invoices: InvoiceRecord[],
  businessId: string = 'default'
): Promise<StoragePersistResult> => {
  return persistScopedStore('invoices', 'finance_app_invoices', invoices, businessId);
};

/**
 * Deletes all IndexedDB records belonging to a deleted secondary business workspace.
 */
export const deleteBusinessWorkspaceData = async (businessId: string): Promise<void> => {
  const targetBiz = normalizeBusinessId(businessId);
  if (targetBiz === 'default') return;

  try {
    await Promise.all([
      replaceBusinessRecordsInStore<Transaction>('transactions', [], targetBiz),
      replaceBusinessRecordsInStore<Category>('categories', [], targetBiz),
      replaceBusinessRecordsInStore<RecurringBill>('recurring_bills', [], targetBiz),
      replaceBusinessRecordsInStore<Client>('clients', [], targetBiz),
      replaceBusinessRecordsInStore<InvoiceRecord>('invoices', [], targetBiz),
    ]);
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('profiles', 'readwrite');
      tx.objectStore('profiles').delete(getProfileRecordId(targetBiz));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[Storage Layer] Error deleting business workspace records:', err);
  }
};

/**
 * Stores high-resolution receipt image or PDF directly in IndexedDB `receipts` object store
 * to prevent 5MB localStorage quota failures.
 */
export const persistReceiptImage = async (id: string, base64Data: string): Promise<StoragePersistResult> => {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('receipts', 'readwrite');
      const store = transaction.objectStore('receipts');
      store.put({ id, data: base64Data, timestamp: new Date().toISOString() });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('Failed to store receipt'));
      transaction.onabort = () => reject(transaction.error || new Error('Aborted storing receipt'));
    });
    return { ok: true, persistedTo: 'indexeddb' };
  } catch (err) {
    console.error('[Storage Layer] Failed to persist receipt attachment in IndexedDB:', err);
    return {
      ok: false,
      persistedTo: 'none',
      error: isQuotaError(err)
        ? 'Browser storage quota exceeded while saving receipt attachment.'
        : 'Could not save receipt attachment to IndexedDB.',
      quotaExceeded: isQuotaError(err),
    };
  }
};

export const getReceiptImage = async (id: string): Promise<string | null> => {
  try {
    const db = await openDB();
    return await new Promise((resolve) => {
      const transaction = db.transaction('receipts', 'readonly');
      const store = transaction.objectStore('receipts');
      const req = store.get(id);
      req.onsuccess = () => resolve(req.result?.data || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
};

export const getAllReceiptImages = async (): Promise<Record<string, string>> => {
  try {
    const items = await getAllFromStore<{ id: string; data: string }>('receipts');
    const map: Record<string, string> = {};
    for (const item of items) {
      if (item?.id && item?.data) {
        map[item.id] = item.data;
      }
    }
    return map;
  } catch {
    return {};
  }
};

export const deleteReceiptImage = async (id: string): Promise<void> => {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('receipts', 'readwrite');
      transaction.objectStore('receipts').delete(id);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  } catch (err) {
    console.warn('[Storage Layer] Failed to delete receipt image:', err);
  }
};

export const clearAllReceiptImages = async (): Promise<void> => {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('receipts', 'readwrite');
      const store = transaction.objectStore('receipts');
      store.clear();
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  } catch (err) {
    console.warn('[Storage Layer] Failed to clear receipt images from IndexedDB:', err);
  }
};

/**
 * Stores a pre-restore safety snapshot inside IndexedDB so large workspaces never
 * hit the 5MB localStorage limit.
 */
export const saveSafetySnapshot = async (snapshot: Record<string, unknown>): Promise<boolean> => {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('safety_snapshots', 'readwrite');
      tx.objectStore('safety_snapshots').put({ id: 'pre_restore_latest', ...snapshot });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch (err) {
    console.warn('[Storage Layer] Could not save safety snapshot to IndexedDB:', err);
    return false;
  }
};
