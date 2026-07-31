/* eslint-disable no-console */
import {
  CreateTableCommand,
  DynamoDBClient,
  ResourceInUseException,
} from '@aws-sdk/client-dynamodb';
import { env } from '../src/config/env';

const client = new DynamoDBClient({
  region: env.AWS_REGION,
  endpoint: env.DYNAMO_ENDPOINT,
  credentials: {
    accessKeyId: env.AWS_ACCESS_KEY_ID,
    secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
  },
});

async function createEarthquakesTable() {
  try {
    await client.send(
      new CreateTableCommand({
        TableName: env.EARTHQUAKES_TABLE,
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: [
          { AttributeName: 'id', AttributeType: 'S' },
          { AttributeName: 'gsi1pk', AttributeType: 'S' },
          { AttributeName: 'time', AttributeType: 'N' },
        ],
        KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
        GlobalSecondaryIndexes: [
          {
            // Enables "list all earthquakes, most recent first" via Query
            // instead of Scan. See SCALING.md for discussion of this pattern's limits.
            IndexName: 'gsi1_time_index',
            KeySchema: [
              { AttributeName: 'gsi1pk', KeyType: 'HASH' },
              { AttributeName: 'time', KeyType: 'RANGE' },
            ],
            Projection: { ProjectionType: 'ALL' },
          },
        ],
      })
    );
    console.log(`✅ Created table ${env.EARTHQUAKES_TABLE}`);
  } catch (err) {
    if (err instanceof ResourceInUseException) {
      console.log(`ℹ️  Table ${env.EARTHQUAKES_TABLE} already exists`);
    } else {
      throw err;
    }
  }
}

async function createRequestLogsTable() {
  try {
    await client.send(
      new CreateTableCommand({
        TableName: env.REQUEST_LOGS_TABLE,
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: [
          { AttributeName: 'logId', AttributeType: 'S' },
          { AttributeName: 'gsi1pk', AttributeType: 'S' },
          { AttributeName: 'timestamp', AttributeType: 'N' },
        ],
        KeySchema: [{ AttributeName: 'logId', KeyType: 'HASH' }],
        GlobalSecondaryIndexes: [
          {
            // Enables efficient range queries over time for the analytics endpoint.
            IndexName: 'gsi1_time_index',
            KeySchema: [
              { AttributeName: 'gsi1pk', KeyType: 'HASH' },
              { AttributeName: 'timestamp', KeyType: 'RANGE' },
            ],
            Projection: { ProjectionType: 'ALL' },
          },
        ],
      })
    );
    console.log(`✅ Created table ${env.REQUEST_LOGS_TABLE}`);
  } catch (err) {
    if (err instanceof ResourceInUseException) {
      console.log(`ℹ️  Table ${env.REQUEST_LOGS_TABLE} already exists`);
    } else {
      throw err;
    }
  }
}

async function main() {
  await createEarthquakesTable();
  await createRequestLogsTable();
  console.log('Done.');
}

main().catch((err) => {
  console.error('Failed to create tables:', err);
  process.exit(1);
});
