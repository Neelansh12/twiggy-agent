import 'dotenv/config';
import type { AddressInfo } from 'node:net';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDatabase } from '../../../prisma/seed.js';
import { createApp } from './app.js';
import type { AppEnv } from './config/env.js';
import { MCP_TOOL_NAMES } from './modules/mcp/mcp.server.js';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error(
    'TEST_DATABASE_URL must be set to a dedicated test PostgreSQL database to run MCP integration tests.',
  );
}

const testEnv: AppEnv = {
  NODE_ENV: 'test',
  PORT: 0,
  CORS_ORIGIN: 'http://localhost:5173',
  LOG_LEVEL: 'silent',
  DATABASE_URL: testDatabaseUrl,
  JWT_SECRET: 'mcp-integration-test-secret-at-least-32-chars',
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

describe('Phase 3 MCP Streamable HTTP integration tests', () => {
  let serverUrl = '';
  let closeServer: () => Promise<void>;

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

    await prisma.restaurant.update({
      where: { id: 'R001' },
      data: { isOpen: true, openHours: '00:00-24:00' },
    });

    await new Promise<void>((resolve) => {
      const server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        serverUrl = `http://127.0.0.1:${addr.port}`;
        closeServer = () => new Promise<void>((res) => server.close(() => res()));
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (closeServer) await closeServer();
    await prisma.$disconnect();
  });

  async function getToken(diet: 'veg' | 'nonveg', city = 'Bengaluru', budget = 1000) {
    const res = await request(app)
      .post('/api/eval/token')
      .send({ diet, allergens: [], city, budget });
    expect(res.status).toBe(200);
    return res.body.token as string;
  }

  async function connectMcp(token: string) {
    const transport = new StreamableHTTPClientTransport(new URL(`${serverUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    const client = new Client({ name: 'mcp-int-test', version: '1.0.0' });
    await client.connect(transport);
    return client;
  }

  it('rejects unauthenticated, invalid-token, bad-host, and unsupported method requests', async () => {
    const noToken = await request(app).post('/mcp').send({});
    expect(noToken.status).toBe(401);

    const badToken = await request(app)
      .post('/mcp')
      .set('Authorization', 'Bearer invalid-jwt')
      .send({});
    expect(badToken.status).toBe(401);

    const badHost = await request(app)
      .post('/mcp')
      .set('Host', 'evil.example.com')
      .set('Authorization', `Bearer ${await getToken('veg')}`)
      .send({});
    expect(badHost.status).toBe(403);

    const getMethod = await request(app)
      .get('/mcp')
      .set('Authorization', `Bearer ${await getToken('veg')}`);
    expect(getMethod.status).toBe(405);
  });

  it('supports full 8-tool lifecycle and enforces per-user isolation concurrently', async () => {
    const [tokenA, tokenB] = await Promise.all([getToken('veg'), getToken('nonveg')]);
    const [clientA, clientB] = await Promise.all([connectMcp(tokenA), connectMcp(tokenB)]);

    try {
      const tools = await clientA.listTools();
      expect(tools.tools.map((t) => t.name).sort()).toEqual([...MCP_TOOL_NAMES].sort());

      const search = await clientA.callTool({
        name: 'search_restaurants',
        arguments: { city: 'Bengaluru', vegetarian_only: true },
      });
      expect(search.isError).toBeFalsy();

      const menu = await clientA.callTool({
        name: 'get_menu',
        arguments: { restaurant_id: 'R001' },
      });
      expect(menu.isError).toBeFalsy();

      const addA = await clientA.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0001', quantity: 1 },
      });
      expect(addA.isError).toBeFalsy();

      const cartB = await clientB.callTool({ name: 'view_cart', arguments: {} });
      const cartBBody = JSON.parse(
        ((cartB.content as Array<{ text?: string }>)[0]?.text ?? '{}'),
      ) as { cart: { items: unknown[] } };
      expect(cartBBody.cart.items).toHaveLength(0);

      const previewRes = await clientA.callTool({ name: 'preview_order', arguments: {} });
      expect(previewRes.isError).toBeFalsy();
      const preview = JSON.parse(
        ((previewRes.content as Array<{ text?: string }>)[0]?.text ?? '{}'),
      ) as { confirmation_id: string };

      const crossPlace = await clientB.callTool({
        name: 'place_order',
        arguments: { confirmation_id: preview.confirmation_id },
      });
      expect(crossPlace.isError).toBe(true);

      const placeA = await clientA.callTool({
        name: 'place_order',
        arguments: { confirmation_id: preview.confirmation_id },
      });
      expect(placeA.isError).toBeFalsy();
      const order = JSON.parse(
        ((placeA.content as Array<{ text?: string }>)[0]?.text ?? '{}'),
      ) as { order: { id: string; status: string } };
      expect(order.order.status).toBe('PLACED');

      const trackB = await clientB.callTool({
        name: 'track_order',
        arguments: { order_id: order.order.id },
      });
      expect(trackB.isError).toBe(true);

      const cancelA = await clientA.callTool({
        name: 'cancel_order',
        arguments: { order_id: order.order.id },
      });
      expect(cancelA.isError).toBeFalsy();
    } finally {
      await Promise.all([clientA.close(), clientB.close()]);
    }
  });
});
