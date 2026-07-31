import jwt, { SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';

export interface JwtPayload {
  sub: string; // username
  role: 'admin' | 'user';
}

export function signToken(payload: JwtPayload): string {
  // @types/jsonwebtoken types `expiresIn` as a branded string literal type
  // (e.g. '1h', '7d') rather than plain `string`. Our value comes from an
  // env var validated at runtime by zod, so we know it's valid — this cast
  // just satisfies the overly-strict compile-time type.
  const options: SignOptions = { expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'] };
  return jwt.sign(payload, env.JWT_SECRET, options);
}

export function verifyToken(token: string): JwtPayload {
  return jwt.verify(token, env.JWT_SECRET) as JwtPayload;
}
