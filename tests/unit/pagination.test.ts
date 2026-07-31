import { decodeCursor, encodeCursor } from '../../src/utils/pagination';
import { BadRequestError } from '../../src/utils/errors';

describe('pagination cursor helpers', () => {
  it('returns null when encoding an undefined key', () => {
    expect(encodeCursor(undefined)).toBeNull();
  });

  it('round-trips a LastEvaluatedKey through encode/decode', () => {
    const key = { id: 'us7000abcd', time: 1720000000000 };
    const cursor = encodeCursor(key);
    expect(typeof cursor).toBe('string');
    expect(decodeCursor(cursor as string)).toEqual(key);
  });

  it('returns undefined when decoding an undefined cursor', () => {
    expect(decodeCursor(undefined)).toBeUndefined();
  });

  it('throws BadRequestError for a malformed cursor', () => {
    expect(() => decodeCursor('not-valid-base64-json')).toThrow(BadRequestError);
  });
});
