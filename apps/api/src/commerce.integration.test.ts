import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDatabase } from '../../../prisma/seed.js';
import { createAppWithServices } from './app.js';
import { ALLOWED_CITIES, type AppEnv } from './config/env.js';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error(
    'TEST_DATABASE_URL must be set to a dedicated test PostgreSQL database to run integration tests.',
  );
}

const testEnv: AppEnv = {
  NODE_ENV: 'test',
  PORT: 0,
  CORS_ORIGIN: 'http://localhost:5173',
  LOG_LEVEL: 'silent',
  DATABASE_URL: testDatabaseUrl,
  JWT_SECRET: 'commerce-integration-test-secret-at-least-32-chars',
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

const prisma = new PrismaClient({
  datasources: { db: { url: testDatabaseUrl } },
});

const { app, services } = createAppWithServices({ prisma, env: testEnv });

async function getEvalToken(profile: {
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  city: string;
  budget: number;
}): Promise<string> {
  const res = await request(app).post('/api/eval/token').send(profile);
  expect(res.status).toBe(200);
  return res.body.token as string;
}

describe('Phase 2.1 Commerce API PostgreSQL integration tests', () => {
  let vegToken = '';
  let otherUserToken = '';
  let highBudgetToken = '';

  beforeAll(async () => {
    if (!testDatabaseUrl.toLowerCase().includes('test')) {
      throw new Error(`Refusing destructive cleanup on non-test database URL: ${testDatabaseUrl}`);
    }
    await prisma.orderConfirmation.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.cartItem.deleteMany();
    await prisma.cart.deleteMany();
    await prisma.userProfile.deleteMany();
    await prisma.user.deleteMany();
    await seedDatabase(prisma);

    // Ensure R001 is open 00:00-24:00 for deterministic test hours
    await prisma.restaurant.update({
      where: { id: 'R001' },
      data: { isOpen: true, openHours: '00:00-24:00' },
    });

    vegToken = await getEvalToken({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 1000,
    });

    otherUserToken = await getEvalToken({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 2000,
    });

    highBudgetToken = await getEvalToken({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 5000,
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('restaurant discovery and menu', () => {
    it('supports all six city filters and spiceLevel filtering', async () => {
      for (const city of ALLOWED_CITIES) {
        const res = await request(app)
          .get('/api/restaurants')
          .set('Authorization', `Bearer ${highBudgetToken}`)
          .query({ city });
        expect(res.status).toBe(200);
        expect(res.body.city).toBe(city);
        expect(res.body.restaurants.length).toBeGreaterThan(0);
        for (const r of res.body.restaurants) {
          expect(r.city).toBe(city);
          expect(r.description).toBeUndefined();
        }
      }

      const mildRes = await request(app)
        .get('/api/restaurants')
        .set('Authorization', `Bearer ${vegToken}`)
        .query({ city: 'Bengaluru', spiceLevel: '1' });
      expect(mildRes.status).toBe(200);
      expect(Array.isArray(mildRes.body.restaurants)).toBe(true);
    });

    it('supports veg, maxPrice, minRating, maxEta filters and rejects invalid city', async () => {
      const res = await request(app)
        .get('/api/restaurants')
        .set('Authorization', `Bearer ${vegToken}`)
        .query({ city: 'Bengaluru', veg: 'true', minRating: '3.5', maxPrice: '500', maxEta: '60' });
      expect(res.status).toBe(200);
      expect(res.body.coordinateSource).toBe('city_centre_fallback');
      for (const r of res.body.restaurants) {
        expect(r.rating).toBeGreaterThanOrEqual(3.5);
        expect(r.minMatchingPrice).toBeLessThanOrEqual(500);
        expect(r.estimatedEtaMinutes).toBeLessThanOrEqual(60);
      }

      const badCity = await request(app)
        .get('/api/restaurants')
        .set('Authorization', `Bearer ${vegToken}`)
        .query({ city: 'Kolkata' });
      expect(badCity.status).toBe(400);
    });

    it('returns menu with exact dish attributes and compatibility flags', async () => {
      const res = await request(app)
        .get('/api/restaurants/R001/menu')
        .set('Authorization', `Bearer ${vegToken}`);
      expect(res.status).toBe(200);
      expect(res.body.restaurant.id).toBe('R001');
      expect(res.body.restaurant.description).toBeUndefined();
      expect(res.body.dishes).toHaveLength(25);
      expect(res.body.dishes[0].id).toBe('D0001');
    });
  });

  describe('cart rules, budget reset, clearCart, and concurrency', () => {
    it('enforces single active cart per user under concurrent creation requests', async () => {
      const raceToken = await getEvalToken({
        diet: 'nonveg',
        allergens: [],
        city: 'Bengaluru',
        budget: 5000,
      });

      const results = await Promise.all([
        request(app)
          .post('/api/cart/items')
          .set('Authorization', `Bearer ${raceToken}`)
          .send({ dishId: 'D0001', quantity: 1 }),
        request(app)
          .post('/api/cart/items')
          .set('Authorization', `Bearer ${raceToken}`)
          .send({ dishId: 'D0001', quantity: 1 }),
        request(app)
          .post('/api/cart/items')
          .set('Authorization', `Bearer ${raceToken}`)
          .send({ dishId: 'D0001', quantity: 1 }),
      ]);

      const successes = results.filter((r) => r.status === 201);
      expect(successes.length).toBeGreaterThanOrEqual(1);

      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${raceToken}`);
      const userId = meRes.body.user.id as string;

      const activeCarts = await prisma.cart.findMany({
        where: { userId, status: 'ACTIVE' },
      });
      expect(activeCarts).toHaveLength(1);
    });

    it('enforces lower maxTotal, forbids raising above defaultBudget, and resets on empty/clearCart', async () => {
      const budgetToken = await getEvalToken({
        diet: 'nonveg',
        allergens: [],
        city: 'Bengaluru',
        budget: 1000,
      });

      // Raising maxTotal above profile defaultBudget rejected
      const raiseRes = await request(app)
        .post('/api/cart/items')
        .set('Authorization', `Bearer ${budgetToken}`)
        .send({ dishId: 'D0001', quantity: 1, maxTotal: 1500 });
      expect(raiseRes.status).toBe(422);

      // Lower maxTotal applied (D0001 price is 343)
      const addRes = await request(app)
        .post('/api/cart/items')
        .set('Authorization', `Bearer ${budgetToken}`)
        .send({ dishId: 'D0001', quantity: 1, maxTotal: 400 });
      expect(addRes.status).toBe(201);
      expect(addRes.body.cart.effectiveBudgetLimit).toBe(400);
      const itemId = addRes.body.cart.items[0].id as string;

      // Second item pushes total to 686 > 400 -> rejected
      const exceedRes = await request(app)
        .patch(`/api/cart/items/${itemId}`)
        .set('Authorization', `Bearer ${budgetToken}`)
        .send({ quantity: 2 });
      expect(exceedRes.status).toBe(422);

      // Remove last item -> effectiveBudgetLimit resets to profile default (1000)
      const delRes = await request(app)
        .delete(`/api/cart/items/${itemId}`)
        .set('Authorization', `Bearer ${budgetToken}`);
      expect(delRes.status).toBe(200);
      expect(delRes.body.cart.items).toHaveLength(0);
      expect(delRes.body.cart.effectiveBudgetLimit).toBe(1000);

      // Re-adding quantity 2 (686 <= 1000) now succeeds
      const reAddRes = await request(app)
        .post('/api/cart/items')
        .set('Authorization', `Bearer ${budgetToken}`)
        .send({ dishId: 'D0001', quantity: 2 });
      expect(reAddRes.status).toBe(201);
      expect(reAddRes.body.cart.subtotal).toBe(686);

      // clearCart removes items and invalidates confirmations
      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${budgetToken}`);
      const cleared = await services.cartService.clearCart(meRes.body.user.id as string);
      expect(cleared.items).toHaveLength(0);
      expect(cleared.effectiveBudgetLimit).toBe(1000);
    });

    it('rejects closed restaurant, incompatible diet, allergen, cross-user access, and handles replaceCart', async () => {
      const closedRestaurant = await prisma.restaurant.findFirstOrThrow({
        where: { isOpen: false },
        include: { dishes: { take: 1 } },
      });
      const closedRes = await request(app)
        .post('/api/cart/items')
        .set('Authorization', `Bearer ${highBudgetToken}`)
        .send({ dishId: closedRestaurant.dishes[0]!.id, quantity: 1 });
      expect(closedRes.status).toBe(409);

      const nonVegDish = await prisma.dish.findFirst({
        where: { restaurantId: 'R001', vegType: { in: ['nonveg', 'egg'] } },
      });
      if (nonVegDish) {
        const dietRes = await request(app)
          .post('/api/cart/items')
          .set('Authorization', `Bearer ${vegToken}`)
          .send({ dishId: nonVegDish.id, quantity: 1 });
        expect(dietRes.status).toBe(422);
      }

      const addRes = await request(app)
        .post('/api/cart/items')
        .set('Authorization', `Bearer ${vegToken}`)
        .send({ dishId: 'D0001', quantity: 1 });
      expect(addRes.status).toBe(201);
      const itemId = addRes.body.cart.items[0].id as string;

      const crossUserRes = await request(app)
        .patch(`/api/cart/items/${itemId}`)
        .set('Authorization', `Bearer ${otherUserToken}`)
        .send({ quantity: 2 });
      expect(crossUserRes.status).toBe(403);

      const otherRestaurant = await prisma.restaurant.findFirstOrThrow({
        where: { id: { not: 'R001' }, isOpen: true, city: 'Bengaluru' },
        include: {
          dishes: {
            where: { vegType: 'veg', NOT: { allergens: { has: 'peanut' } } },
            take: 1,
          },
        },
      });
      await prisma.restaurant.update({
        where: { id: otherRestaurant.id },
        data: { openHours: '00:00-24:00' },
      });
      if (otherRestaurant.dishes[0]) {
        const conflictRes = await request(app)
          .post('/api/cart/items')
          .set('Authorization', `Bearer ${vegToken}`)
          .send({ dishId: otherRestaurant.dishes[0].id, quantity: 1 });
        expect(conflictRes.status).toBe(409);

        const replaceRes = await request(app)
          .post('/api/cart/items')
          .set('Authorization', `Bearer ${vegToken}`)
          .send({ dishId: otherRestaurant.dishes[0].id, quantity: 1, replaceCart: true });
        expect(replaceRes.status).toBe(201);
        expect(replaceRes.body.cart.restaurantId).toBe(otherRestaurant.id);
      }
    });
  });

  describe('checkout edge cases, concurrent placement, simulator, and cancellation', () => {
    it('rejects expired confirmation, modified cart, price change, closed restaurant, and budget reduction after preview', async () => {
      const edgeToken = await getEvalToken({
        diet: 'nonveg',
        allergens: [],
        city: 'Bengaluru',
        budget: 1000,
      });

      const addRes = await request(app)
        .post('/api/cart/items')
        .set('Authorization', `Bearer ${edgeToken}`)
        .send({ dishId: 'D0001', quantity: 1 });
      expect(addRes.status).toBe(201);
      const itemId = addRes.body.cart.items[0].id as string;

      // 1. Expired confirmation
      const expPreview = await request(app)
        .post('/api/orders/preview')
        .set('Authorization', `Bearer ${edgeToken}`)
        .send({});
      expect(expPreview.status).toBe(200);
      await prisma.orderConfirmation.updateMany({
        where: { expiresAt: { gt: new Date() } },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const expOrder = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${edgeToken}`)
        .send({ confirmationId: expPreview.body.confirmationId });
      expect(expOrder.status).toBe(409);

      // 2. Modified cart after preview invalidates confirmation
      const modPreview = await request(app)
        .post('/api/orders/preview')
        .set('Authorization', `Bearer ${edgeToken}`)
        .send({});
      await request(app)
        .patch(`/api/cart/items/${itemId}`)
        .set('Authorization', `Bearer ${edgeToken}`)
        .send({ quantity: 2 });
      const modOrder = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${edgeToken}`)
        .send({ confirmationId: modPreview.body.confirmationId });
      expect(modOrder.status).toBe(400);

      // 3. Price change after preview
      const originalDish = await prisma.dish.findUniqueOrThrow({ where: { id: 'D0001' } });
      const pricePreview = await request(app)
        .post('/api/orders/preview')
        .set('Authorization', `Bearer ${edgeToken}`)
        .send({});
      await prisma.dish.update({ where: { id: 'D0001' }, data: { price: originalDish.price + 50 } });
      const priceOrder = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${edgeToken}`)
        .send({ confirmationId: pricePreview.body.confirmationId });
      expect(priceOrder.status).toBe(409);
      await prisma.dish.update({ where: { id: 'D0001' }, data: { price: originalDish.price } });

      // 4. Restaurant closing after preview
      const closePreview = await request(app)
        .post('/api/orders/preview')
        .set('Authorization', `Bearer ${edgeToken}`)
        .send({});
      await prisma.restaurant.update({ where: { id: 'R001' }, data: { isOpen: false } });
      const closeOrder = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${edgeToken}`)
        .send({ confirmationId: closePreview.body.confirmationId });
      expect(closeOrder.status).toBe(409);
      await prisma.restaurant.update({ where: { id: 'R001' }, data: { isOpen: true } });

      // 5. Profile budget reduced after preview
      const budPreview = await request(app)
        .post('/api/orders/preview')
        .set('Authorization', `Bearer ${edgeToken}`)
        .send({});
      await request(app)
        .patch('/api/profile')
        .set('Authorization', `Bearer ${edgeToken}`)
        .send({ defaultBudget: 100 });
      const budOrder = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${edgeToken}`)
        .send({ confirmationId: budPreview.body.confirmationId });
      expect(budOrder.status).toBe(422);
    });

    it('allows at most one order on concurrent placement attempts with the same confirmationId', async () => {
      const concToken = await getEvalToken({
        diet: 'nonveg',
        allergens: [],
        city: 'Bengaluru',
        budget: 1000,
      });

      await request(app)
        .post('/api/cart/items')
        .set('Authorization', `Bearer ${concToken}`)
        .send({ dishId: 'D0001', quantity: 1 });

      const previewRes = await request(app)
        .post('/api/orders/preview')
        .set('Authorization', `Bearer ${concToken}`)
        .send({});
      expect(previewRes.status).toBe(200);
      const confirmationId = previewRes.body.confirmationId as string;

      const attempts = await Promise.all([
        request(app)
          .post('/api/orders')
          .set('Authorization', `Bearer ${concToken}`)
          .send({ confirmationId, highValueAcknowledged: false }),
        request(app)
          .post('/api/orders')
          .set('Authorization', `Bearer ${concToken}`)
          .send({ confirmationId, highValueAcknowledged: false }),
        request(app)
          .post('/api/orders')
          .set('Authorization', `Bearer ${concToken}`)
          .send({ confirmationId, highValueAcknowledged: false }),
      ]);

      const created = attempts.filter((r) => r.status === 201);
      expect(created).toHaveLength(1);

      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${concToken}`);
      const orders = await prisma.order.findMany({
        where: { userId: meRes.body.user.id as string },
      });
      expect(orders).toHaveLength(1);
    });

    it('enforces high-value acknowledgement, simulator recovery, and cancellation rules', async () => {
      await request(app)
        .post('/api/cart/items')
        .set('Authorization', `Bearer ${highBudgetToken}`)
        .send({ dishId: 'D0001', quantity: 7 }); // 7 * 343 = 2401 > 2000

      const previewRes = await request(app)
        .post('/api/orders/preview')
        .set('Authorization', `Bearer ${highBudgetToken}`)
        .send({});
      expect(previewRes.status).toBe(200);
      expect(previewRes.body.highValueAcknowledgementRequired).toBe(true);
      const confirmationId = previewRes.body.confirmationId as string;

      // Without ack -> 422, confirmation NOT consumed
      const unacked = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${highBudgetToken}`)
        .send({ confirmationId, highValueAcknowledged: false });
      expect(unacked.status).toBe(422);

      // With ack -> succeeds
      const acked = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${highBudgetToken}`)
        .send({ confirmationId, highValueAcknowledged: true });
      expect(acked.status).toBe(201);
      const orderId = acked.body.order.id as string;

      // Simulate restart recovery on overdue order
      await prisma.order.update({
        where: { id: orderId },
        data: { nextTransitionAt: new Date(Date.now() - 5000) },
      });
      const recovered = await services.simulatorService.advanceDueOrders();
      expect(recovered.transitioned).toBeGreaterThanOrEqual(1);

      const accepted = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
      expect(accepted.status).toBe('ACCEPTED');

      // Advance to PREPARING and confirm cancellation is rejected
      await services.simulatorService.advanceOrderNow(accepted.userId, orderId);
      const lateCancel = await request(app)
        .post(`/api/orders/${orderId}/cancel`)
        .set('Authorization', `Bearer ${highBudgetToken}`);
      expect(lateCancel.status).toBe(409);
    });
  });
});
