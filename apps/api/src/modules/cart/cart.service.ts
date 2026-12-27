import { Prisma, type PrismaClient } from '@prisma/client';
import { AppError } from '../../utils/errors.js';
import { withPrismaRetry } from '../../utils/prisma-retry.js';
import { assertWithinBudget, resolveEffectiveBudget } from '../policies/budget.policy.js';
import { evaluateDishCompatibility } from '../policies/dietary.policy.js';
import { evaluateRestaurantAvailability } from '../policies/hours.policy.js';
import type { AddCartItemInput, UpdateCartItemInput } from './cart.schemas.js';

export interface CartViewItem {
  id: string;
  dishId: string;
  dishName: string;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}

export interface CartView {
  id: string | null;
  restaurantId: string | null;
  restaurantName: string | null;
  effectiveBudgetLimit: number;
  subtotal: number;
  itemCount: number;
  items: CartViewItem[];
}

export class CartService {
  constructor(private readonly prisma: PrismaClient) {}

  async getCart(userId: string): Promise<CartView> {
    const profile = await this.prisma.userProfile.findUnique({ where: { userId } });
    if (!profile) {
      throw new AppError(404, 'PROFILE_NOT_FOUND', 'User profile not found');
    }

    const cart = await this.prisma.cart.findFirst({
      where: { userId, status: 'ACTIVE' },
      include: {
        restaurant: { select: { id: true, name: true } },
        items: {
          include: {
            dish: {
              select: {
                id: true,
                name: true,
                vegType: true,
                jainFriendly: true,
                allergens: true,
                price: true,
              },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!cart) {
      return {
        id: null,
        restaurantId: null,
        restaurantName: null,
        effectiveBudgetLimit: profile.defaultBudget,
        subtotal: 0,
        itemCount: 0,
        items: [],
      };
    }

    return this.formatCart(cart, profile.defaultBudget);
  }

  async addItem(
    userId: string,
    input: AddCartItemInput,
    now: Date = new Date(),
  ): Promise<CartView> {
    await withPrismaRetry(
      () =>
        this.prisma.$transaction(
          async (tx) => {
            const [profile, dish] = await Promise.all([
              tx.userProfile.findUnique({ where: { userId } }),
              tx.dish.findUnique({
                where: { id: input.dishId },
                include: { restaurant: true },
              }),
            ]);

            if (!profile) {
              throw new AppError(404, 'PROFILE_NOT_FOUND', 'User profile not found');
            }
            if (!dish) {
              throw new AppError(404, 'DISH_NOT_FOUND', `Dish ${input.dishId} not found`);
            }

            const availability = evaluateRestaurantAvailability(dish.restaurant, now);
            if (!availability.available) {
              throw new AppError(
                409,
                'RESTAURANT_UNAVAILABLE',
                availability.reason ?? 'Restaurant is not accepting orders',
              );
            }

            const compat = evaluateDishCompatibility(
              { diet: profile.diet, allergens: profile.allergens },
              dish,
            );
            if (!compat.eligible) {
              throw new AppError(
                422,
                'DISH_INCOMPATIBLE',
                compat.reasons.join('; '),
                { reasons: compat.reasons, allergenConflicts: compat.allergenConflicts },
              );
            }

            let activeCart = await tx.cart.findFirst({
              where: { userId, status: 'ACTIVE' },
              include: {
                items: {
                  include: { dish: { select: { id: true, price: true } } },
                },
              },
            });

            const switchingRestaurant =
              activeCart !== null &&
              activeCart.restaurantId !== null &&
              activeCart.restaurantId !== dish.restaurantId;

            if (switchingRestaurant && !input.replaceCart) {
              throw new AppError(
                409,
                'CART_RESTAURANT_CONFLICT',
                'Active cart contains dishes from another restaurant. Pass replaceCart=true to replace it.',
                {
                  currentRestaurantId: activeCart?.restaurantId,
                  requestedRestaurantId: dish.restaurantId,
                },
              );
            }

            if (switchingRestaurant && input.replaceCart && activeCart) {
              await tx.orderConfirmation.deleteMany({
                where: { cartId: activeCart.id, consumedAt: null },
              });
              await tx.cartItem.deleteMany({ where: { cartId: activeCart.id } });
              const newLimit = resolveEffectiveBudget(profile.defaultBudget, null, input.maxTotal);
              activeCart = await tx.cart.update({
                where: { id: activeCart.id },
                data: {
                  restaurantId: dish.restaurantId,
                  effectiveBudgetLimit: newLimit,
                },
                include: {
                  items: {
                    include: { dish: { select: { id: true, price: true } } },
                  },
                },
              });
            }

            // Initialize budget fresh when cart has no items; otherwise preserve active cap
            const currentCap =
              activeCart && activeCart.items.length > 0 ? activeCart.effectiveBudgetLimit : null;
            const effectiveBudgetLimit = resolveEffectiveBudget(
              profile.defaultBudget,
              currentCap,
              input.maxTotal,
            );

            if (!activeCart) {
              const lineTotal = dish.price * input.quantity;
              assertWithinBudget(lineTotal, effectiveBudgetLimit);

              await tx.cart.create({
                data: {
                  userId,
                  restaurantId: dish.restaurantId,
                  status: 'ACTIVE',
                  effectiveBudgetLimit,
                  items: {
                    create: {
                      dishId: dish.id,
                      quantity: input.quantity,
                    },
                  },
                },
              });
              return;
            }

            const existingItem = activeCart.items.find((i) => i.dishId === dish.id);
            const nextQuantity = (existingItem?.quantity ?? 0) + input.quantity;
            if (nextQuantity > 20) {
              throw new AppError(
                400,
                'INVALID_QUANTITY',
                'Total quantity for a single dish cannot exceed 20',
              );
            }

            const projectedSubtotal =
              activeCart.items.reduce((sum, item) => {
                if (item.dishId === dish.id) return sum;
                return sum + item.dish.price * item.quantity;
              }, 0) +
              dish.price * nextQuantity;

            assertWithinBudget(projectedSubtotal, effectiveBudgetLimit);

            await tx.cart.update({
              where: { id: activeCart.id },
              data: {
                restaurantId: dish.restaurantId,
                effectiveBudgetLimit,
              },
            });

            if (existingItem) {
              await tx.cartItem.update({
                where: { id: existingItem.id },
                data: { quantity: nextQuantity },
              });
            } else {
              await tx.cartItem.create({
                data: {
                  cartId: activeCart.id,
                  dishId: dish.id,
                  quantity: nextQuantity,
                },
              });
            }

            // Invalidate all outstanding confirmations for this cart
            await tx.orderConfirmation.deleteMany({
              where: { cartId: activeCart.id, consumedAt: null },
            });
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        ),
      { maxAttempts: 5, retryableCodes: ['P2034', 'P2002'] },
    );

    return this.getCart(userId);
  }

  async updateItem(
    userId: string,
    itemId: string,
    input: UpdateCartItemInput,
    now: Date = new Date(),
  ): Promise<CartView> {
    await withPrismaRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const [profile, item] = await Promise.all([
            tx.userProfile.findUnique({ where: { userId } }),
            tx.cartItem.findUnique({
              where: { id: itemId },
              include: {
                dish: { include: { restaurant: true } },
                cart: {
                  include: {
                    items: {
                      include: { dish: { select: { id: true, price: true } } },
                    },
                  },
                },
              },
            }),
          ]);

          if (!profile) {
            throw new AppError(404, 'PROFILE_NOT_FOUND', 'User profile not found');
          }
          if (!item || item.cart.status !== 'ACTIVE') {
            throw new AppError(404, 'CART_ITEM_NOT_FOUND', 'Cart item not found');
          }
          if (item.cart.userId !== userId) {
            throw new AppError(403, 'FORBIDDEN', 'You do not have access to this cart item');
          }

          const availability = evaluateRestaurantAvailability(item.dish.restaurant, now);
          if (!availability.available) {
            throw new AppError(
              409,
              'RESTAURANT_UNAVAILABLE',
              availability.reason ?? 'Restaurant is not accepting orders',
            );
          }

          const compat = evaluateDishCompatibility(
            { diet: profile.diet, allergens: profile.allergens },
            item.dish,
          );
          if (!compat.eligible) {
            throw new AppError(422, 'DISH_INCOMPATIBLE', compat.reasons.join('; '));
          }

          const effectiveBudgetLimit = resolveEffectiveBudget(
            profile.defaultBudget,
            item.cart.effectiveBudgetLimit,
            input.maxTotal,
          );

          const projectedSubtotal = item.cart.items.reduce((sum, ci) => {
            const qty = ci.id === item.id ? input.quantity : ci.quantity;
            return sum + ci.dish.price * qty;
          }, 0);

          assertWithinBudget(projectedSubtotal, effectiveBudgetLimit);

          await tx.cartItem.update({
            where: { id: item.id },
            data: { quantity: input.quantity },
          });

          await tx.cart.update({
            where: { id: item.cart.id },
            data: { effectiveBudgetLimit },
          });

          await tx.orderConfirmation.deleteMany({
            where: { cartId: item.cart.id, consumedAt: null },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );

    return this.getCart(userId);
  }

  async removeItem(userId: string, itemId: string): Promise<CartView> {
    await withPrismaRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const [profile, item] = await Promise.all([
            tx.userProfile.findUnique({ where: { userId } }),
            tx.cartItem.findUnique({
              where: { id: itemId },
              include: {
                cart: {
                  include: { items: { select: { id: true } } },
                },
              },
            }),
          ]);

          if (!profile) {
            throw new AppError(404, 'PROFILE_NOT_FOUND', 'User profile not found');
          }
          if (!item || item.cart.status !== 'ACTIVE') {
            throw new AppError(404, 'CART_ITEM_NOT_FOUND', 'Cart item not found');
          }
          if (item.cart.userId !== userId) {
            throw new AppError(403, 'FORBIDDEN', 'You do not have access to this cart item');
          }

          await tx.cartItem.delete({ where: { id: item.id } });

          // Invalidate outstanding confirmations on mutation
          await tx.orderConfirmation.deleteMany({
            where: { cartId: item.cart.id, consumedAt: null },
          });

          // Reset restaurantId and effectiveBudgetLimit when cart becomes empty
          if (item.cart.items.length === 1) {
            await tx.cart.update({
              where: { id: item.cart.id },
              data: {
                restaurantId: null,
                effectiveBudgetLimit: profile.defaultBudget,
              },
            });
          }
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );

    return this.getCart(userId);
  }

  /**
   * Transaction-safe helper to clear the authenticated user's active cart,
   * invalidate any outstanding confirmations, and reset effective budget limit.
   */
  async clearCart(userId: string): Promise<CartView> {
    await withPrismaRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const profile = await tx.userProfile.findUnique({ where: { userId } });
          if (!profile) {
            throw new AppError(404, 'PROFILE_NOT_FOUND', 'User profile not found');
          }

          const activeCart = await tx.cart.findFirst({
            where: { userId, status: 'ACTIVE' },
            select: { id: true },
          });

          if (!activeCart) {
            return;
          }

          await tx.orderConfirmation.deleteMany({
            where: { cartId: activeCart.id, consumedAt: null },
          });
          await tx.cartItem.deleteMany({ where: { cartId: activeCart.id } });
          await tx.cart.update({
            where: { id: activeCart.id },
            data: {
              restaurantId: null,
              effectiveBudgetLimit: profile.defaultBudget,
            },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );

    return this.getCart(userId);
  }

  private formatCart(
    cart: {
      id: string;
      effectiveBudgetLimit: number;
      restaurant: { id: string; name: string } | null;
      items: Array<{
        id: string;
        quantity: number;
        dish: {
          id: string;
          name: string;
          vegType: string;
          jainFriendly: boolean;
          allergens: string[];
          price: number;
        };
      }>;
    },
    profileDefaultBudget: number,
  ): CartView {
    const items: CartViewItem[] = cart.items.map((item) => ({
      id: item.id,
      dishId: item.dish.id,
      dishName: item.dish.name,
      vegType: item.dish.vegType,
      jainFriendly: item.dish.jainFriendly,
      allergens: item.dish.allergens,
      unitPrice: item.dish.price,
      quantity: item.quantity,
      lineTotal: item.dish.price * item.quantity,
    }));

    const subtotal = items.reduce((sum, i) => sum + i.lineTotal, 0);
    const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);

    return {
      id: cart.id,
      restaurantId: cart.restaurant?.id ?? null,
      restaurantName: cart.restaurant?.name ?? null,
      effectiveBudgetLimit: Math.min(cart.effectiveBudgetLimit, profileDefaultBudget),
      subtotal,
      itemCount,
      items,
    };
  }
}
