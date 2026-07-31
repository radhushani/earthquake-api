import { PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { v4 as uuid } from 'uuid';
import { ddb, TableNames } from '../config/dynamo';
import { logger } from '../utils/logger';
import { AnalyticsBucket, AnalyticsQuery, RequestLog } from '../models/requestLog.model';

export async function saveRequestLog(entry: Omit<RequestLog, 'logId' | 'gsi1pk'>): Promise<void> {
  const log: RequestLog = { logId: uuid(), gsi1pk: 'LOG', ...entry };
  try {
    await ddb.send(new PutCommand({ TableName: TableNames.RequestLogs, Item: log }));
  } catch (err) {
    // Logging must never break the primary request/response cycle.
    logger.error({ err }, 'Failed to persist request log');
  }
}

/**
 * Fetches all logs in [startDate, endDate] (inclusive, by day) via the
 * gsi1_time_index GSI, then aggregates them in-memory by day/week/month.
 *
 * For the data volumes expected here this is fine. At high volume this
 * aggregation would move to a scheduled job that pre-computes rollups —
 * see SCALING.md.
 */
export async function getRequestAnalytics(query: AnalyticsQuery): Promise<AnalyticsBucket[]> {
  const startMs = new Date(`${query.startDate}T00:00:00.000Z`).getTime();
  const endMs = new Date(`${query.endDate}T23:59:59.999Z`).getTime();

  const logs: RequestLog[] = [];
  let lastEvaluatedKey: Record<string, unknown> | undefined;

  const expressionValues: Record<string, unknown> = { ':pk': 'LOG', ':start': startMs, ':end': endMs };
  if (query.endpoint) expressionValues[':endpoint'] = query.endpoint;

  do {
    const result = await ddb.send(
      new QueryCommand({
        TableName: TableNames.RequestLogs,
        IndexName: 'gsi1_time_index',
        KeyConditionExpression: 'gsi1pk = :pk AND #ts BETWEEN :start AND :end',
        ExpressionAttributeNames: { '#ts': 'timestamp' },
        ExpressionAttributeValues: expressionValues,
        FilterExpression: query.endpoint ? 'endpoint = :endpoint' : undefined,
        ExclusiveStartKey: lastEvaluatedKey,
      })
    );
    logs.push(...((result.Items as RequestLog[]) ?? []));
    lastEvaluatedKey = result.LastEvaluatedKey;
  } while (lastEvaluatedKey);

  return aggregateByBucket(logs, query.groupBy);
}

function bucketKeyForDate(date: Date, groupBy: AnalyticsQuery['groupBy']): string {
  if (groupBy === 'day') {
    return date.toISOString().slice(0, 10); // YYYY-MM-DD
  }
  if (groupBy === 'month') {
    return date.toISOString().slice(0, 7); // YYYY-MM
  }
  // ISO week
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNum = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNum).padStart(2, '0')}`;
}

function aggregateByBucket(logs: RequestLog[], groupBy: AnalyticsQuery['groupBy']): AnalyticsBucket[] {
  const buckets = new Map<string, { count: number; totalDuration: number; magSum: number; magCount: number }>();

  for (const log of logs) {
    const key = bucketKeyForDate(new Date(log.timestamp), groupBy);
    const bucket = buckets.get(key) ?? { count: 0, totalDuration: 0, magSum: 0, magCount: 0 };
    bucket.count += 1;
    bucket.totalDuration += log.durationMs;
    if (typeof log.responseMeta?.averageMagnitude === 'number') {
      bucket.magSum += log.responseMeta.averageMagnitude;
      bucket.magCount += 1;
    }
    buckets.set(key, bucket);
  }

  return Array.from(buckets.entries())
    .map(([bucket, agg]) => ({
      bucket,
      requestCount: agg.count,
      averageDurationMs: Math.round(agg.totalDuration / agg.count),
      averageResultMagnitude: agg.magCount > 0 ? Number((agg.magSum / agg.magCount).toFixed(2)) : null,
    }))
    .sort((a, b) => (a.bucket > b.bucket ? 1 : -1));
}
