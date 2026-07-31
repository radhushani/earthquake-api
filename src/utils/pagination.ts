import { BadRequestError } from './errors';

/**
 * DynamoDB paginates via an opaque LastEvaluatedKey rather than an offset.
 * We base64-encode it into a single "cursor" string so clients (the React SPA)
 * can treat pagination as a simple opaque token: ?cursor=<token>.
 */
export function encodeCursor(lastEvaluatedKey: Record<string, unknown> | undefined): string | null {
  if (!lastEvaluatedKey) return null;
  return Buffer.from(JSON.stringify(lastEvaluatedKey), 'utf-8').toString('base64url');
}

export function decodeCursor(cursor: string | undefined): Record<string, unknown> | undefined {
  if (!cursor) return undefined;
  try {
    const json = Buffer.from(cursor, 'base64url').toString('utf-8');
    return JSON.parse(json);
  } catch {
    throw new BadRequestError('Invalid pagination cursor');
  }
}
