import type { PrismaClient } from '@prisma/client';
import cors from 'cors';
import express, { type Express } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { AppEnv } from './config/env.js';
import { createAuthMiddleware } from './middleware/auth.middleware.js';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { AuthService } from './modules/auth/auth.service.js';
import { CartController } from './modules/cart/cart.controller.js';
import { CartService } from './modules/cart/cart.service.js';
import { CheckoutController } from './modules/checkout/checkout.controller.js';
import { CheckoutService } from './modules/checkout/checkout.service.js';
import { MenusController } from './modules/menus/menus.controller.js';
import { MenusService } from './modules/menus/menus.service.js';
import { OrdersController } from './modules/orders/orders.controller.js';
import { OrdersService } from './modules/orders/orders.service.js';
import { LocationService } from './modules/policies/location.service.js';
import { createMcpRouter } from './modules/mcp/mcp.handler.js';
import { ProfileController } from './modules/profile/profile.controller.js';
import { ProfileService } from './modules/profile/profile.service.js';
import { RestaurantsController } from './modules/restaurants/restaurants.controller.js';
import { RestaurantsService } from './modules/restaurants/restaurants.service.js';
import { SimulatorController } from './modules/simulator/simulator.controller.js';
import { OrderSimulatorService } from './modules/simulator/simulator.service.js';
import { createApiRouter } from './routes/index.js';
import { createLogger } from './utils/logger.js';
import { AgentController } from './modules/agent/agent.controller.js';
import { AgentService } from './modules/agent/agent.service.js';

export interface CreateAppOptions {
  prisma: PrismaClient;
  env: AppEnv;
}

export interface AppServices {
  locationService: LocationService;
  restaurantsService: RestaurantsService;
  menusService: MenusService;
  cartService: CartService;
  checkoutService: CheckoutService;
  ordersService: OrdersService;
  simulatorService: OrderSimulatorService;
}

export function createAppWithServices({
  prisma,
  env,
}: CreateAppOptions): { app: Express; services: AppServices } {
  const app = express();
  const logger = createLogger(env.LOG_LEVEL);

  const allowedOrigins = env.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0 && origin !== '*');

  app.use(helmet());
  app.use(
    cors({
      origin: allowedOrigins.length > 0 ? allowedOrigins : false,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  if (env.NODE_ENV !== 'test') {
    app.use(pinoHttp({ logger }));
  }

  const authRateLimiter = rateLimit({
    windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
    limit: env.AUTH_RATE_LIMIT_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many authentication attempts, please try again later',
      },
    },
  });

  const requireAuth = createAuthMiddleware(env.JWT_SECRET);

  const etaConfig = {
    travelSpeedKmph: env.TRAVEL_SPEED_KMPH,
    routeDistanceMultiplier: env.ROUTE_DISTANCE_MULTIPLIER,
  };

  const authService = new AuthService(prisma, {
    jwtSecret: env.JWT_SECRET,
    jwtExpiresIn: env.JWT_EXPIRES_IN,
    bcryptRounds: env.BCRYPT_ROUNDS,
  });
  const profileService = new ProfileService(prisma);
  const locationService = new LocationService(prisma);
  const restaurantsService = new RestaurantsService(prisma, locationService, etaConfig);
  const menusService = new MenusService(prisma, locationService, etaConfig);
  const cartService = new CartService(prisma);
  const checkoutService = new CheckoutService(prisma, locationService, {
    confirmationTtlSeconds: env.ORDER_CONFIRMATION_TTL_SECONDS,
    highValueThresholdInr: env.HIGH_VALUE_THRESHOLD_INR,
    simulatorStepSeconds: env.SIMULATOR_STEP_SECONDS,
    eta: etaConfig,
  });
  const ordersService = new OrdersService(prisma);
  const simulatorService = new OrderSimulatorService(prisma, env.SIMULATOR_STEP_SECONDS);

  const authController = new AuthController(authService);
  const profileController = new ProfileController(profileService);
  const restaurantsController = new RestaurantsController(restaurantsService);
  const menusController = new MenusController(menusService);
  const cartController = new CartController(cartService);
  const checkoutController = new CheckoutController(checkoutService);
  const ordersController = new OrdersController(ordersService);
  const simulatorController =
    env.NODE_ENV !== 'production' ? new SimulatorController(simulatorService) : undefined;
  const agentService = new AgentService({ prisma, env });
  const agentController = new AgentController(agentService);

  app.use(
    '/api',
    createApiRouter({
      authController,
      profileController,
      restaurantsController,
      menusController,
      cartController,
      checkoutController,
      ordersController,
      simulatorController,
      agentController,
      requireAuth,
      authRateLimiter,
    }),
  );

  // Phase 3: Remote MCP Server (Streamable HTTP, per-request JWT auth)
  app.use(
    '/mcp',
    createMcpRouter({
      env,
      requireAuth,
      services: {
        restaurantsService,
        menusService,
        cartService,
        checkoutService,
        ordersService,
      },
    }),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return {
    app,
    services: {
      locationService,
      restaurantsService,
      menusService,
      cartService,
      checkoutService,
      ordersService,
      simulatorService,
    },
  };
}

export function createApp(options: CreateAppOptions): Express {
  return createAppWithServices(options).app;
}
