export interface StoreOwner {
  readonly tenantId: string;
  openCacheStore(): { store: CacheStore; collection: CollectionRef };
}

export interface CacheStore {
  getAll(...docRefs: string[]): Promise<Array<{ data(): { key: string; value: number } | undefined }>>;
  set(docRef: string, payload: { key: string; value: number }): Promise<void>;
}

export interface CollectionRef {
  doc(key: string): string;
}

type BatchContext = {
  keys: string[];
  resolved: Map<string, number>;
  signal: AbortSignal;
  store: CacheStore;
  collection: CollectionRef;
};

export async function lookupValues(
  owner: StoreOwner,
  keys: string[],
  signal: AbortSignal,
): Promise<Map<string, number>> {
  const resolved = new Map<string, number>();
  const { store, collection } = owner.openCacheStore();
  const context: BatchContext = { keys, resolved, signal, store, collection };
  await loadCached(context);
  await fetchMissing(context);
  return resolved;
}

async function loadCached({
  keys,
  resolved,
  store,
  collection,
}: BatchContext): Promise<void> {
  const snapshots = await store.getAll(...keys.map((key) => collection.doc(key)));
  snapshots.forEach((snapshot, index) => {
    const entry = snapshot.data();
    if (entry && entry.key === keys[index]) {
      resolved.set(keys[index], entry.value);
    }
  });
}

async function fetchMissing({
  keys,
  resolved,
  signal,
  store,
  collection,
}: BatchContext): Promise<void> {
  const missing = keys.filter((key) => !resolved.has(key));
  for (const key of missing) {
    signal.throwIfAborted();
    const computed = key.length;
    resolved.set(key, computed);
    await store.set(collection.doc(key), { key, value: computed });
  }
}
