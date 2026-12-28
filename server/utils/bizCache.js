/**
 * Lightweight per-business in-memory TTL cache to eliminate redundant
 * Firestore full-collection reads under concurrent traffic while staying
 * immediately consistent via write-through invalidation.
 */
const DEFAULT_TTL_MS = 20_000;
const MAX_ENTRIES = 1000;
const store = new Map();

function getCached(businessId, key) {
  const fullKey = `${businessId}:${key}`;
  const entry = store.get(fullKey);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    store.delete(fullKey);
    return undefined;
  }
  return entry.value;
}

function setCached(businessId, key, value, ttlMs = DEFAULT_TTL_MS) {
  if (store.size >= MAX_ENTRIES) {
    const firstKey = store.keys().next().value;
    if (firstKey !== undefined) store.delete(firstKey);
  }
  store.set(`${businessId}:${key}`, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
}

function invalidateBusinessCache(businessId) {
  if (!businessId) return;
  const prefix = `${businessId}:`;
  for (const k of store.keys()) {
    if (k.startsWith(prefix)) store.delete(k);
  }
}

function invalidateCacheKey(businessId, key) {
  if (!businessId || !key) return;
  store.delete(`${businessId}:${key}`);
}

module.exports = { getCached, setCached, invalidateBusinessCache, invalidateCacheKey };
