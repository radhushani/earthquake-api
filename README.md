# Earthquake API

A Node.js/TypeScript backend, backed by DynamoDB, that syncs USGS earthquake
data and serves it to a React SPA — with a reusable request-analytics system
built in.

Data source: [USGS GeoJSON Summary Feed](https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_week.geojson)
([format docs](https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php)).

## Stack

- **Node.js 18+ / TypeScript** — strict mode
- **DynamoDB** — AWS SDK v3 `DocumentClient`; `dynamodb-local` via Docker for dev
- **Express**
- **Zod** — validates both request input and environment variables
- **JWT** (`jsonwebtoken`) on the write and analytics endpoints
- **OpenAPI 3** — `swagger-jsdoc` + `swagger-ui-express`, served at `/docs`
- **Jest + Supertest + aws-sdk-client-mock** for tests
- **pino** logging, **helmet**, **compression**, **express-rate-limit**

## Getting started

```bash
npm install && cp .env.example .env
```

```bash
docker compose up -d
```

```bash
npm run create-tables
```

```bash
npm run dev
```

- API — `http://localhost:4000`
- OpenAPI docs — `http://localhost:4000/docs`
- Health — `http://localhost:4000/health`
- DynamoDB admin UI — `http://localhost:8001`

To point at real AWS instead of the local container: remove `DYNAMO_ENDPOINT`
from `.env` and supply real credentials (or rely on the default provider chain —
instance role, `~/.aws/credentials`, etc).

### How the dev environment is set up, and why

- **DynamoDB Local in Docker**, not a shared dev table — the project can be run
  and reviewed with no AWS account, and tests never touch a real table.
- **`ts-node` + `nodemon`** in dev, so there's no build step in the edit loop.
  `npm run build` compiles to `dist/` for production.
- **Env vars are Zod-validated at startup** (`src/config/env.ts`) — a missing
  `JWT_SECRET` exits the process immediately instead of failing on the first
  request.
- **Tables are created by a script** (`npm run create-tables`), not by hand, so
  the schema and its GSIs are reproducible and reviewable.

## Try it

These run in order. `jq` is only for readability.

```bash
TOKEN=$(curl -s -X POST http://localhost:4000/api/auth/token -H 'Content-Type: application/json' -d '{"username":"admin","password":"admin123"}' | jq -r .token)
```

```bash
curl -s -X POST "http://localhost:4000/api/earthquakes/sync?count=100" -H "Authorization: Bearer $TOKEN" | jq
```

```bash
curl -s "http://localhost:4000/api/earthquakes?limit=5" | jq
```

```bash
curl -s "http://localhost:4000/api/earthquakes?minMagnitude=2&maxMagnitude=6&place=California&alert=green&limit=10" | jq
```

Paginate by passing the `nextCursor` from the previous response back as `cursor`:

```bash
curl -s "http://localhost:4000/api/earthquakes?limit=5&cursor=<nextCursor from previous response>" | jq
```

```bash
curl -s "http://localhost:4000/api/analytics/requests?startDate=2026-07-01&endDate=2026-07-31&groupBy=day" -H "Authorization: Bearer $TOKEN" | jq
```

Error paths are just as easy to exercise:

```bash
curl -s "http://localhost:4000/api/earthquakes?limit=999" | jq
```

```bash
curl -s -X POST http://localhost:4000/api/earthquakes/sync | jq
```

## Endpoints

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/api/auth/token` | none | Exchange demo credentials for a JWT |
| POST | `/api/earthquakes/sync` | JWT | Fetch the N most recent earthquakes from USGS (default 100) and store them. Returns `stored` and `failed`. |
| GET | `/api/earthquakes` | none | Paginated, filterable list of stored earthquakes |
| GET | `/api/analytics/requests` | JWT | Aggregated stats over collected request logs, by day/week/month |

Full parameter and response schemas are at `/docs`, generated from JSDoc in
`src/routes/*.ts`.

`GET /api/earthquakes` is public because the SPA needs to read it without a
login step; the write and analytics endpoints require `Authorization: Bearer <token>`.

## Design decisions

### Structure

`routes → controllers → services → models`. Controllers validate input and
shape responses; services own all DynamoDB and outbound HTTP calls; models are
pure types. `createApp()` is separate from `server.ts` so tests can drive the
app with Supertest without binding a port.

### DynamoDB design

**`Earthquakes`** — partition key `id` (the USGS feature id). A natural unique
key, which makes re-syncing idempotent: re-running sync overwrites existing
items rather than duplicating them.

GSI **`gsi1_time_index`** — partition key `gsi1pk` (constant `"EARTHQUAKE"`),
sort key `time` (epoch ms). The access pattern the SPA needs is "list
earthquakes, newest first, optionally filtered." DynamoDB has no operation that
sorts a whole table by an attribute — a `Query` requires a partition key. A
constant partition key turns "everything, newest first" into a single
single-partition `Query` with `ScanIndexForward: false`, instead of a full-table
`Scan`.

Magnitude/place/alert filters ride on top as a `FilterExpression`. DynamoDB
reads the page from the index *first*, then discards non-matching items, so a
filtered page can come back smaller than `limit` even when more matches exist
further on. The returned `nextCursor` is still valid — keep paging until it is
`null`.

**`RequestLogs`** — partition key `logId` (uuid), so log writes spread across
many physical partitions with no hot-partition problem. GSI `gsi1_time_index`
(constant `gsi1pk = "LOG"`, sort key `timestamp`) lets the analytics endpoint
`Query` a time range instead of `Scan`ning the table.

**Known limitation.** Every item sharing a `gsi1pk` value lands on one physical
partition, which has a fixed throughput ceiling (~3,000 RCU / 1,000 WCU). For
this workload — periodic syncs of ~100 items, read traffic from one SPA — that
ceiling is nowhere near. It becomes a real constraint under sustained
concurrency, which is what [SCALING.md](SCALING.md) addresses.

### Request-analytics system

`collectRequestData()` (`src/middleware/requestLogger.middleware.ts`) is a
factory you attach to any route. It records the start time, then writes the log
row on `res.on('finish')` — after the response has already been sent, so it adds
no latency to the request. `statusCode` and `durationMs` aren't final until then
anyway.

A handler can enrich its own log entry by setting `res.locals.logMeta` before
responding, which is how earthquake-specific data (`resultCount`,
`averageMagnitude`, the filters used) reaches the log without the middleware
knowing anything about earthquakes.

Headers go through an explicit allowlist, so `Authorization` and cookies are
never persisted.

### Error handling

- Centralized Express error middleware maps `ZodError` → `400` with field-level
  detail, `AppError` subclasses → their declared status (`400/401/404/502`), and
  anything unexpected → a generic `500`, with the real error logged server-side
  and never returned to the client.
- `UpstreamServiceError` (`502`) is specific to the USGS feed being
  unreachable, so that failure is distinguishable from a bug in this service.
- `asyncHandler` wraps every async route handler, so a rejected promise reaches
  the error middleware instead of hanging the request.
- Malformed pagination cursors become a `400`, not an opaque `500` from a failed
  `JSON.parse`.
- Batch writes report a `failed` count when DynamoDB retries are exhausted, so a
  partial write cannot be mistaken for a clean success.
- Catch-all JSON `404` for unmatched routes.

### Performance

- **Connection reuse** — one `DynamoDBDocumentClient` created at module load and
  reused for the process lifetime (HTTP keep-alive pool). Same pattern works
  unchanged in Lambda.
- **Batched writes** — `sync` uses `BatchWriteItem` at 25 items/call (the
  DynamoDB maximum) with exponential backoff and jitter on `UnprocessedItems`.
  Items are deduped by `id` first, because one duplicate key rejects the entire
  batch. Chunks are written serially on purpose: they all target the same
  single-partition GSI, so parallelising would raise throttle risk, not
  throughput.
- **Query, not Scan** — both the earthquake list and the analytics range read
  use GSI `Query` operations.
- **Cursor pagination** — DynamoDB's native `LastEvaluatedKey`, base64url-encoded
  into an opaque token, rather than offset pagination which re-reads and
  discards every preceding item on each page.
- **Non-blocking analytics writes** — dispatched after `res.on('finish')`, never
  awaited in the request lifecycle.
- **Offline geolocation** (`geoip-lite`) instead of an external geo-IP API call
  in the request path.
- **gzip** responses, and **rate limiting** to keep abusive traffic from
  degrading latency for everyone else.
- **PAY_PER_REQUEST** billing on both tables — no capacity planning for a
  workload this size.

### Authentication

There is no user database. `POST /api/auth/token` issues a JWT for the demo
credentials in `.env` (`DEMO_USERNAME` / `DEMO_PASSWORD`). This is deliberately
the thinnest thing that demonstrates the JWT flow; a real deployment would
verify against a `Users` table with bcrypt-hashed passwords (`bcryptjs` is
already a dependency for that purpose).

## Testing

```bash
npm test
```

```bash
npm run test:coverage
```

**Approach.** Mocks sit at the two external boundaries — DynamoDB via
`aws-sdk-client-mock` and the USGS HTTP call via `jest.mock('axios')`. So
`npm test` needs no network access and no running database, which keeps the
suite fast and deterministic and means a reviewer can run it immediately after
`npm install`.

**What's unit-tested** (`tests/unit/`) — the logic where the bugs actually hide,
rather than the glue:

- batch-write chunking, `UnprocessedItems` retry accounting, duplicate-id
  collapsing, and the retries-exhausted path
- GSI query construction (index name, sort direction, `FilterExpression`)
- cursor encode/decode round-tripping, including malformed input
- analytics bucketing and averaging math, and multi-page result pagination

**What's integration-tested** (`tests/integration/api.test.ts`) — the full HTTP
request/response cycle through the real Express app: the auth flow, validation
failures, the `400`/`401`/`502` paths, and `404` handling.

**A note on how the tests were used.** The batch-write retry test originally
passed against a real bug: it used a single-item chunk, where the retried subset
is coincidentally the same size as the original chunk, so per-attempt
double-counting was invisible. With a full 25-item chunk and 5 throttled items,
the old code reported **45 stored out of 25**. The test now uses a full chunk and
asserts the retry carries only the leftovers. The lesson driving the rest of the
suite: pick test sizes where an off-by-N can actually show up.

## Given more time

- **Real user store** — a `Users` table with bcrypt-hashed passwords replacing
  the demo env credentials, plus refresh tokens and token revocation.
- **Generate OpenAPI from the Zod schemas** (`zod-to-openapi`) instead of
  hand-written JSDoc. The two describe the same contract today and nothing stops
  them drifting; deriving one from the other makes drift impossible.
- **A `503` for DynamoDB failures.** The USGS dependency gets a specific `502`,
  but a DynamoDB outage currently falls into the generic `500`, so it looks like
  a bug in this service rather than an unavailable dependency.
- **Complete the documented error responses** — `429` (the rate limiter) and
  `400` aren't declared on every endpoint that can return them.
- **ESLint + Prettier wired up.** `package.json` has a `lint` script and the
  source has `eslint-disable` comments, but the dependency and config were never
  added, so `npm run lint` doesn't run.
- **Load-test before optimising.** The scaling design in
  [SCALING.md](SCALING.md) argues for caching first; I'd want measurements
  confirming that before adding sharded keys or OpenSearch.
- **Track in-flight analytics writes at shutdown.** `server.close()` waits for
  open connections, but the fire-and-forget log writes aren't connections — a
  SIGTERM mid-deploy drops any still in the air.
- **Redact request bodies in logs.** Headers already go through an allowlist;
  bodies don't. The middleware is advertised as reusable, so attaching it to an
  auth route today would write plaintext passwords into DynamoDB.

## Scaling to 500 requests/second

See [SCALING.md](SCALING.md) — what breaks first and in what order, the proposed
architecture, the database design changes, and the tradeoffs of each option
against the alternatives.
