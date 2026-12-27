import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { describe, expect, it, vi } from 'vitest';
import { createAuthMiddleware } from '../../middleware/auth.middleware.js';
import { signAccessToken, verifyAccessToken } from '../../utils/jwt.js';
import { hashPassword, verifyPassword } from '../../utils/password.js';
import { EvalTokenSchema, SignupSchema } from './auth.schemas.js';

const TEST_SECRET = 'unit-test-secret-that-is-at-least-32-characters-long';

describe('password utils', () => {
  it('hashes and verifies passwords without storing plaintext', async () => {
    const plain = 'S3curePassw0rd!';
    const hash = await hashPassword(plain, 4);
    expect(hash).not.toBe(plain);
    expect(await verifyPassword(plain, hash)).toBe(true);
    expect(await verifyPassword('WrongPassword', hash)).toBe(false);
  });
});

describe('jwt utils', () => {
  it('signs and verifies valid tokens', () => {
    const token = signAccessToken(
      { sub: 'user-123', email: 'test@example.com', kind: 'user' },
      TEST_SECRET,
      '1h',
    );
    const payload = verifyAccessToken(token, TEST_SECRET);
    expect(payload).toEqual({ sub: 'user-123', email: 'test@example.com', kind: 'user' });
  });

  it('rejects expired tokens', () => {
    const expired = jwt.sign(
      { sub: 'user-123', email: 'test@example.com', kind: 'user' },
      TEST_SECRET,
      { expiresIn: -10, algorithm: 'HS256' },
    );
    expect(() => verifyAccessToken(expired, TEST_SECRET)).toThrow();
  });

  it('rejects tokens signed with a different secret', () => {
    const token = signAccessToken(
      { sub: 'user-123', email: 'test@example.com', kind: 'user' },
      TEST_SECRET,
      '1h',
    );
    expect(() => verifyAccessToken(token, 'another-secret-that-is-also-at-least-32-chars')).toThrow();
  });
});

describe('auth schemas', () => {
  it('normalizes signup email and allergens', () => {
    const parsed = SignupSchema.parse({
      email: '  Alice@Example.COM ',
      password: 'password123',
      allergens: ['Peanut', ' peanut ', 'Dairy'],
    });
    expect(parsed.email).toBe('alice@example.com');
    expect(parsed.allergens).toEqual(['peanut', 'dairy']);
    expect(parsed.defaultBudget).toBe(500);
    expect(parsed.city).toBe('Bengaluru');
  });

  it('defaults eval budget to 500 and validates allowed diets/cities', () => {
    const parsed = EvalTokenSchema.parse({
      diet: 'jain',
      allergens: ['onion'],
      city: 'Mumbai',
    });
    expect(parsed.budget).toBe(500);
    expect(() =>
      EvalTokenSchema.parse({ diet: 'vegan', allergens: [], city: 'Mumbai' }),
    ).toThrow();
    expect(() =>
      EvalTokenSchema.parse({ diet: 'veg', allergens: [], city: 'Kolkata' }),
    ).toThrow();
  });
});

describe('auth middleware', () => {
  const middleware = createAuthMiddleware(TEST_SECRET);

  it('rejects missing authorization header', () => {
    const req = { headers: {} } as Request;
    const next = vi.fn<(err?: unknown) => void>();
    middleware(req, {} as Response, next as NextFunction);
    expect(next).toHaveBeenCalledTimes(1);
    const err = next.mock.calls[0]?.[0] as { statusCode?: number };
    expect(err.statusCode).toBe(401);
  });

  it('attaches req.user for valid bearer token', () => {
    const token = signAccessToken(
      { sub: 'eval-456', email: 'eval@test.local', kind: 'eval' },
      TEST_SECRET,
      '1h',
    );
    const req = { headers: { authorization: `Bearer ${token}` } } as Request;
    const next = vi.fn<(err?: unknown) => void>();
    middleware(req, {} as Response, next as NextFunction);
    expect(next).toHaveBeenCalledWith();
    expect(req.user).toEqual({
      id: 'eval-456',
      email: 'eval@test.local',
      kind: 'eval',
    });
  });
});
