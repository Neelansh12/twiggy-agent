import type { OrderStatus, PrismaClient } from '@prisma/client';
import { AppError } from '../../utils/errors.js';

const CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set(['PLACED', 'ACCEPTED']);

export class OrdersService {
  constructor(private readonly prisma: PrismaClient) {}

  async listOrders(userId: string) {
    return this.prisma.order.findMany({
      where: { userId },
      include: {
        restaurant: { select: { id: true, name: true, city: true, cuisine: true } },
        items: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getOrderById(userId: string, orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        restaurant: { select: { id: true, name: true, city: true, cuisine: true } },
        items: true,
      },
    });

    if (!order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', `Order ${orderId} not found`);
    }
    if (order.userId !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this order');
    }

    return order;
  }

  async cancelOrder(userId: string, orderId: string, now: Date = new Date()) {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new AppError(404, 'ORDER_NOT_FOUND', `Order ${orderId} not found`);
      }
      if (order.userId !== userId) {
        throw new AppError(403, 'FORBIDDEN', 'You do not have access to this order');
      }

      if (order.status === 'CANCELLED') {
        throw new AppError(409, 'ORDER_ALREADY_CANCELLED', 'Order is already cancelled');
      }
      if (!CANCELLABLE_STATUSES.has(order.status)) {
        throw new AppError(
          409,
          'ORDER_NOT_CANCELLABLE',
          `Order cannot be cancelled once status is ${order.status}`,
          { status: order.status },
        );
      }

      // Atomic conditional update to avoid race with simulator advancing to PREPARING
      const updated = await tx.order.updateMany({
        where: {
          id: orderId,
          userId,
          status: { in: ['PLACED', 'ACCEPTED'] },
        },
        data: {
          status: 'CANCELLED',
          cancelledAt: now,
          nextTransitionAt: null,
        },
      });

      if (updated.count !== 1) {
        throw new AppError(
          409,
          'ORDER_NOT_CANCELLABLE',
          'Order status changed and can no longer be cancelled',
        );
      }

      return tx.order.findUniqueOrThrow({
        where: { id: orderId },
        include: {
          restaurant: { select: { id: true, name: true, city: true, cuisine: true } },
          items: true,
        },
      });
    });
  }
}
