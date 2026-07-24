// Redis caching layer with graceful degradation.
//
// Strategy: write-through invalidation with a short backup TTL.
//
// On read:  check Redis → if hit, return cached. If miss, read from SQLite,
//           write to Redis with TTL, return.
// On write: write to SQLite first (source of truth), then DEL the Redis key
//           so the next read re-populates with fresh data.
// If Redis is down: catch the error, log a warning, fall back to SQLite.
//           The service never errors out — it just runs slower.
//
// The 60-second TTL is a safety net: if a DEL fails silently, the cache still
// refreshes within a minute. With explicit invalidation, changes normally
// propagate on the very next request.

const CACHE_TTL = 60; // seconds

const FARE_CONFIG_KEY = 'metadata:fare_config';
const VEHICLE_TYPES_KEY = 'metadata:vehicle_types';

/**
 * Try to get a value from Redis. Returns null on miss or if Redis is down.
 */
async function getFromCache(redis, key) {
  try {
    const raw = await redis.get(key);
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    console.warn(`[cache] Redis GET failed for ${key}, falling back to DB:`, err.message);
    return null;
  }
}

/**
 * Write a value to Redis with TTL. Silently swallows errors.
 */
async function setCache(redis, key, value) {
  try {
    await redis.set(key, JSON.stringify(value), 'EX', CACHE_TTL);
  } catch (err) {
    console.warn(`[cache] Redis SET failed for ${key}:`, err.message);
  }
}

/**
 * Delete a key from Redis (immediate invalidation). Silently swallows errors.
 */
async function invalidateCache(redis, key) {
  try {
    await redis.del(key);
  } catch (err) {
    console.warn(`[cache] Redis DEL failed for ${key}:`, err.message);
  }
}

module.exports = {
  CACHE_TTL,
  FARE_CONFIG_KEY,
  VEHICLE_TYPES_KEY,
  getFromCache,
  setCache,
  invalidateCache,
};
