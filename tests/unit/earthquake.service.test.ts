import { mockClient } from 'aws-sdk-client-mock';
import { BatchWriteCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TableNames } from '../../src/config/dynamo';
import { listEarthquakes, storeEarthquakes } from '../../src/services/earthquake.service';
import { Earthquake } from '../../src/models/earthquake.model';

const ddbMock = mockClient(ddb);

function makeEarthquake(id: string, time: number, magnitude: number): Earthquake {
  return {
    id,
    magnitude,
    place: 'Test place',
    time,
    updated: time,
    timezoneOffset: null,
    url: 'https://example.com',
    detailUrl: 'https://example.com/detail',
    felt: null,
    cdi: null,
    mmi: null,
    alert: null,
    status: 'reviewed',
    tsunami: 0,
    sig: 100,
    net: 'us',
    code: id,
    magType: 'ml',
    type: 'earthquake',
    longitude: 1,
    latitude: 2,
    depth: 3,
    gsi1pk: 'EARTHQUAKE',
  };
}

describe('earthquake.service', () => {
  beforeEach(() => {
    ddbMock.reset();
  });

  describe('storeEarthquakes', () => {
    it('batches writes in chunks of 25 and reports the stored count', async () => {
      const items = Array.from({ length: 30 }, (_, i) => makeEarthquake(`id-${i}`, i, 1));
      ddbMock.on(BatchWriteCommand).resolves({ UnprocessedItems: {} });

      const result = await storeEarthquakes(items);

      expect(result.stored).toBe(30);
      expect(result.failed).toBe(0);
      // 30 items / 25-per-batch limit => 2 BatchWriteCommand calls
      expect(ddbMock.commandCalls(BatchWriteCommand)).toHaveLength(2);
    });

    // Uses a *full* 25-item chunk on purpose. With a single-item chunk the
    // retried subset happens to be the same size as the original chunk, which
    // masks per-attempt double counting.
    it('counts a retried item exactly once across a full 25-item chunk', async () => {
      const items = Array.from({ length: 25 }, (_, i) => makeEarthquake(`id-${i}`, i, 1));
      ddbMock
        .on(BatchWriteCommand)
        .resolvesOnce({
          // 5 of the 25 come back unprocessed, as DynamoDB does under throttling
          UnprocessedItems: {
            [TableNames.Earthquakes]: items.slice(20).map((Item) => ({ PutRequest: { Item } })),
          },
        })
        .resolves({ UnprocessedItems: {} });

      const result = await storeEarthquakes(items);

      expect(result.stored).toBe(25);
      expect(result.failed).toBe(0);
      expect(ddbMock.commandCalls(BatchWriteCommand)).toHaveLength(2);

      // The retry must carry only the 5 leftovers, not the whole chunk again.
      const retry = ddbMock.commandCalls(BatchWriteCommand)[1];
      expect(retry.args[0].input.RequestItems?.[TableNames.Earthquakes]).toHaveLength(5);
    });

    it(
      'reports items still unprocessed after retries are exhausted as failed',
      async () => {
        const items = Array.from({ length: 25 }, (_, i) => makeEarthquake(`id-${i}`, i, 1));
        // Every attempt leaves the same 5 items unprocessed, so retries run out.
        ddbMock.on(BatchWriteCommand).resolves({
          UnprocessedItems: {
            [TableNames.Earthquakes]: items.slice(20).map((Item) => ({ PutRequest: { Item } })),
          },
        });

        const result = await storeEarthquakes(items);

        expect(result.stored).toBe(20);
        expect(result.failed).toBe(5);
        expect(ddbMock.commandCalls(BatchWriteCommand)).toHaveLength(5);
      },
      15_000 // exponential backoff outlasts Jest's 5s default
    );

    it('collapses duplicate ids so a batch never contains duplicate keys', async () => {
      // BatchWriteItem rejects the entire call if one batch has duplicate keys.
      const items = [
        makeEarthquake('id-dup', 1, 1),
        makeEarthquake('id-dup', 2, 2),
        makeEarthquake('id-other', 3, 3),
      ];
      ddbMock.on(BatchWriteCommand).resolves({ UnprocessedItems: {} });

      const result = await storeEarthquakes(items);

      expect(result.stored).toBe(2);
      const written = ddbMock.commandCalls(BatchWriteCommand)[0].args[0].input.RequestItems?.[
        TableNames.Earthquakes
      ];
      expect(written).toHaveLength(2);
      // Last occurrence wins, so the surviving duplicate is the newer one.
      expect(written?.map((r) => r.PutRequest?.Item?.time).sort()).toEqual([2, 3]);
    });
  });

  describe('listEarthquakes', () => {
    it('queries the time-sorted GSI and returns a next cursor when more pages exist', async () => {
      const items = [makeEarthquake('id-1', 2000, 4.5)];
      const lastKey = { id: 'id-1', gsi1pk: 'EARTHQUAKE', time: 2000 };
      ddbMock.on(QueryCommand).resolves({ Items: items, LastEvaluatedKey: lastKey });

      const result = await listEarthquakes({}, undefined, 20);

      expect(result.items).toEqual(items);
      expect(result.count).toBe(1);
      expect(result.nextCursor).not.toBeNull();

      const call = ddbMock.commandCalls(QueryCommand)[0];
      expect(call.args[0].input.IndexName).toBe('gsi1_time_index');
      expect(call.args[0].input.ScanIndexForward).toBe(false);
    });

    it('applies magnitude filters as a FilterExpression', async () => {
      ddbMock.on(QueryCommand).resolves({ Items: [] });

      await listEarthquakes({ minMagnitude: 3, maxMagnitude: 6 }, undefined, 10);

      const call = ddbMock.commandCalls(QueryCommand)[0];
      expect(call.args[0].input.FilterExpression).toContain('magnitude >= :minMag');
      expect(call.args[0].input.FilterExpression).toContain('magnitude <= :maxMag');
    });
  });
});
