import { Prisma, type PrismaClient } from '@prisma/client';
import { AppError } from '../../utils/errors.js';
import { withPrismaRetry } from '../../utils/prisma-retry.js';
import { assertWithinBudget } from '../policies/budget.policy.js';
import {
  computeCartFingerprint,
  digestConfirmationId,
  generateConfirmationId,
} from '../policies/confirmation.policy.js';
import { evaluateDishCompatibility } from '../policies/dietary.policy.js';
import { calculateEtaMinutes, type EtaConfig } from '../policies/eta.policy.js';
import { evaluateRestaurantAvailability } from '../policies/hours.policy.js';
import type { LocationService } from '../policies/location.service.js';
import type { PlaceOrderInput } from './checkout.schemas.js';

export interface CheckoutConfig {
  confirmationTtlSeconds: number;
  highValueThresholdInr: number;
  simulatorStepSeconds: number;
  eta: EtaConfig;
}

export interface OrderPreviewResult {
  confirmationId: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
  };
  items: Array<{
    dishId: string;
    dishName: string;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
  }>;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  total: number;
  effectiveBudgetLimit: number;
  deliveryEtaMinutes: number;
  deliveryAddress: string | null;
  expiresAt: string;
  highValueAcknowledgementRequired: boolean;
}

export class CheckoutService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly locationService: LocationService,
    private readonly config: CheckoutConfig,
  ) {}

  async previewOrder(userId: string, now: Date = new Date()): Promise<OrderPreviewResult> {
    const [profile, cart] = await Promise.all([
      this.prisma.userProfile.findUnique({ where: { userId } }),
      this.prisma.cart.findFirst({
        where: { userId, status: 'ACTIVE' },
        include: {
          restaurant: true,
          items: {
            include: { dish: true },
            orderBy: { createdAt: 'asc' },
          },
        },
      }),
    ]);

    if (!profile) {
      throw new AppError(404, 'PROFILE_NOT_FOUND', 'User profile not found');
    }
    if (!cart || !cart.restaurant || cart.items.length === 0) {
      throw new AppError(409, 'CART_EMPTY', 'Cart is empty');
    }

    const restaurant = cart.restaurant;
    const availability = evaluateRestaurantAvailability(restaurant, now);
    if (!availability.available) {
      throw new AppError(
        409,
        'RESTAURANT_UNAVAILABLE',
        availability.reason ?? 'Restaurant is not accepting orders',
      );
    }

    let subtotal = 0;
    let maxPrepMinutes = 0;

    const previewItems = cart.items.map((item) => {
      if (item.dish.restaurantId !== restaurant.id) {
        throw new AppError(409, 'CART_RESTAURANT_CONFLICT', 'Cart contains items from multiple restaurants');
      }

      const compat = evaluateDishCompatibility(
        { diet: profile.diet, allergens: profile.allergens },
        item.dish,
      );
      if (!compat.eligible) {
        throw new AppError(
          422,
          'DISH_INCOMPATIBLE',
          `Dish ${item.dish.name} is incompatible: ${compat.reasons.join('; ')}`,
        );
      }

      const lineTotal = item.dish.price * item.quantity;
      subtotal += lineTotal;
      if (item.dish.prepMinutes > maxPrepMinutes) {
        maxPrepMinutes = item.dish.prepMinutes;
      }

      return {
        dishId: item.dish.id,
        dishName: item.dish.name,
        unitPrice: item.dish.price,
        quantity: item.quantity,
        lineTotal,
      };
    });

    const effectiveBudgetLimit = Math.min(cart.effectiveBudgetLimit, profile.defaultBudget);
    assertWithinBudget(subtotal, effectiveBudgetLimit);

    const deliveryLatitude = profile.city === restaurant.city ? profile.latitude : null;
    const deliveryLongitude = profile.city === restaurant.city ? profile.longitude : null;
    const { coordinates: destination } = await this.locationService.resolveUserCoordinates({
      city: restaurant.city,
      latitude: deliveryLatitude,
      longitude: deliveryLongitude,
    });

    const eta = calculateEtaMinutes(
      maxPrepMinutes,
      { latitude: restaurant.latitude, longitude: restaurant.longitude },
      destination,
      this.config.eta,
    );

    const confirmationId = generateConfirmationId();
    const confirmationDigest = digestConfirmationId(confirmationId);
    const cartFingerprint = computeCartFingerprint({
      userId,
      cartId: cart.id,
      restaurantId: restaurant.id,
      effectiveBudgetLimit,
      diet: profile.diet,
      allergens: profile.allergens,
      deliveryAddress: profile.address,
      deliveryLatitude,
      deliveryLongitude,
      items: previewItems.map((i) => ({
        dishId: i.dishId,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
      })),
    });

    const expiresAt = new Date(now.getTime() + this.config.confirmationTtlSeconds * 1000);

    await this.prisma.orderConfirmation.create({
      data: {
        userId,
        cartId: cart.id,
        confirmationDigest,
        cartFingerprint,
        total: subtotal,
        expiresAt,
      },
    });

    return {
      confirmationId,
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        cuisine: restaurant.cuisine,
      },
      items: previewItems,
      subtotal,
      deliveryFee: 0,
      taxes: 0,
      total: subtotal,
      effectiveBudgetLimit,
      deliveryEtaMinutes: eta.etaMinutes,
      deliveryAddress: profile.address,
      expiresAt: expiresAt.toISOString(),
      highValueAcknowledgementRequired: subtotal > this.config.highValueThresholdInr,
    };
  }

  async placeOrder(userId: string, input: PlaceOrderInput, now: Date = new Date()) {
    const confirmationDigest = digestConfirmationId(input.confirmationId);

    return withPrismaRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const [profile, confirmation] = await Promise.all([
            tx.userProfile.findUnique({ where: { userId } }),
            tx.orderConfirmation.findUnique({
              where: { confirmationDigest },
              include: {
                cart: {
                  include: {
                    restaurant: true,
                    items: {
                      include: { dish: true },
                      orderBy: { createdAt: 'asc' },
                    },
                  },
                },
              },
            }),
          ]);

          if (!profile) {
            throw new AppError(404, 'PROFILE_NOT_FOUND', 'User profile not found');
          }
          if (!confirmation) {
            throw new AppError(400, 'INVALID_CONFIRMATION', 'Invalid order confirmation ID');
          }
          if (confirmation.userId !== userId) {
            throw new AppError(403, 'FORBIDDEN', 'Order confirmation does not belong to this user');
          }
          if (confirmation.consumedAt !== null) {
            throw new AppError(
              409,
              'CONFIRMATION_ALREADY_USED',
              'Order confirmation has already been used',
            );
          }
          if (confirmation.expiresAt.getTime() <= now.getTime()) {
            throw new AppError(409, 'CONFIRMATION_EXPIRED', 'Order confirmation has expired');
          }

          const cart = confirmation.cart;
          if (cart.status !== 'ACTIVE' || !cart.restaurant || cart.items.length === 0) {
            throw new AppError(409, 'CART_INVALID', 'Associated cart is no longer active or is empty');
          }

          const restaurant = cart.restaurant;
          const availability = evaluateRestaurantAvailability(restaurant, now);
          if (!availability.available) {
            throw new AppError(
              409,
              'RESTAURANT_UNAVAILABLE',
              availability.reason ?? 'Restaurant is not accepting orders',
            );
          }

          let subtotal = 0;
          let maxPrepMinutes = 0;

          const orderItemsData = cart.items.map((item) => {
            if (item.dish.restaurantId !== restaurant.id) {
              throw new AppError(
                409,
                'CART_RESTAURANT_CONFLICT',
                'Cart contains items from multiple restaurants',
              );
            }

            const compat = evaluateDishCompatibility(
              { diet: profile.diet, allergens: profile.allergens },
              item.dish,
            );
            if (!compat.eligible) {
              throw new AppError(
                422,
                'DISH_INCOMPATIBLE',
                `Dish ${item.dish.name} is incompatible: ${compat.reasons.join('; ')}`,
              );
            }

            const lineTotal = item.dish.price * item.quantity;
            subtotal += lineTotal;
            if (item.dish.prepMinutes > maxPrepMinutes) {
              maxPrepMinutes = item.dish.prepMinutes;
            }

            return {
              dishId: item.dish.id,
              dishNameSnapshot: item.dish.name,
              unitPriceSnapshot: item.dish.price,
              quantity: item.quantity,
              lineTotal,
            };
          });

          const effectiveBudgetLimit = Math.min(cart.effectiveBudgetLimit, profile.defaultBudget);
          assertWithinBudget(subtotal, effectiveBudgetLimit);

          const deliveryLatitude = profile.city === restaurant.city ? profile.latitude : null;
          const deliveryLongitude = profile.city === restaurant.city ? profile.longitude : null;
          const currentFingerprint = computeCartFingerprint({
            userId,
            cartId: cart.id,
            restaurantId: restaurant.id,
            effectiveBudgetLimit,
            diet: profile.diet,
            allergens: profile.allergens,
            deliveryAddress: profile.address,
            deliveryLatitude,
            deliveryLongitude,
            items: orderItemsData.map((i) => ({
              dishId: i.dishId,
              quantity: i.quantity,
              unitPrice: i.unitPriceSnapshot,
            })),
          });

          if (currentFingerprint !== confirmation.cartFingerprint || subtotal !== confirmation.total) {
            throw new AppError(
              409,
              'CART_MODIFIED',
              'Cart contents or prices changed after confirmation preview. Please preview again.',
            );
          }

          if (subtotal > this.config.highValueThresholdInr && !input.highValueAcknowledged) {
            throw new AppError(
              422,
              'HIGH_VALUE_ACK_REQUIRED',
              `Orders above ₹${this.config.highValueThresholdInr} require explicit highValueAcknowledged=true`,
              { subtotal, threshold: this.config.highValueThresholdInr },
            );
          }

          // Atomically mark confirmation consumed conditioned on owner, unused state, and expiry
          const consumed = await tx.orderConfirmation.updateMany({
            where: {
              id: confirmation.id,
              userId,
              consumedAt: null,
              expiresAt: { gt: now },
            },
            data: { consumedAt: now },
          });

          if (consumed.count !== 1) {
            throw new AppError(
              409,
              'CONFIRMATION_ALREADY_USED',
              'Order confirmation has already been used or expired',
            );
          }

          const { coordinates: destination } = await this.locationService.resolveUserCoordinates({
            city: restaurant.city,
            latitude: profile.city === restaurant.city ? profile.latitude : null,
            longitude: profile.city === restaurant.city ? profile.longitude : null,
          });

          const eta = calculateEtaMinutes(
            maxPrepMinutes,
            { latitude: restaurant.latitude, longitude: restaurant.longitude },
            destination,
            this.config.eta,
          );

          const nextTransitionAt = new Date(now.getTime() + this.config.simulatorStepSeconds * 1000);

          const order = await tx.order.create({
            data: {
              userId,
              restaurantId: restaurant.id,
              status: 'PLACED',
              subtotal,
              deliveryAddressSnapshot: profile.address,
              etaMinutes: eta.etaMinutes,
              nextTransitionAt,
              items: {
                create: orderItemsData,
              },
            },
            include: {
              restaurant: { select: { id: true, name: true, city: true, cuisine: true } },
              items: true,
            },
          });

          await tx.cart.update({
            where: { id: cart.id },
            data: { status: 'CHECKED_OUT' },
          });

          // Invalidate any other unconsumed confirmations for this cart
          await tx.orderConfirmation.deleteMany({
            where: { cartId: cart.id, consumedAt: null },
          });

          return order;
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: 5000,
          timeout: 15000,
        },
      ),
    );
  }
}
