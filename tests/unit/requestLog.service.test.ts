import { mockClient } from 'aws-sdk-client-mock';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddb } from '../../src/config/dynamo';
import { getRequestAnalytics } from '../../src/services/requestLog.service';
import { RequestLog } from '../../src/models/requestLog.model';

const ddbMock = mockClient(ddb);

function makeLog(overrides: Partial<RequestLog>): RequestLog {
  const timestamp = overrides.timestamp ?? Date.now();
  return {
    logId: 'log-1',
    gsi1pk: 'LOG',
    timestamp,
    isoDate: new Date(timestamp).toISOString(),
    dateBucket: new Date(timestamp).toISOString().slice(0, 10),
    endpoint: 'GET /api/earthquakes',
    method: 'GET',
    path: '/api/earthquakes',
    queryParams: {},
    requestBody: null,
    headers: {},
    statusCode: 200,
    durationMs: 100,
    ip: '127.0.0.1',
    geo: { country: null, region: null, city: null },
    responseMeta: {},
    ...overrides,
  };
}

describe('getRequestAnalytics', () => {
  beforeEach(() => ddbMock.reset());

  it('aggregates request count and average duration per day', async () => {
    const day1 = new Date('2026-07-20T10:00:00.000Z').getTime();
    const day1b = new Date('2026-07-20T14:00:00.000Z').getTime();
    const day2 = new Date('2026-07-21T09:00:00.000Z').getTime();

    ddbMock.on(QueryCommand).resolves({
      Items: [
        makeLog({ timestamp: day1, durationMs: 100, responseMeta: { averageMagnitude: 2 } }),
        makeLog({ timestamp: day1b, durationMs: 200, responseMeta: { averageMagnitude: 4 } }),
        makeLog({ timestamp: day2, durationMs: 50, responseMeta: {} }),
      ],
    });

    const buckets = await getRequestAnalytics({
      startDate: '2026-07-20',
      endDate: '2026-07-21',
      groupBy: 'day',
    });

    expect(buckets).toEqual([
      { bucket: '2026-07-20', requestCount: 2, averageDurationMs: 150, averageResultMagnitude: 3 },
      { bucket: '2026-07-21', requestCount: 1, averageDurationMs: 50, averageResultMagnitude: null },
    ]);
  });

  it('paginates through multiple DynamoDB result pages', async () => {
    const ts = new Date('2026-07-20T10:00:00.000Z').getTime();
    ddbMock
      .on(QueryCommand)
      .resolvesOnce({ Items: [makeLog({ timestamp: ts })], LastEvaluatedKey: { logId: 'log-1' } })
      .resolvesOnce({ Items: [makeLog({ timestamp: ts })] });

    const buckets = await getRequestAnalytics({
      startDate: '2026-07-20',
      endDate: '2026-07-20',
      groupBy: 'day',
    });

    expect(buckets[0].requestCount).toBe(2);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(2);
  });
});
