# Scaling to 500 requests/second

Today this runs as one Express process talking straight to DynamoDB. That's
the right shape for the current size. This doc explains what would break if
traffic hit ~500 req/s, and what I'd change — in the order I'd change it.

## What breaks first

| # | Breaks | Why |
|---|---|---|
| 1 | Request-log writes | One `PutItem` per request = 500 writes/sec in the hot path. |
| 2 | Analytics endpoint | It loads every raw log row for the date range into memory. At 500 req/s that's ~1.8M rows/hour. This doesn't get slow, it times out. |
| 3 | The GSIs | Every item shares one `gsi1pk` (`EARTHQUAKE` / `LOG`), so all of them live on **one** DynamoDB partition. A partition caps out around 3,000 RCU / 1,000 WCU no matter how much capacity the table has. |
| 4 | Single Node process | One instance runs out of event-loop headroom well before 500 req/s. |
| 5 | Rate limiter | `express-rate-limit` counts in process memory. Add a second instance and each one counts separately. |

## The plan

### 1. Cache the read path

Start here. `GET /api/earthquakes` is almost certainly most of the traffic,
and the underlying data only changes when a sync runs.

Put **DAX** or **Redis** in front of DynamoDB. Cache key = filters + cursor,
TTL 30–60s.

- **Why first:** it likely absorbs most of the 500 req/s on its own, and it
  sidesteps the single-partition ceiling entirely — most reads never reach
  DynamoDB.
- **Cost:** one more piece of infrastructure, and results can be up to a TTL
  stale. Fine for USGS data that updates on a schedule.

### 2. Run more than one instance

Move to several stateless copies of this app behind a load balancer (ECS
Fargate or EKS + ALB). Nothing in the app holds in-process state today except
the rate limiter, so this is mostly a deployment change.

|  | Containers + ALB | Lambda + API Gateway |
|---|---|---|
| Latency | Predictable, no cold starts | Cold starts hurt tail latency |
| Cost | You pay for idle capacity | Pay per request |
| Scaling | You tune the autoscaling policy | Automatic |

I'd pick containers. Cold-start latency is visible to a user-facing SPA, and
local-dev parity stays simple. Lambda is worth revisiting if traffic turns out
to be spiky rather than sustained.

### 3. Share the rate-limit counters

Move the store to Redis (ElastiCache) so all instances see the same counts.

Better still, do the coarse limiting at the edge — API Gateway usage plans or
a WAF rate rule — so abusive traffic never reaches the app at all. Cheaper,
but less precise than app-level rules. The two combine well.

### 4. Take `/sync` off the request path

Fetching from USGS and writing 100 items is a scheduled job, not something an
inbound HTTP request should trigger and wait for.

Run it on an EventBridge schedule. If an admin "sync now" button is still
needed, have the endpoint return `202 Accepted`, drop a message on SQS, and
let a worker do the fetch.

### 5. Buffer the request logs

Instead of writing a row per request, publish the log event to SQS and let a
consumer write them in batches of 25 with `BatchWriteItem` — the same batching
the sync path already uses.

- **Why:** request latency stops depending on DynamoDB write latency, bursts
  get smoothed into steady writes, and failed batches can be retried instead
  of lost.
- **Cost:** logs land seconds later instead of instantly. Irrelevant for
  day/week trend analytics.

**Worth saying:** this one might not be necessary. `RequestLogs` is keyed by
`logId` (a UUID), so writes already spread across many partitions with no hot
spot, and on-demand mode auto-scales capacity. 500 writes/sec could well be
fine as-is. I'd load-test before adding the queue.

### 6. Pre-aggregate analytics

This one isn't optional — the current approach can't be tuned into working.

Add a `RequestLogStats` table keyed by `endpoint#dateBucket`, holding atomic
counters (`ADD requestCount :1`, running sums for duration and magnitude).
Update it from the same consumer that writes the raw logs, or from a DynamoDB
Streams trigger.

The analytics endpoint then reads a handful of pre-computed buckets instead of
aggregating millions of rows.

- **Why:** the query becomes O(buckets in range) instead of O(requests in
  range).
- **Cost:** you can only slice by dimensions you decided to pre-aggregate on
  (here: endpoint × day/week/month).

If arbitrary ad-hoc queries become a requirement later, stream the raw logs to
S3 via Kinesis Firehose and query with Athena. More flexible, but heavier and
slower for "what happened today" — I'd only add it once rollups genuinely
weren't enough.

### 7. Revisit the constant GSI partition key

Only if needed. If the cache in step 1 does its job, this ceiling may never be
reached. If cache misses alone still approach 500 req/s, there are two options:

**Shard the key** — `gsi1pk = "EARTHQUAKE#<0-9>"`. Queries fan out across 10
partitions and merge in the app. Raises the ceiling 10x, but you lose the
single ordered `Query`, so pagination needs a new cross-shard cursor design.

**Index into OpenSearch** — write to DynamoDB, then mirror into OpenSearch via
Streams. Filtering and pagination move there; DynamoDB goes back to being just
the system of record. This is the better long-term answer if filter variety
keeps growing, but it's a lot more infrastructure to run and keep in sync.

## A note on filtered pagination

Worth understanding before scaling anything, because it shapes step 7.

DynamoDB applies `Limit` **before** `FilterExpression`. So `limit=10` means
"read 10 items, then filter them" — not "return 10 matches". A narrow filter
like `place=Mutsu` over 100 records returns 1 match on page 1 and 0 matches on
pages 2–10, while still handing back a valid `nextCursor` each time.

That's correct and safe to follow, but it surprises people. Two ways out:

- **Loop server-side** until the page is full or the data runs out. Nicer API,
  but read cost per request becomes unbounded — a filter matching nothing scans
  the whole index.
- **Move filtering to OpenSearch** (step 7). Filtering happens in an engine
  built for it, and `limit` means what callers expect.

The current code takes neither — it returns short pages and documents why. At
this data size that's the honest tradeoff. At 500 req/s with varied filters,
OpenSearch becomes the right answer.

## Where the data lands

| Table | Partition key | What changes |
|---|---|---|
| `Earthquakes` | `id` | Nothing. Low write volume; it's the read path in front of it that changes. |
| `Earthquakes` GSI | sharded `gsi1pk`, or replaced by OpenSearch | Only if cache misses alone approach the partition ceiling. |
| `RequestLogs` | `logId` | Same key. Writes go through a queue instead of direct. |
| `RequestLogStats` | `endpoint#dateBucket` | New. Atomic counters, read by the analytics endpoint. |

## What I'd deliberately not build yet

Sharded GSIs, OpenSearch, and a log-streaming pipeline are all listed above,
and I'd build none of them first.

In a read-heavy system where the data barely changes, caching alone solves a
large share of "scale to 500 req/s" problems. Adding sharding and search
infrastructure before load-testing confirms they're needed buys more moving
parts, more failure modes, and more on-call surface — for a ceiling you might
never touch.

Cache first. Measure. Then decide.
