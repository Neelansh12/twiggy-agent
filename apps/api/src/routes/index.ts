import { Router, type RequestHandler } from 'express';
import type { AuthController } from '../modules/auth/auth.controller.js';
import type { CartController } from '../modules/cart/cart.controller.js';
import type { CheckoutController } from '../modules/checkout/checkout.controller.js';
import type { MenusController } from '../modules/menus/menus.controller.js';
import type { OrdersController } from '../modules/orders/orders.controller.js';
import type { ProfileController } from '../modules/profile/profile.controller.js';
import type { RestaurantsController } from '../modules/restaurants/restaurants.controller.js';
import type { SimulatorController } from '../modules/simulator/simulator.controller.js';
import type { AgentController } from '../modules/agent/agent.controller.js';

export interface ApiRoutesDeps {
  authController: AuthController;
  profileController: ProfileController;
  restaurantsController: RestaurantsController;
  menusController: MenusController;
  cartController: CartController;
  checkoutController: CheckoutController;
  ordersController: OrdersController;
  simulatorController?: SimulatorController;
  agentController: AgentController;
  requireAuth: RequestHandler;
  authRateLimiter: RequestHandler;
}

export function createApiRouter(deps: ApiRoutesDeps): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  // Ordinary authentication routes (rate-limited)
  router.post('/auth/signup', deps.authRateLimiter, deps.authController.signup);
  router.post('/auth/login', deps.authRateLimiter, deps.authController.login);

  // Protected auth & profile routes
  router.get('/auth/me', deps.requireAuth, deps.authController.me);
  router.patch('/profile', deps.requireAuth, deps.profileController.update);

  // Each evaluation token creates a database user, so keep this public contract rate-limited.
  router.post('/eval/token', deps.authRateLimiter, deps.authController.evalToken);

  // Protected Phase 4 Genie routes
  router.post('/genie/chat', deps.requireAuth, deps.agentController.chat);
  router.get('/genie/conversations', deps.requireAuth, deps.agentController.list);
  router.get(
    '/genie/conversations/:conversationId',
    deps.requireAuth,
    deps.agentController.history,
  );

  // Protected Phase 2 Commerce routes
  router.get('/restaurants', deps.requireAuth, deps.restaurantsController.search);
  router.get('/restaurants/:restaurantId/menu', deps.requireAuth, deps.menusController.getMenu);

  router.get('/cart', deps.requireAuth, deps.cartController.getCart);
  router.post('/cart/items', deps.requireAuth, deps.cartController.addItem);
  router.patch('/cart/items/:itemId', deps.requireAuth, deps.cartController.updateItem);
  router.delete('/cart/items/:itemId', deps.requireAuth, deps.cartController.removeItem);

  router.post('/orders/preview', deps.requireAuth, deps.checkoutController.preview);
  router.post('/orders', deps.requireAuth, deps.checkoutController.placeOrder);
  router.get('/orders', deps.requireAuth, deps.ordersController.list);
  router.get('/orders/:orderId', deps.requireAuth, deps.ordersController.getById);
  router.post('/orders/:orderId/cancel', deps.requireAuth, deps.ordersController.cancel);

  // Development/test-only controllable simulator step endpoint
  if (deps.simulatorController) {
    router.post(
      '/orders/:orderId/simulate-step',
      deps.requireAuth,
      deps.simulatorController.advanceOrder,
    );
  }

  return router;
}
