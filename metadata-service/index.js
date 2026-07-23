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
const redis = new Redis(redisUrl);

redis.on('error', (err) => {
  console.warn('[Redis] Client error:', err.message);
});

const app = createApp(db, redis);

app.listen(port, () => {
  console.log(`Metadata service listening on :${port}`);
});
