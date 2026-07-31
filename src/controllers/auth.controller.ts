import { Request, Response } from 'express';
import { loginSchema } from '../utils/validation';
import { env } from '../config/env';
import { signToken } from '../utils/jwt';
import { UnauthorizedError } from '../utils/errors';

/**
 * Demo-only credential check against env vars. In a real system this would
 * verify against a Users table (with bcrypt-hashed passwords — bcryptjs is
 * already a dependency for that purpose) instead of static env credentials.
 */
export async function login(req: Request, res: Response): Promise<void> {
  const { username, password } = loginSchema.parse(req.body);

  if (username !== env.DEMO_USERNAME || password !== env.DEMO_PASSWORD) {
    throw new UnauthorizedError('Invalid username or password');
  }

  const token = signToken({ sub: username, role: 'admin' });
  res.status(200).json({ token, expiresIn: env.JWT_EXPIRES_IN });
}
