import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDatabase } from '../../../prisma/seed.js';
import { createApp } from './app.js';
import { ALLOWED_DIETS, type AppEnv } from './config/env.js';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error(
    'TEST_DATABASE_URL must be set to a dedicated test PostgreSQL database to run integration tests.',
  );
}

const TEST_JWT_SECRET = 'integration-test-jwt-secret-at-least-32-characters';

const testEnv: AppEnv = {
  NODE_ENV: 'test',
  PORT: 0,
  CORS_ORIGIN: 'http://localhost:5173',
  LOG_LEVEL: 'silent',
  DATABASE_URL: testDatabaseUrl,
  JWT_SECRET: TEST_JWT_SECRET,
  JWT_EXPIRES_IN: '1h',
  BCRYPT_ROUNDS: 4,
  AUTH_RATE_LIMIT_WINDOW_MS: 60000,
  AUTH_RATE_LIMIT_MAX: 1000,
  TRAVEL_SPEED_KMPH: 24,
  ROUTE_DISTANCE_MULTIPLIER: 1.3,
  ORDER_CONFIRMATION_TTL_SECONDS: 300,
  HIGH_VALUE_THRESHOLD_INR: 2000,
  SIMULATOR_STEP_SECONDS: 30,
  SIMULATOR_POLL_INTERVAL_MS: 60000,
  SIMULATOR_ENABLED: false,
  MCP_ALLOWED_HOSTS: undefined,
  GEMINI_API_KEY: undefined,
  GEMINI_MODEL: undefined,
  MCP_BASE_URL: undefined,
  AGENT_MAX_TOOL_ROUNDS: 8,
  AGENT_TIMEOUT_MS: 30000,
};

const prisma = new PrismaClient({
  datasources: { db: { url: testDatabaseUrl } },
});

const app = createApp({ prisma, env: testEnv });

describe('Phase 1 PostgreSQL integration tests', () => {
  beforeAll(async () => {
    // Safety guard: refuse to wipe a database whose name does not contain "test".
    if (!testDatabaseUrl.toLowerCase().includes('test')) {
      throw new Error(`Refusing destructive cleanup on non-test database URL: ${testDatabaseUrl}`);
    }
    await prisma.userProfile.deleteMany();
    await prisma.user.deleteMany();
    await prisma.dish.deleteMany();
    await prisma.restaurant.deleteMany();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('database seeding and integrity', () => {
    it('seeds exactly 120 restaurants and 3,000 dishes and is idempotent on re-run', async () => {
      const firstRun = await seedDatabase(prisma);
      expect(firstRun.restaurants).toEqual({ inserted: 120, updated: 0, rejected: 0 });
      expect(firstRun.dishes).toEqual({ inserted: 3000, updated: 0, rejected: 0 });

      const secondRun = await seedDatabase(prisma);
      expect(secondRun.restaurants).toEqual({ inserted: 0, updated: 120, rejected: 0 });
      expect(secondRun.dishes).toEqual({ inserted: 0, updated: 3000, rejected: 0 });

      const [rCount, dCount, closedCount] = await Promise.all([
        prisma.restaurant.count(),
        prisma.dish.count(),
        prisma.restaurant.count({ where: { isOpen: false } }),
      ]);
      expect(rCount).toBe(120);
      expect(dCount).toBe(3000);
      expect(closedCount).toBe(9);
    });

    it('links D0001 to R001 and enforces restaurant foreign key integrity', async () => {
      const r001 = await prisma.restaurant.findUnique({ where: { id: 'R001' } });
      const d0001 = await prisma.dish.findUnique({
        where: { id: 'D0001' },
        include: { restaurant: true },
      });
      expect(r001).not.toBeNull();
      expect(d0001).not.toBeNull();
      expect(d0001?.restaurantId).toBe('R001');
      expect(d0001?.restaurant.id).toBe('R001');

      await expect(
        prisma.dish.create({
          data: {
            id: 'D_ORPHAN_TEST',
            restaurantId: 'R999',
            name: 'Orphan Dish',
            vegType: 'veg',
            jainFriendly: false,
            spiceLevel: 1,
            allergens: [],
            price: 100,
            prepMinutes: 10,
            rating: 4,
          },
        }),
      ).rejects.toThrow();
    });
  });

  describe('auth and profile routes', () => {
    const email = 'alice@twiggy-genie.test';
    const password = 'StrongPassword123!';
    let token = '';

    it('signs up a user and never returns passwordHash', async () => {
      const res = await request(app).post('/api/auth/signup').send({
        email,
        password,
        city: 'Bengaluru',
        diet: 'veg',
        allergens: ['Peanut'],
        defaultBudget: 600,
        address: 'Indiranagar, Bengaluru',
      });

      expect(res.status).toBe(201);
      expect(typeof res.body.token).toBe('string');
      expect(res.body.user.email).toBe(email);
      expect(res.body.user.passwordHash).toBeUndefined();
      expect(res.body.user.profile.city).toBe('Bengaluru');
      expect(res.body.user.profile.diet).toBe('veg');
      expect(res.body.user.profile.allergens).toEqual(['peanut']);
      expect(res.body.user.profile.defaultBudget).toBe(600);
      token = res.body.token;
    });

    it('rejects duplicate signup with 409', async () => {
      const res = await request(app).post('/api/auth/signup').send({
        email,
        password,
      });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('EMAIL_EXISTS');
    });

    it('logs in with valid credentials and rejects invalid password', async () => {
      const okRes = await request(app).post('/api/auth/login').send({ email, password });
      expect(okRes.status).toBe(200);
      expect(typeof okRes.body.token).toBe('string');
      expect(okRes.body.user.passwordHash).toBeUndefined();

      const badRes = await request(app)
        .post('/api/auth/login')
        .send({ email, password: 'WrongPassword' });
      expect(badRes.status).toBe(401);
      expect(badRes.body.error.code).toBe('INVALID_CREDENTIALS');
    });

    it('rejects invalid and expired JWT tokens', async () => {
      const badTokenRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer not-a-valid-token');
      expect(badTokenRes.status).toBe(401);

      const expired = jwt.sign(
        { sub: 'some-id', email: 'expired@test.local', kind: 'user' },
        TEST_JWT_SECRET,
        { expiresIn: -60, algorithm: 'HS256' },
      );
      const expiredRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${expired}`);
      expect(expiredRes.status).toBe(401);
    });

    it('returns current user on GET /api/auth/me', async () => {
      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(200);
      expect(res.body.user.email).toBe(email);
      expect(res.body.user.passwordHash).toBeUndefined();
    });

    it('updates user profile via PATCH /api/profile and rejects client userId injection', async () => {
      const res = await request(app)
        .patch('/api/profile')
        .set('Authorization', `Bearer ${token}`)
        .send({
          city: 'Mumbai',
          diet: 'jain',
          allergens: ['gluten', 'dairy'],
          defaultBudget: 800,
          address: 'Bandra West, Mumbai',
          latitude: 19.0596,
          longitude: 72.8295,
        });

      expect(res.status).toBe(200);
      expect(res.body.profile.city).toBe('Mumbai');
      expect(res.body.profile.diet).toBe('jain');
      expect(res.body.profile.allergens).toEqual(['gluten', 'dairy']);
      expect(res.body.profile.defaultBudget).toBe(800);
      expect(res.body.profile.latitude).toBe(19.0596);
      expect(res.body.profile.longitude).toBe(72.8295);

      const injectRes = await request(app)
        .patch('/api/profile')
        .set('Authorization', `Bearer ${token}`)
        .send({ userId: 'another-user-id', city: 'Pune' });
      expect(injectRes.status).toBe(400);
    });
  });

  describe('mandatory evaluation token contract', () => {
    it('returns exact { token } contract and works with protected routes', async () => {
      const res = await request(app)
        .post('/api/eval/token')
        .send({
          diet: 'veg',
          allergens: ['peanut'],
          city: 'Bengaluru',
          budget: 500,
        });

      expect(res.status).toBe(200);
      expect(Object.keys(res.body)).toEqual(['token']);
      expect(typeof res.body.token).toBe('string');

      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${res.body.token}`);
      expect(meRes.status).toBe(200);
      expect(meRes.body.user.profile.diet).toBe('veg');
      expect(meRes.body.user.profile.allergens).toEqual(['peanut']);
      expect(meRes.body.user.profile.city).toBe('Bengaluru');
      expect(meRes.body.user.profile.defaultBudget).toBe(500);
    });

    it('supports all four diet values and defaults budget to 500', async () => {
      for (const diet of ALLOWED_DIETS) {
        const res = await request(app)
          .post('/api/eval/token')
          .send({
            diet,
            allergens: [],
            city: 'Hyderabad',
          });
        expect(res.status).toBe(200);
        expect(Object.keys(res.body)).toEqual(['token']);

        const meRes = await request(app)
          .get('/api/auth/me')
          .set('Authorization', `Bearer ${res.body.token}`);
        expect(meRes.status).toBe(200);
        expect(meRes.body.user.profile.diet).toBe(diet);
        expect(meRes.body.user.profile.defaultBudget).toBe(500);
      }
    });

    it('creates a fresh user on every request', async () => {
      const payload = { diet: 'veg', allergens: ['peanut'], city: 'Delhi', budget: 450 };
      const r1 = await request(app).post('/api/eval/token').send(payload);
      const r2 = await request(app).post('/api/eval/token').send(payload);

      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);

      const me1 = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${r1.body.token}`);
      const me2 = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${r2.body.token}`);

      expect(me1.body.user.id).not.toBe(me2.body.user.id);
      expect(me1.body.user.email).not.toBe(me2.body.user.email);
    });

    it('rejects unsupported city and diet values', async () => {
      const badCity = await request(app)
        .post('/api/eval/token')
        .send({ diet: 'veg', allergens: [], city: 'Jaipur', budget: 500 });
      expect(badCity.status).toBe(400);

      const badDiet = await request(app)
        .post('/api/eval/token')
        .send({ diet: 'keto', allergens: [], city: 'Pune', budget: 500 });
      expect(badDiet.status).toBe(400);
    });
  });
});
