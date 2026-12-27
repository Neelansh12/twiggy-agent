import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppWithServices } from '../../app.js';
import type { AppEnv } from '../../config/env.js';
import { digestConfirmationId } from '../policies/confirmation.policy.js';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error(
    'TEST_DATABASE_URL must be set to a dedicated test PostgreSQL database to run integration tests.',
  );
}

const env: AppEnv = {
  NODE_ENV: 'test',
  PORT: 0,
  CORS_ORIGIN: 'http://localhost:5173',
  LOG_LEVEL: 'silent',
  DATABASE_URL: testDatabaseUrl,
  JWT_SECRET: 'checkout-confirmation-integration-secret-at-least-32-chars',
  JWT_EXPIRES_IN: '1h',
  BCRYPT_ROUNDS: 4,
  AUTH_RATE_LIMIT_WINDOW_MS: 60000,
  AUTH_RATE_LIMIT_MAX: 1000,
  TRAVEL_SPEED_KMPH: 24,
  ROUTE_DISTANCE_MULTIPLIER: 1.3,
  ORDER_CONFIRMATION_TTL_SECONDS: 300,
  HIGH_VALUE_THRESHOLD_INR: 2000,
  SIMULATOR_STEP_SECONDS: 10,
  SIMULATOR_POLL_INTERVAL_MS: 60000,
  SIMULATOR_ENABLED: false,
  MCP_ALLOWED_HOSTS: undefined,
  GEMINI_API_KEY: undefined,
  GEMINI_MODEL: undefined,
  MCP_BASE_URL: undefined,
  AGENT_MAX_TOOL_ROUNDS: 8,
  AGENT_TIMEOUT_MS: 30000,
};

const prisma = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
const { app } = createAppWithServices({ prisma, env });

describe('checkout confirmation policy integration', () => {
  let userId: string | undefined;
  let dishId: string;
  let restaurantId: string;
  let originalRestaurant: { isOpen: boolean; openHours: string } | undefined;

  beforeAll(async () => {
    await prisma.$connect();
    const dishes = await prisma.dish.findMany({
      where: { vegType: 'veg' },
      orderBy: { id: 'asc' },
      include: { restaurant: true },
    });
    const dish = dishes.find(
      (candidate) => !candidate.allergens.some((allergen) => allergen.toLowerCase() === 'peanut'),
    );
    if (!dish) throw new Error('The test database must contain a peanut-free vegetarian dish');
    dishId = dish.id;
    restaurantId = dish.restaurantId;
    originalRestaurant = {
      isOpen: dish.restaurant.isOpen,
      openHours: dish.restaurant.openHours,
    };
  });

  afterAll(async () => {
    if (userId) {
      const existingOrders = await prisma.order.count({ where: { userId } });
      if (existingOrders === 0) {
        await prisma.orderConfirmation.deleteMany({ where: { userId } });
        await prisma.user.delete({ where: { id: userId } });
      }
    }
    if (originalRestaurant) {
      await prisma.restaurant.update({
        where: { id: restaurantId },
        data: originalRestaurant,
      });
    }
    await prisma.$disconnect();
  });

  it('invalidates an order preview when the allergy profile changes', async () => {
    const restaurant = await prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
    });
    originalRestaurant = { isOpen: restaurant.isOpen, openHours: restaurant.openHours };
    await prisma.restaurant.update({
      where: { id: restaurantId },
      data: { isOpen: true, openHours: '00:00-24:00' },
    });

    try {
      const tokenResponse = await request(app).post('/api/eval/token').send({
        diet: 'veg',
        allergens: [],
        city: restaurant.city,
        budget: 5000,
      });
      expect(tokenResponse.status).toBe(200);
      const token = tokenResponse.body.token as string;

      const identityResponse = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`);
      expect(identityResponse.status).toBe(200);
      userId = identityResponse.body.user.id as string;

      const cartResponse = await request(app)
        .post('/api/cart/items')
        .set('Authorization', `Bearer ${token}`)
        .send({ dishId, quantity: 1 });
      expect(cartResponse.status).toBe(201);

      const previewResponse = await request(app)
        .post('/api/orders/preview')
        .set('Authorization', `Bearer ${token}`)
        .send({});
      expect(previewResponse.status).toBe(200);

      const profileResponse = await request(app)
        .patch('/api/profile')
        .set('Authorization', `Bearer ${token}`)
        .send({ allergens: ['peanut'] });
      expect(profileResponse.status).toBe(200);

      const placementResponse = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${token}`)
        .send({
          confirmationId: previewResponse.body.confirmationId,
          highValueAcknowledged: false,
        });
      expect(placementResponse.status).toBe(409);
      expect(placementResponse.body.error.code).toBe('CART_MODIFIED');
      expect(await prisma.order.count({ where: { userId } })).toBe(0);

      const confirmation = await prisma.orderConfirmation.findUnique({
        where: {
          confirmationDigest: digestConfirmationId(previewResponse.body.confirmationId as string),
        },
      });
      expect(confirmation?.consumedAt).toBeNull();
    } finally {
      await prisma.restaurant.update({
        where: { id: restaurantId },
        data: originalRestaurant,
      });
    }
  });
});
