export interface CacheEntry {
  readonly key: string;
  readonly score: number;
}

export interface CacheBatchWriter {
  set(docRef: string, entry: CacheEntry): void;
  commit(): Promise<void>;
}

export interface CacheStore {
  getAll(...docRefs: string[]): Promise<Array<{ data(): CacheEntry | undefined }>>;
  batch(): CacheBatchWriter;
}

export interface CollectionRef {
  doc(key: string): string;
}

type LookupContext = {
  keys: string[];
  resolved: Map<string, number>;
  signal: AbortSignal;
  store: CacheStore;
  collection: CollectionRef;
};

const READ_CHUNK_SIZE = 400;
const FETCH_CONCURRENCY = 8;
const MAX_UNCACHED_LOOKUPS = 200;
const BUDGET_MS = 30_000;

async function fetchRemoteScore(key: string, signal: AbortSignal): Promise<number> {
  const response = await fetch(`https://scores.example.internal/lookup/${encodeURIComponent(key)}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  });
  if (!response.ok) {
    throw new Error(`Lookup unavailable (${response.status})`);
  }
  const body = (await response.json()) as { score: number };
  return body.score;
}

export async function resolveScoresWithCache(
  context: LookupContext,
): Promise<Map<string, number>> {
  await loadCachedScores(context);
  await fetchMissingScores(context);
  return context.resolved;
}

async function loadCachedScores({
  store,
  collection,
  keys,
  resolved,
}: LookupContext): Promise<void> {
  for (let offset = 0; offset < keys.length; offset += READ_CHUNK_SIZE) {
    const chunk = keys.slice(offset, offset + READ_CHUNK_SIZE);
    const snapshots = await store.getAll(...chunk.map((key) => collection.doc(key)));
    snapshots.forEach((snapshot, index) => {
      const cached = snapshot.data();
      if (cached && cached.key === chunk[index]) {
        resolved.set(chunk[index], cached.score);
      }
    });
  }
}

async function fetchMissingScores({
  store,
  collection,
  keys,
  resolved,
  signal,
}: LookupContext): Promise<void> {
  const pending = keys
    .filter((key) => !resolved.has(key))
    .slice(0, MAX_UNCACHED_LOOKUPS);
  const budget = AbortSignal.any([signal, AbortSignal.timeout(BUDGET_MS)]);
  let failure: unknown;

  for (let offset = 0; offset < pending.length; offset += FETCH_CONCURRENCY) {
    if (budget.aborted) break;
    const chunk = pending.slice(offset, offset + FETCH_CONCURRENCY);
    const outcomes = await Promise.allSettled(
      chunk.map((key) => fetchRemoteScore(key, budget)),
    );
    const batch = store.batch();
    let writes = 0;
    outcomes.forEach((outcome, index) => {
      if (outcome.status === 'rejected') {
        if (!budget.aborted) failure ??= outcome.reason;
        return;
      }
      resolved.set(chunk[index], outcome.value);
      batch.set(collection.doc(chunk[index]), {
        key: chunk[index],
        score: outcome.value,
      });
      writes += 1;
    });
    if (writes) await batch.commit();
  }

  if (failure) throw failure;
}
