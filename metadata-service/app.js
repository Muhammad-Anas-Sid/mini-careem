// Express app factory for the Metadata service.
//
// Takes an injected SQLite `db` and `redis` client so tests can pass in-memory
// doubles while production passes real connections. This is the same dependency-
// injection pattern the Tracking service uses.

const express = require('express');
const { getFareConfig, updateFareConfig, getVehicleTypes } = require('./db');
const {
  FARE_CONFIG_KEY,
  VEHICLE_TYPES_KEY,
  getFromCache,
  setCache,
  invalidateCache,
} = require('./cache');

function createApp(db, redis) {
  const app = express();
  app.use(express.json());

  const router = express.Router();

  // ── Health ──────────────────────────────────────────────────────
  router.get('/health', (_req, res) => {
    res.json({ status: 'metadata ok' });
  });

  // ── GET /fare-config ───────────────────────────────────────────
  // Returns the current fare rates + surge/peak factor.
  // Cache-first: Redis → SQLite (on miss, populate Redis).
  router.get('/fare-config', async (_req, res) => {
    // Try cache first.
    const cached = await getFromCache(redis, FARE_CONFIG_KEY);
    if (cached) return res.json(cached);

    // Cache miss (or Redis down): read from source of truth.
    const config = getFareConfig(db);
    // Populate cache for next time (best-effort).
    await setCache(redis, FARE_CONFIG_KEY, config);
    return res.json(config);
  });

  // ── PUT /fare-config ───────────────────────────────────────────
  // Partial update of fare rates. Writes to SQLite first, then invalidates cache.
  router.put('/fare-config', async (req, res) => {
    const body = req.body || {};
    const numericFields = ['base_fare', 'per_km', 'min_fare', 'peak_factor'];
    const updates = {};

    for (const field of numericFields) {
      if (body[field] !== undefined) {
        const val = Number(body[field]);
        if (Number.isNaN(val) || val < 0) {
          return res.status(400).json({ error: `${field} must be a non-negative number` });
        }
        updates[field] = val;
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No valid fields to update. Accepted: base_fare, per_km, min_fare, peak_factor' });
    }

    // Source of truth first.
    const updated = updateFareConfig(db, updates);
    // Invalidate cache so the next read gets fresh data.
    await invalidateCache(redis, FARE_CONFIG_KEY);
    return res.json(updated);
  });

  // ── GET /surge ─────────────────────────────────────────────────
  // Convenience endpoint: returns just the peak factor.
  router.get('/surge', async (_req, res) => {
    const cached = await getFromCache(redis, FARE_CONFIG_KEY);
    const config = cached || getFareConfig(db);
    if (!cached) await setCache(redis, FARE_CONFIG_KEY, config);
    return res.json({ peak_factor: config.peak_factor });
  });

  // ── PUT /surge ─────────────────────────────────────────────────
  // Quick-update just the peak/surge factor (the hot path during rush hour).
  router.put('/surge', async (req, res) => {
    const { peak_factor } = req.body || {};
    if (peak_factor === undefined) {
      return res.status(400).json({ error: 'peak_factor is required' });
    }
    const val = Number(peak_factor);
    if (Number.isNaN(val) || val < 0) {
      return res.status(400).json({ error: 'peak_factor must be a non-negative number' });
    }

    const updated = updateFareConfig(db, { peak_factor: val });
    await invalidateCache(redis, FARE_CONFIG_KEY);
    return res.json({ peak_factor: updated.peak_factor });
  });

  // ── GET /vehicle-types ─────────────────────────────────────────
  // Returns all vehicle types with their fare modifiers.
  router.get('/vehicle-types', async (_req, res) => {
    const cached = await getFromCache(redis, VEHICLE_TYPES_KEY);
    if (cached) return res.json(cached);

    const types = getVehicleTypes(db);
    await setCache(redis, VEHICLE_TYPES_KEY, types);
    return res.json(types);
  });

  app.use('/api/metadata', router);
  return app;
}

module.exports = { createApp };
