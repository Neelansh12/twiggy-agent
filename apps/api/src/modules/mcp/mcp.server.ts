import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ALLOWED_CITIES } from '../../config/env.js';
import type { McpExecutionContext } from './mcp.context.js';
import { formatMcpToolError, formatMcpToolSuccess } from './mcp.errors.js';

export const MCP_TOOL_NAMES = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
] as const;

/**
 * Creates a fresh, stateless MCP server instance bound strictly to one
 * authenticated user's execution context. Never stores global mutable user state.
 */
export function createTwiggyMcpServer(context: McpExecutionContext): McpServer {
  const server = new McpServer({
    name: 'twiggy-genie-mcp',
    version: '0.1.0',
  });

  const userId = context.user.id;
  const { restaurantsService, menusService, cartService, checkoutService, ordersService } =
    context.services;

  // 1. search_restaurants
  server.registerTool(
    'search_restaurants',
    {
      title: 'Search Restaurants',
      description:
        'Search restaurants respecting the authenticated user diet, allergens, city, price, rating, spice level, and delivery ETA. Does not return untrusted restaurant descriptions.',
      inputSchema: z
        .object({
          city: z.enum(ALLOWED_CITIES).optional(),
          cuisine: z.string().trim().min(1).max(100).optional(),
          max_price: z.number().int().positive().max(100000).optional(),
          min_rating: z.number().finite().min(0).max(5).optional(),
          max_eta: z.number().int().positive().max(300).optional(),
          vegetarian_only: z.boolean().optional(),
          spice_level: z.number().int().min(0).max(5).optional(),
          jain_only: z.boolean().optional(),
        })
        .strict(),
    },
    async (args) => {
      try {
        const result = await restaurantsService.searchRestaurants(userId, {
          city: args.city,
          cuisine: args.cuisine,
          veg: args.vegetarian_only,
          jainOnly: args.jain_only,
          maxPrice: args.max_price,
          minRating: args.min_rating,
          maxEta: args.max_eta,
          spiceLevel: args.spice_level,
        });
        return formatMcpToolSuccess(result);
      } catch (err) {
        return formatMcpToolError(err);
      }
    },
  );

  // 2. get_menu
  server.registerTool(
    'get_menu',
    {
      title: 'Get Restaurant Menu',
      description:
        'Retrieve structured menu dishes and per-user dietary/allergen eligibility for a restaurant ID (e.g. R001).',
      inputSchema: z
        .object({
          restaurant_id: z.string().trim().min(1).max(32),
        })
        .strict(),
    },
    async (args) => {
      try {
        const result = await menusService.getMenu(userId, args.restaurant_id);
        return formatMcpToolSuccess(result);
      } catch (err) {
        return formatMcpToolError(err);
      }
    },
  );

  // 3. add_to_cart
  server.registerTool(
    'add_to_cart',
    {
      title: 'Add Dish to Cart',
      description:
        'Add a compatible dish to the authenticated user cart with server-side diet, allergen, restaurant availability, and budget validation.',
      inputSchema: z
        .object({
          dish_id: z.string().trim().min(1).max(32),
          quantity: z.number().int().positive().max(20),
          max_total: z.number().int().positive().max(100000).optional(),
          replace_cart: z.boolean().optional().default(false),
        })
        .strict(),
    },
    async (args) => {
      try {
        const cart = await cartService.addItem(userId, {
          dishId: args.dish_id,
          quantity: args.quantity,
          maxTotal: args.max_total,
          replaceCart: args.replace_cart,
        });
        return formatMcpToolSuccess({
          cart,
          remaining_budget: Math.max(0, cart.effectiveBudgetLimit - cart.subtotal),
        });
      } catch (err) {
        return formatMcpToolError(err);
      }
    },
  );

  // 4. view_cart
  server.registerTool(
    'view_cart',
    {
      title: 'View Cart',
      description:
        'Return the authenticated user active cart, server-side subtotal, effective budget limit, and remaining budget.',
      inputSchema: z.object({}).strict(),
    },
    async () => {
      try {
        const cart = await cartService.getCart(userId);
        return formatMcpToolSuccess({
          cart,
          remaining_budget: Math.max(0, cart.effectiveBudgetLimit - cart.subtotal),
        });
      } catch (err) {
        return formatMcpToolError(err);
      }
    },
  );

  // 5. preview_order
  server.registerTool(
    'preview_order',
    {
      title: 'Preview Order',
      description:
        'Revalidate the active cart and generate a short-lived, single-use confirmation ID bound to this user and cart snapshot.',
      inputSchema: z.object({}).strict(),
    },
    async () => {
      try {
        const preview = await checkoutService.previewOrder(userId);
        return formatMcpToolSuccess({
          confirmation_id: preview.confirmationId,
          restaurant: preview.restaurant,
          items: preview.items,
          subtotal: preview.subtotal,
          delivery_fee: preview.deliveryFee,
          taxes: preview.taxes,
          total: preview.total,
          effective_budget_limit: preview.effectiveBudgetLimit,
          delivery_eta_minutes: preview.deliveryEtaMinutes,
          delivery_address: preview.deliveryAddress,
          expires_at: preview.expiresAt,
          high_value_acknowledgement_required: preview.highValueAcknowledgementRequired,
        });
      } catch (err) {
        return formatMcpToolError(err);
      }
    },
  );

  // 6. place_order
  server.registerTool(
    'place_order',
    {
      title: 'Place Order',
      description:
        'Place an order using a valid, expiring, single-use confirmation_id returned by preview_order. Orders above Rs. 2,000 require high_value_acknowledged=true.',
      inputSchema: z
        .object({
          confirmation_id: z.string().trim().min(16).max(256),
          high_value_acknowledged: z.boolean().optional().default(false),
        })
        .strict(),
    },
    async (args) => {
      try {
        const order = await checkoutService.placeOrder(userId, {
          confirmationId: args.confirmation_id,
          highValueAcknowledged: args.high_value_acknowledged,
        });
        return formatMcpToolSuccess({ order });
      } catch (err) {
        return formatMcpToolError(err);
      }
    },
  );

  // 7. track_order
  server.registerTool(
    'track_order',
    {
      title: 'Track Order',
      description:
        'Retrieve persisted details and current delivery status for an order owned by the authenticated user.',
      inputSchema: z
        .object({
          order_id: z.string().trim().min(1).max(64),
        })
        .strict(),
    },
    async (args) => {
      try {
        const order = await ordersService.getOrderById(userId, args.order_id);
        return formatMcpToolSuccess({ order });
      } catch (err) {
        return formatMcpToolError(err);
      }
    },
  );

  // 8. cancel_order
  server.registerTool(
    'cancel_order',
    {
      title: 'Cancel Order',
      description:
        'Cancel an order owned by the authenticated user if it has not yet entered PREPARING status.',
      inputSchema: z
        .object({
          order_id: z.string().trim().min(1).max(64),
        })
        .strict(),
    },
    async (args) => {
      try {
        const order = await ordersService.cancelOrder(userId, args.order_id);
        return formatMcpToolSuccess({ order });
      } catch (err) {
        return formatMcpToolError(err);
      }
    },
  );

  return server;
}
