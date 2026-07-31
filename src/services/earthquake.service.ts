import { BatchWriteCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TableNames } from '../config/dynamo';
import { Earthquake, EarthquakeFilters, PaginatedResult } from '../models/earthquake.model';
import { decodeCursor, encodeCursor } from '../utils/pagination';
import { logger } from '../utils/logger';

const BATCH_WRITE_LIMIT = 25; // DynamoDB hard limit per BatchWriteItem call
const MAX_BATCH_ATTEMPTS = 5;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Writes a single batch (<= 25 items), retrying only the items DynamoDB
 * returned as UnprocessedItems. Each retry sends *just* the leftovers, so the
 * count is derived once at the end from what never landed — rather than
 * accumulated per attempt, which double-counts the items that succeeded on
 * an earlier pass.
 *
 * Backoff is exponential with jitter so concurrent syncs don't retry in lockstep.
 */
async function writeBatch(items: Earthquake[]): Promise<number> {
  let pending = items;

  for (let attempt = 0; pending.length > 0 && attempt < MAX_BATCH_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      logger.warn({ attempt, pending: pending.length }, 'Retrying unprocessed batch write items');
      await sleep(100 * 2 ** attempt + Math.random() * 100);
    }

    const result = await ddb.send(
      new BatchWriteCommand({
        RequestItems: { [TableNames.Earthquakes]: pending.map((Item) => ({ PutRequest: { Item } })) },
      })
    );

    pending = (result.UnprocessedItems?.[TableNames.Earthquakes] ?? []).map(
      (request) => request.PutRequest?.Item as Earthquake
    );
  }

  if (pending.length > 0) {
    logger.error(
      { lost: pending.length, attempts: MAX_BATCH_ATTEMPTS },
      'Gave up on batch write items after exhausting retries'
    );
  }

  return items.length - pending.length;
}

/**
 * Persists earthquakes using BatchWrite (25 items/call) instead of one PutItem
 * per record — fewer round trips, lower latency, and it stays within
 * DynamoDB's write-batching limits.
 *
 * Returns both `stored` and `failed` so an exhausted-retry partial write is
 * visible to the caller instead of silently looking like a success.
 */
export async function storeEarthquakes(
  earthquakes: Earthquake[]
): Promise<{ stored: number; failed: number }> {
  // BatchWriteItem rejects the *entire* call if one batch contains duplicate
  // keys, so collapse by id first. Last occurrence wins.
  const unique = [...new Map(earthquakes.map((item) => [item.id, item])).values()];

  // Chunks run serially on purpose: every item shares gsi1pk = 'EARTHQUAKE',
  // so all writes land on one physical GSI partition. Parallelising the chunks
  // would raise throttle risk on that partition, not throughput.
  let stored = 0;
  for (let i = 0; i < unique.length; i += BATCH_WRITE_LIMIT) {
    stored += await writeBatch(unique.slice(i, i + BATCH_WRITE_LIMIT));
  }

  return { stored, failed: unique.length - stored };
}

/**
 * Lists earthquakes ordered by most recent first, with optional filters,
 * using the gsi1_time_index GSI (constant partition key `EARTHQUAKE`, sort
 * key `time`). Magnitude/place/alert filters are applied server-side via a
 * FilterExpression, which is evaluated *after* DynamoDB reads the page —
 * meaning a filtered page can come back with fewer than `limit` items even
 * though more matching results exist further on. The `nextCursor` is still
 * correct/safe to follow; see SCALING.md for the tradeoffs of this approach
 * and an alternative design for heavier filtering workloads.
 */
export async function listEarthquakes(
  filters: EarthquakeFilters,
  cursor: string | undefined,
  limit: number
): Promise<PaginatedResult<Earthquake>> {
  const exclusiveStartKey = decodeCursor(cursor);

  const keyConditionParts = ['gsi1pk = :pk'];
  const expressionValues: Record<string, unknown> = { ':pk': 'EARTHQUAKE' };
  const expressionNames: Record<string, string> = {};

  if (filters.startTime !== undefined && filters.endTime !== undefined) {
    keyConditionParts.push('#time BETWEEN :startTime AND :endTime');
    expressionValues[':startTime'] = filters.startTime;
    expressionValues[':endTime'] = filters.endTime;
    expressionNames['#time'] = 'time';
  } else if (filters.startTime !== undefined) {
    keyConditionParts.push('#time >= :startTime');
    expressionValues[':startTime'] = filters.startTime;
    expressionNames['#time'] = 'time';
  } else if (filters.endTime !== undefined) {
    keyConditionParts.push('#time <= :endTime');
    expressionValues[':endTime'] = filters.endTime;
    expressionNames['#time'] = 'time';
  }

  const filterParts: string[] = [];
  if (filters.minMagnitude !== undefined) {
    filterParts.push('magnitude >= :minMag');
    expressionValues[':minMag'] = filters.minMagnitude;
  }
  if (filters.maxMagnitude !== undefined) {
    filterParts.push('magnitude <= :maxMag');
    expressionValues[':maxMag'] = filters.maxMagnitude;
  }
  if (filters.place) {
    filterParts.push('contains(#place, :place)');
    expressionValues[':place'] = filters.place;
    expressionNames['#place'] = 'place';
  }
  if (filters.alert) {
    filterParts.push('alert = :alert');
    expressionValues[':alert'] = filters.alert;
  }

  const result = await ddb.send(
    new QueryCommand({
      TableName: TableNames.Earthquakes,
      IndexName: 'gsi1_time_index',
      KeyConditionExpression: keyConditionParts.join(' AND '),
      FilterExpression: filterParts.length > 0 ? filterParts.join(' AND ') : undefined,
      ExpressionAttributeNames: Object.keys(expressionNames).length > 0 ? expressionNames : undefined,
      ExpressionAttributeValues: expressionValues,
      ScanIndexForward: false, // most recent first
      Limit: limit,
      ExclusiveStartKey: exclusiveStartKey,
    })
  );

  return {
    items: (result.Items as Earthquake[]) ?? [],
    count: result.Items?.length ?? 0,
    nextCursor: encodeCursor(result.LastEvaluatedKey),
  };
}
