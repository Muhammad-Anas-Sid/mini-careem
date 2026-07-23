const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { initDb } = require('./db');
const FakeRedis = require('./fakeRedis');
const { createApp } = require('./app');
const { FARE_CONFIG_KEY, VEHICLE_TYPES_KEY } = require('./cache');

// Helper to make requests against Express app without starting a HTTP server
async function request(app, method, path, body = null) {
  return new Promise((resolve) => {
    const req = {
      method,
      url: path,
      headers: { 'content-type': 'application/json' },
      body,
    };

    let statusCode = 200;
    let headers = {};
    let responseData = '';

    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      setHeader(k, v) {
        headers[k] = v;
      },
      json(obj) {
        responseData = JSON.stringify(obj);
        this.end();
      },
      end(data) {
        if (data && !responseData) responseData = data;
        resolve({
          status: statusCode,
          headers,
          body: responseData ? JSON.parse(responseData) : null,
        });
      },
    };

    app(req, res);
  });
}

describe('Metadata Service API', () => {
  let db;
  let redis;
  let app;

  beforeEach(() => {
    db = initDb(DatabaseSync, ':memory:');
    redis = new FakeRedis();
    app = createApp(db, redis);
  });

  test('GET /api/metadata/health returns status ok', async () => {
    const res = await request(app, 'GET', '/api/metadata/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'metadata ok' });
  });

  test('GET /api/metadata/fare-config returns defaults on cold start and caches result', async () => {
    const res1 = await request(app, 'GET', '/api/metadata/fare-config');
    assert.equal(res1.status, 200);
    assert.equal(res1.body.base_fare, 100);
    assert.equal(res1.body.per_km, 45);
    assert.equal(res1.body.min_fare, 150);
    assert.equal(res1.body.peak_factor, 1.0);

    // Verify it is cached in Redis
    const cachedRaw = await redis.get(FARE_CONFIG_KEY);
    assert.ok(cachedRaw);
    const cached = JSON.parse(cachedRaw);
    assert.equal(cached.base_fare, 100);
  });

  test('PUT /api/metadata/fare-config updates rates and invalidates cache', async () => {
    // Initial fetch to cache
    await request(app, 'GET', '/api/metadata/fare-config');
    assert.ok(await redis.get(FARE_CONFIG_KEY));

    // Update base_fare and peak_factor
    const updateRes = await request(app, 'PUT', '/api/metadata/fare-config', {
      base_fare: 120,
      peak_factor: 1.5,
    });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.body.base_fare, 120);
    assert.equal(updateRes.body.peak_factor, 1.5);

    // Cache should have been invalidated (deleted)
    assert.equal(await redis.get(FARE_CONFIG_KEY), null);

    // Subsequent GET should retrieve updated values from SQLite and re-cache
    const getRes = await request(app, 'GET', '/api/metadata/fare-config');
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.base_fare, 120);
    assert.equal(getRes.body.peak_factor, 1.5);
  });

  test('PUT /api/metadata/surge updates peak factor explicitly', async () => {
    const surgeRes = await request(app, 'PUT', '/api/metadata/surge', { peak_factor: 2.0 });
    assert.equal(surgeRes.status, 200);
    assert.equal(surgeRes.body.peak_factor, 2.0);

    const getSurgeRes = await request(app, 'GET', '/api/metadata/surge');
    assert.equal(getSurgeRes.status, 200);
    assert.equal(getSurgeRes.body.peak_factor, 2.0);
  });

  test('PUT /api/metadata/fare-config validates input types', async () => {
    const invalidRes = await request(app, 'PUT', '/api/metadata/fare-config', { base_fare: -50 });
    assert.equal(invalidRes.status, 400);
    assert.ok(invalidRes.body.error);

    const emptyRes = await request(app, 'PUT', '/api/metadata/fare-config', {});
    assert.equal(emptyRes.status, 400);
  });

  test('GET /api/metadata/vehicle-types returns supported vehicle types with fare modifiers', async () => {
    const res = await request(app, 'GET', '/api/metadata/vehicle-types');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body));
    assert.equal(res.body.length, 4);
    assert.equal(res.body[0].code, 'BIKE');
    assert.equal(res.body[0].fare_modifier, 0.7);

    // Cache check
    assert.ok(await redis.get(VEHICLE_TYPES_KEY));
  });

  test('Graceful degradation: service functions if Redis throws errors', async () => {
    // Failing Redis stub
    const brokenRedis = {
      async get() { throw new Error('Redis connection refused'); },
      async set() { throw new Error('Redis connection refused'); },
      async del() { throw new Error('Redis connection refused'); },
    };
    const appWithBrokenRedis = createApp(db, brokenRedis);

    // GET should still succeed from SQLite
    const getRes = await request(appWithBrokenRedis, 'GET', '/api/metadata/fare-config');
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.base_fare, 100);

    // PUT should still succeed writing to SQLite
    const putRes = await request(appWithBrokenRedis, 'PUT', '/api/metadata/fare-config', { base_fare: 150 });
    assert.equal(putRes.status, 200);
    assert.equal(putRes.body.base_fare, 150);
  });
});
