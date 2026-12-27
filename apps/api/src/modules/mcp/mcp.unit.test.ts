import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../../config/env.js';
import { errorHandler } from '../../middleware/error.middleware.js';
import { AppError } from '../../utils/errors.js';
import { createMcpRouter } from './mcp.handler.js';
import { createTwiggyMcpServer, MCP_TOOL_NAMES } from './mcp.server.js';

function createMockServices() {
  return {
    restaurantsService: {
      searchRestaurants: vi.fn().mockResolvedValue({
        city: 'Bengaluru',
        coordinateSource: 'city_centre_fallback',
        restaurants: [],
      }),
    },
    menusService: {
      getMenu: vi.fn().mockResolvedValue({
        restaurant: {
          id: 'R001',
          name: 'Chaat Hub 1',
          city: 'Bengaluru',
          cuisine: 'South Indian',
          rating: 4.7,
          openHours: '10:00-23:00',
          isOpen: true,
          available: true,
          unavailableReason: null,
          distanceKm: 1.2,
        },
        dishes: [],
      }),
    },
    cartService: {
      addItem: vi.fn().mockResolvedValue({
        id: 'c1',
        restaurantId: 'R001',
        restaurantName: 'Chaat Hub 1',
        effectiveBudgetLimit: 500,
        subtotal: 343,
        itemCount: 1,
        items: [],
      }),
      getCart: vi.fn().mockResolvedValue({
        id: 'c1',
        restaurantId: 'R001',
        restaurantName: 'Chaat Hub 1',
        effectiveBudgetLimit: 500,
        subtotal: 343,
        itemCount: 1,
        items: [],
      }),
    },
    checkoutService: {
      previewOrder: vi.fn().mockResolvedValue({
        confirmationId: 'conf-1234567890123456',
        restaurant: { id: 'R001', name: 'Chaat Hub 1', city: 'Bengaluru', cuisine: 'South Indian' },
        items: [],
        subtotal: 343,
        effectiveBudgetLimit: 500,
        deliveryEtaMinutes: 18,
        expiresAt: '2026-12-23T12:00:00.000Z',
        highValueAcknowledgementRequired: false,
      }),
      placeOrder: vi.fn().mockResolvedValue({ id: 'ord-1', status: 'PLACED' }),
    },
    ordersService: {
      getOrderById: vi.fn().mockResolvedValue({ id: 'ord-1', status: 'PLACED' }),
      cancelOrder: vi.fn().mockResolvedValue({ id: 'ord-1', status: 'CANCELLED' }),
    },
  };
}

describe('MCP server (SDK v2 + Zod v4)', () => {
  it('returns 400 when a required Host header is missing', async () => {
    const services = createMockServices();
    const app = express();
    app.use(
      '/mcp',
      createMcpRouter({
        env: { NODE_ENV: 'production', MCP_ALLOWED_HOSTS: undefined } as AppEnv,
        requireAuth: (req, _res, next) => {
          Object.assign(req, {
            user: { id: 'user-a', email: 'a@test.local', kind: 'eval' as const },
          });
          next();
        },
        services: services as never,
      }),
    );
    app.use(errorHandler);

    const response = await request(app).post('/mcp').set('Host', '').send({});

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_HOST_HEADER');
  });

  it('registers exactly the 8 required snake_case tools with valid JSON schemas', async () => {
    const services = createMockServices();
    const server = createTwiggyMcpServer({
      user: { id: 'user-a', email: 'a@test.local', kind: 'eval' },
      services: services as never,
    });
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const listResult = await client.listTools();
    const names = listResult.tools.map((t) => t.name).sort();
    expect(names).toEqual([...MCP_TOOL_NAMES].sort());
    expect(listResult.tools).toHaveLength(8);

    for (const tool of listResult.tools) {
      expect(tool.description).toBeTruthy();
      expect(tool.inputSchema).toBeDefined();
      expect(tool.inputSchema.type).toBe('object');
    }

    await client.close();
    await server.close();
  });

  it('binds tool execution strictly to authenticated userId and forwards snake_case args', async () => {
    const services = createMockServices();
    const server = createTwiggyMcpServer({
      user: { id: 'user-verified-1', email: 'u1@test.local', kind: 'eval' },
      services: services as never,
    });
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const searchRes = await client.callTool({
      name: 'search_restaurants',
      arguments: {
        city: 'Bengaluru',
        vegetarian_only: true,
        jain_only: true,
        max_price: 400,
        spice_level: 2,
      },
    });
    expect(searchRes.isError).toBeFalsy();
    expect(services.restaurantsService.searchRestaurants).toHaveBeenCalledWith(
      'user-verified-1',
      expect.objectContaining({
        city: 'Bengaluru',
        veg: true,
        jainOnly: true,
        maxPrice: 400,
        spiceLevel: 2,
      }),
    );

    const addRes = await client.callTool({
      name: 'add_to_cart',
      arguments: { dish_id: 'D0001', quantity: 1, max_total: 450, replace_cart: true },
    });
    expect(addRes.isError).toBeFalsy();
    expect(services.cartService.addItem).toHaveBeenCalledWith('user-verified-1', {
      dishId: 'D0001',
      quantity: 1,
      maxTotal: 450,
      replaceCart: true,
    });

    // Reject client-supplied user_id
    const injectRes = await client.callTool({
      name: 'add_to_cart',
      arguments: { dish_id: 'D0001', quantity: 1, user_id: 'evil-user' },
    });
    expect(injectRes.isError).toBe(true);

    await client.close();
    await server.close();
  });

  it('surfaces service errors as MCP error results (isError: true)', async () => {
    const services = createMockServices();
    services.cartService.addItem.mockRejectedValueOnce(
      new AppError(422, 'DISH_INCOMPATIBLE', 'Contains restricted allergen(s): peanut'),
    );

    const server = createTwiggyMcpServer({
      user: { id: 'user-a', email: 'a@test.local', kind: 'eval' },
      services: services as never,
    });
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const res = await client.callTool({
      name: 'add_to_cart',
      arguments: { dish_id: 'D0002', quantity: 1 },
    });
    expect(res.isError).toBe(true);
    const content = res.content as Array<{ type: string; text?: string }>;
    const parsed = JSON.parse(content[0]?.text ?? '{}') as { error?: { code?: string } };
    expect(parsed.error?.code).toBe('DISH_INCOMPATIBLE');

    await client.close();
    await server.close();
  });
});
