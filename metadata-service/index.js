// Production entry point: wire real SQLite (node:sqlite) and Redis into the app and listen.
const { DatabaseSync } = require('node:sqlite');
const Redis = require('ioredis');
const path = require('path');
const { initDb } = require('./db');
const { createApp } = require('./app');

const port = process.env.PORT || 8084;
const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
const dbPath = process.env.DB_PATH || path.join(__dirname, 'metadata.db');

const db = initDb(DatabaseSync, dbPath);
const redis = new Redis(redisUrl, {
  connectTimeout: 1000,       // give up connecting after 1s instead of hanging
  maxRetriesPerRequest: 1,    // fail a command after 1 retry instead of queuing forever
  retryStrategy: () => null,  // don't keep trying to reconnect in the background
  enableOfflineQueue: false,  // reject immediately if not connected, instead of queuing
});

redis.on('error', (err) => {
  console.warn('[Redis] Client error:', err.message);
});

const app = createApp(db, redis);

app.listen(port, () => {
  console.log(`Metadata service listening on :${port}`);
});
