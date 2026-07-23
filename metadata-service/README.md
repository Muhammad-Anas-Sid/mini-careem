# Metadata Service — JavaScript · Node.js · SQLite · Redis (cache)

> Part of **mini-Careem**. This service owns **shared metadata** (fare rates, peak/surge factor, vehicle modifiers).

## Why this stack

This service is a thin read-heavy config server: receive a request, check the cache, return JSON. That is pure I/O with no heavy computation — Node's sweet spot, for the same reason it was chosen for the Tracking service. SQLite is the source of truth because the metadata is a handful of key-value rows, not a relational graph or a document store; it needs no server process, no container, and zero setup — it just lives as a file inside the service. Redis is the cache layer: every read hits RAM, and writes invalidate the cache immediately so surge-factor changes propagate without stale multipliers. The stack adds no new runtime dependency to the fleet (Node and Redis are already in the cluster for the Tracking service) and keeps the Dockerfile tiny.

## How it works

```
Client / Gateway  ──▶  Node / Express  ──1. check cache──▶  Redis (RAM)
                             │                                  │
                             ├──2. fallback on miss / failure──▶ SQLite (disk)
                             │
                             └──3. write / invalidate ─────────▶ DEL Redis key
```

- **Data Ownership**: SQLite holds the durable source of truth (default fare rates: base fare = 100 PKR, per km = 45 PKR, min fare = 150 PKR, peak factor = 1.0).
- **Caching Strategy**: Write-through invalidation with a short 60s backup TTL. Reads try Redis first; misses populate Redis. Updates write to SQLite first and immediately delete (`DEL`) the Redis cache key so changes take effect on the very next request.
- **Graceful Degradation**: If Redis crashes or experiences network issues, all Redis calls catch errors and fall back directly to reading from SQLite. The service never returns an error due to a cache outage — it simply serves requests directly from SQLite.

## API

Base path (behind the gateway): `/api/metadata`

| Method | Path             | Purpose                                                    |
|--------|------------------|------------------------------------------------------------|
| GET    | `/health`        | Liveness probe                                             |
| GET    | `/fare-config`   | Fetch current fare rates and peak/surge factor            |
| PUT    | `/fare-config`   | Update fare rates (`base_fare`, `per_km`, `min_fare`, etc.)|
| GET    | `/surge`         | Fetch just the current peak/surge factor                   |
| PUT    | `/surge`         | Rapidly update peak factor (`{ "peak_factor": 1.5 }`)      |
| GET    | `/vehicle-types` | List vehicle types with fare modifiers                     |

## How to run (standalone)

```bash
docker compose up --build
# service on http://localhost:8084
```

## Testing

```bash
npm test
```

The test suite runs using Node's built-in test runner (`node --test`), backed by an in-memory SQLite database (`:memory:`) and `FakeRedis` (an in-memory Redis mock supporting `del` and TTL). **No live Redis or external database is required.**

Coverage includes:
- Cold start defaults & caching
- Express route handling & payload validation
- Immediate cache invalidation on `PUT /fare-config` and `PUT /surge`
- Graceful degradation when Redis fails
