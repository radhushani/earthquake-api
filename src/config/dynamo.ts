import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { env } from './env';

/**
 * A single, shared DynamoDB client instance is created and reused across the
 * whole process (rather than per-request). This matters for performance:
 * - The AWS SDK v3 client keeps a persistent HTTP keep-alive connection pool.
 * - Recreating clients per request adds TLS handshake + socket setup overhead.
 *
 * In a serverless (Lambda) deployment, this same pattern applies: declare the
 * client outside the handler so it is reused across warm invocations.
 */
const ddbClient = new DynamoDBClient({
  region: env.AWS_REGION,
  endpoint: env.DYNAMO_ENDPOINT, // undefined => talks to real AWS
  credentials: {
    accessKeyId: env.AWS_ACCESS_KEY_ID,
    secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
  },
  maxAttempts: 3, // built-in retry with exponential backoff for throttled requests
});

// DocumentClient marshals/unmarshals plain JS objects <-> DynamoDB AttributeValue maps,
// and lets us work with native JS types instead of { S: 'foo' } / { N: '1' } wrappers.
export const ddb = DynamoDBDocumentClient.from(ddbClient, {
  marshallOptions: {
    removeUndefinedValues: true,
    convertClassInstanceToMap: true,
  },
});

export const TableNames = {
  Earthquakes: env.EARTHQUAKES_TABLE,
  RequestLogs: env.REQUEST_LOGS_TABLE,
} as const;
