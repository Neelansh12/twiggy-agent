import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { AppError } from '../../utils/errors.js';
import { signAccessToken } from '../../utils/jwt.js';
import { hashPassword, verifyPassword } from '../../utils/password.js';
import type { EvalTokenInput, LoginInput, SignupInput } from './auth.schemas.js';
import { toSafeUser, type SafeUser } from './auth.types.js';

export interface AuthServiceConfig {
  jwtSecret: string;
  jwtExpiresIn: string;
  bcryptRounds: number;
}

export class AuthService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly config: AuthServiceConfig,
  ) {}

  async signup(input: SignupInput): Promise<{ token: string; user: SafeUser }> {
    const passwordHash = await hashPassword(input.password, this.config.bcryptRounds);

    try {
      const user = await this.prisma.user.create({
        data: {
          email: input.email,
          passwordHash,
          profile: {
            create: {
              city: input.city,
              diet: input.diet,
              allergens: input.allergens,
              defaultBudget: input.defaultBudget,
              address: input.address ?? null,
              latitude: input.latitude ?? null,
              longitude: input.longitude ?? null,
            },
          },
        },
        include: { profile: true },
      });

      const token = signAccessToken(
        { sub: user.id, email: user.email, kind: 'user' },
        this.config.jwtSecret,
        this.config.jwtExpiresIn,
      );

      return { token, user: toSafeUser(user) };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
      }
      throw err;
    }
  }

  async login(input: LoginInput): Promise<{ token: string; user: SafeUser }> {
    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      include: { profile: true },
    });

    if (!user) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const valid = await verifyPassword(input.password, user.passwordHash);
    if (!valid) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const token = signAccessToken(
      { sub: user.id, email: user.email, kind: 'user' },
      this.config.jwtSecret,
      this.config.jwtExpiresIn,
    );

    return { token, user: toSafeUser(user) };
  }

  async getCurrentUser(userId: string): Promise<SafeUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { profile: true },
    });

    if (!user) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Authenticated user no longer exists');
    }

    return toSafeUser(user);
  }

  async issueEvalToken(input: EvalTokenInput): Promise<{ token: string }> {
    const uniqueEmail = `eval-${randomUUID()}@eval.twiggy-genie.local`;
    const randomPasswordHash = await hashPassword(randomUUID(), this.config.bcryptRounds);

    const user = await this.prisma.user.create({
      data: {
        email: uniqueEmail,
        passwordHash: randomPasswordHash,
        profile: {
          create: {
            city: input.city,
            diet: input.diet,
            allergens: input.allergens,
            defaultBudget: input.budget,
            address: null,
            latitude: null,
            longitude: null,
          },
        },
      },
    });

    const token = signAccessToken(
      { sub: user.id, email: user.email, kind: 'eval' },
      this.config.jwtSecret,
      this.config.jwtExpiresIn,
    );

    return { token };
  }
}
