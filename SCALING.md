# Scaling to 500 requests/second

This describes how I'd refactor the current design to sustain ~500 req/s,
what would break first under that load, and the tradeoffs of the changes I'd
make. No code — this is a design discussion, and there's genuinely more than
one reasonable way to solve most of these.

## What breaks first at 500 req/s, in order

1. **The request-log write path.** `collectRequestData()` currently does one
   `PutItem` per request. At 500 req/s that's 500 individual writes/sec, all
   in the hot request path (even though it's fire-and-forget, it's still 500
   concurrent connections/sec to DynamoDB from the app process).
2. **The analytics endpoint.** It currently pulls every raw log row in a date
   range into memory and aggregates it on the fly. At meaningful log volume
   (500 req/s sustained is ~1.8M rows/hour) this stops being viable almost
   immediately — not a "gets slower" problem, a "times out" problem.
3. **The `gsi1pk = "EARTHQUAKE"` / `gsi1pk = "LOG"` constant-partition-key
   GSIs.** Every item with the same `gsi1pk` lives on one physical DynamoDB
   partition, which has a fixed throughput ceiling (documented today as
   ~3,000 RCU / 1,000 WCU per partition). Read traffic on `/api/earthquakes`
   at 500 req/s would approach or exceed that ceiling on a single partition,
   independent of how much total capacity the table has.
4. **A single Node process.** One Express instance, however well-tuned, has a
   ceiling on concurrent connections and event-loop throughput well below
   500 req/s once handlers do real work (DynamoDB round trips, JSON
   marshalling of result pages).
5. **The in-memory rate limiter.** `express-rate-limit`'s default store is
   per-process memory — meaningless once there's more than one instance,
   since each instance tracks its own counters.

## Proposed architecture

**API tier: horizontally scaled, stateless, behind a load balancer.**
Run multiple stateless instances of this Express app (ECS Fargate / EKS /
similar) behind an Application Load Balancer, or move the same route logic
into Lambda functions behind API Gateway. Either way, statelessness is what
makes horizontal scaling possible — nothing about the current app holds
in-process state that couldn't move to a shared store, which is good; it
just needs that shared store put in place (see rate limiting below).

- *Containers + ALB, pros*: predictable latency (no cold starts), easier to
  reason about connection pooling to DynamoDB, easier local-dev parity with
  what's already built.
- *Containers + ALB, cons*: you pay for idle capacity, and you own the
  autoscaling policy tuning (scale-out lag under a sudden spike).
- *Lambda + API Gateway, pros*: scales to the traffic shape automatically,
  no idle cost.
- *Lambda + API Gateway, cons*: cold starts add tail latency, one Lambda
  invocation per request makes connection reuse to DynamoDB less effective
  (though DynamoDB's HTTP-based API and Lambda's execution-environment reuse
  mitigate this more than it used to), and the current code already
  documents "declare the client outside the handler" as the Lambda-compatible
  pattern, so the migration cost here is low.

I'd lean towards containers first (simpler operationally, avoids cold-start
tail latency which matters for a user-facing SPA), and revisit Lambda if
traffic is spiky rather than sustained.

**Distributed rate limiting.** Move the rate-limit counter store from
in-memory to Redis (ElastiCache), using a sliding-window or token-bucket
algorithm shared across all instances. Alternatively, push basic rate
limiting to the edge (API Gateway usage plans, or a WAF rate-based rule in
front of the ALB/CloudFront) so abusive traffic never reaches the app tier at
all — cheaper and it protects against the app tier being overwhelmed in the
first place, at the cost of coarser-grained control than app-level logic.

**Cache the earthquake list endpoint.** The underlying data in `Earthquakes`
only changes when a sync runs (periodic, low frequency) — it's read far more
often than it's written. That makes it a very good caching candidate:
- A Redis/ElastiCache layer in front of DynamoDB, cache key = serialized
  filter params + cursor, short TTL (30–60s), invalidated (or just left to
  expire) on each sync.
- Or DAX (DynamoDB Accelerator) as a drop-in read-through cache in front of
  the existing DynamoDB API calls, needing near-zero application code
  change.
- *Pros*: this single change likely absorbs the large majority of the 500
  req/s, since GET /api/earthquakes is almost certainly the dominant traffic
  from a read-heavy SPA, and it sidesteps the constant-partition-key
  throughput ceiling entirely — most requests never reach DynamoDB.
- *Cons*: adds an operational component (Redis) or cost (DAX), and
  introduces eventual consistency (a very recent sync might not be
  reflected for up to the cache TTL — acceptable for weekly-ish USGS data,
  worth flagging explicitly for anyone relying on this).

**Move `/sync` off the request path.** Fetching from USGS and writing 100
items shouldn't be triggered synchronously by an inbound HTTP call in a
high-throughput system — it's a periodic batch job, not a per-request
concern. I'd run it on an EventBridge schedule invoking a Lambda (or a cron
job in the container tier), decoupled entirely from user traffic. If an
on-demand "sync now" trigger is still needed for the SPA/admin use case, make
that endpoint return `202 Accepted` immediately and do the actual fetch/store
asynchronously (SQS message → worker), rather than holding the HTTP
connection open for the USGS round-trip.

**Buffer request-log writes instead of writing one row per request.**
Replace the direct `PutItem`-per-request with an ingestion buffer:
- Requests publish a log event to SQS (or Kinesis Data Streams) instead of
  writing directly to DynamoDB. A small pool of consumers reads batches off
  the queue and writes them with `BatchWriteItem` (25 at a time, which the
  code already does elsewhere for the sync endpoint).
- *Pros*: decouples request latency from DynamoDB write latency entirely
  (publishing to SQS is sub-millisecond and highly available), smooths
  bursty traffic into steady batched writes, and gives replay/retry
  durability for free if a write batch fails.
- *Cons*: added infrastructure and a small amount of eventual consistency
  for analytics (logs land seconds later, not instantly) — a non-issue for
  a "trends over days/weeks" analytics use case, and worth calling out as a
  deliberate tradeoff.
- *Alternative considered*: keep direct writes, since `RequestLogs`'
  partition key (`logId`, a UUID) already spreads writes across many
  physical partitions with no hot-partition problem, and DynamoDB on-demand
  mode auto-scales write capacity. At 500 sustained writes/sec this might
  genuinely be fine without a queue. I'd still lean towards the queue for
  the durability/backpressure properties, but it's a legitimate "you might
  not need this yet" call — worth load-testing before adding the extra
  moving part.

**Pre-aggregate analytics instead of computing them at query time.**
Replace "scan raw logs in the requested range and aggregate in Node" with
incremental rollups:
- A `RequestLogStats` table keyed by `(endpoint#dateBucket)` with atomic
  counters (`ADD requestCount :1`, running sum of duration, running sum/count
  of magnitude), updated either by the same batch consumer that writes raw
  logs, or via a DynamoDB Streams trigger on `RequestLogs` → Lambda → atomic
  update.
- The analytics endpoint then does a handful of `GetItem`/`Query` calls
  against pre-computed buckets instead of aggregating potentially millions of
  raw rows per request.
- *Pros*: analytics queries become O(number of buckets in range), not
  O(number of requests in range) — the only design that actually scales with
  sustained high traffic.
- *Cons*: loses ad-hoc flexibility (you can only slice by the dimensions you
  chose to pre-aggregate on — here, endpoint × day/week/month). If truly
  arbitrary analytical queries are needed later, that points towards
  streaming the raw logs into a proper analytics store (see below) instead
  of/in addition to rollups.
- *Alternative*: stream `RequestLogs` (via DynamoDB Streams → Kinesis
  Firehose) into S3 and query with Athena, or into Redshift/OpenSearch. Much
  more flexible for arbitrary future analytics, but heavier infrastructure
  and higher latency for "give me today's numbers" than an atomic-counter
  table. I'd only reach for this if product requirements outgrew fixed
  rollups.

**Reconsider the constant-partition-key GSI on `Earthquakes`.**
If the DAX/Redis cache above absorbs most read traffic (likely, given how
infrequently the underlying data changes), the GSI's throughput ceiling may
simply never be hit and no further change is needed. If cache-miss/cache-cold
traffic alone could still approach 500 req/s (e.g., highly varied filter
combinations defeating the cache), the next step would be either:
- **Sharded partition keys**: `gsi1pk = "EARTHQUAKE#<shard>"` where shard is
  a small hash bucket (e.g., 0–9), fanning a query out across N partitions in
  parallel and merging/re-sorting results in the app layer. This raises the
  effective throughput ceiling N-fold, at the cost of query complexity and
  slightly higher latency (N parallel calls instead of one, plus a merge
  step) and losing the ability to do a single ordered `Query` for pagination
  (cross-shard pagination needs its own cursor design).
- **A dedicated search index (OpenSearch)**: sync writes to DynamoDB *and*
  (via DynamoDB Streams → Lambda) index into OpenSearch. Filtering and
  pagination move to OpenSearch, which is built for exactly this
  multi-dimensional-filter, high-QPS-read access pattern, and DynamoDB
  reverts to being purely the system of record. This is the more "correct"
  long-term fix if filter variety keeps growing, but it's meaningfully more
  infrastructure to run and keep in sync than this assignment's scope
  justifies today.

## Database design summary for the 500 req/s version

| Table | Partition key | Notes |
|---|---|---|
| `Earthquakes` | `id` (unchanged) | System of record; low write volume (periodic sync), so unaffected by the 500 req/s read target directly — it's the *read path in front of it* that changes. |
| `Earthquakes` GSI | sharded `gsi1pk` (or superseded by OpenSearch) | Only revisited if cache-miss traffic alone can approach the single-partition ceiling. |
| `RequestLogs` | `logId` (unchanged) | Already partition-friendly; writes move from direct to queue-buffered. |
| `RequestLogStats` (new) | `endpoint#dateBucket` | Atomic-counter rollups, read by the analytics endpoint instead of raw logs. |

## What I'd deliberately *not* over-engineer up front

Sharded GSIs, OpenSearch, and a full log-streaming pipeline are all real
options above, but I'd load-test the simpler cache-in-front-of-DynamoDB
version first. A large fraction of "scale to 500 req/s" problems in a
read-heavy, infrequently-written system like this one are solved by caching
alone, and adding sharding/search infrastructure before confirming it's
actually needed is its own cost (more moving parts, more failure modes, more
on-call surface area) that I wouldn't take on speculatively.
