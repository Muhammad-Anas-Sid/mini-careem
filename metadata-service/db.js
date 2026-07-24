// SQLite source-of-truth layer for metadata using Node's built-in node:sqlite module.
//
// The metadata is a handful of config values (fare rates, surge factor). SQLite
// is the right choice because it needs no server process, no container, and zero
// setup — it just lives as a file inside the service. In tests we use ':memory:'.

const { DatabaseSync } = require('node:sqlite');

const SEED_SQL = `
  CREATE TABLE IF NOT EXISTS fare_config (
    id           INTEGER PRIMARY KEY CHECK (id = 1),
    base_fare    REAL    NOT NULL DEFAULT 100,
    per_km       REAL    NOT NULL DEFAULT 45,
    min_fare     REAL    NOT NULL DEFAULT 150,
    peak_factor  REAL    NOT NULL DEFAULT 1.0,
    updated_at   TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  INSERT OR IGNORE INTO fare_config (id) VALUES (1);

  CREATE TABLE IF NOT EXISTS vehicle_types (
    code          TEXT PRIMARY KEY,
    label         TEXT NOT NULL,
    fare_modifier REAL NOT NULL DEFAULT 1.0
  );
  INSERT OR IGNORE INTO vehicle_types (code, label, fare_modifier) VALUES
    ('BIKE',     'Bike',     0.7),
    ('RICKSHAW', 'Rickshaw', 0.85),
    ('CAR',      'Car',      1.0),
    ('SUV',      'SUV',      1.4);
`;

/** Initialise the database schema and seed defaults. */
function initDb(DatabaseClass, pathOrMemory) {
  const DbConstructor = DatabaseClass || DatabaseSync;
  const db = new DbConstructor(pathOrMemory);
  try {
    db.exec('PRAGMA journal_mode = WAL;');
  } catch (_) {
    // In-memory or fallback mode
  }
  db.exec(SEED_SQL);
  return db;
}

/** Read the current fare configuration (always exactly one row). */
function getFareConfig(db) {
  return db.prepare('SELECT base_fare, per_km, min_fare, peak_factor, updated_at FROM fare_config WHERE id = 1').get();
}

/**
 * Partially update fare configuration. Only the keys present in `updates` are
 * changed. Returns the full updated row.
 */
function updateFareConfig(db, updates) {
  const allowed = ['base_fare', 'per_km', 'min_fare', 'peak_factor'];
  const sets = [];
  const values = [];

  for (const key of allowed) {
    if (updates[key] !== undefined) {
      sets.push(`${key} = ?`);
      values.push(updates[key]);
    }
  }
  if (sets.length === 0) return getFareConfig(db);

  sets.push("updated_at = datetime('now')");
  const sql = `UPDATE fare_config SET ${sets.join(', ')} WHERE id = 1`;
  db.prepare(sql).run(...values);
  return getFareConfig(db);
}

/** List all known vehicle types with their fare modifiers. */
function getVehicleTypes(db) {
  return db.prepare('SELECT code, label, fare_modifier FROM vehicle_types ORDER BY fare_modifier').all();
}

module.exports = { initDb, getFareConfig, updateFareConfig, getVehicleTypes };
