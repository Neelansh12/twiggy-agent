import type { OrderStatus, PrismaClient } from '@prisma/client';
import { AppError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';

export const ORDER_LIFECYCLE: ReadonlyArray<OrderStatus> = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

export const NEXT_ORDER_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  PLACED: 'ACCEPTED',
  ACCEPTED: 'PREPARING',
  PREPARING: 'OUT_FOR_DELIVERY',
  OUT_FOR_DELIVERY: 'DELIVERED',
};

function timestampFieldForStatus(status: OrderStatus) {
  switch (status) {
    case 'ACCEPTED':
      return 'acceptedAt' as const;
    case 'PREPARING':
      return 'preparingAt' as const;
    case 'OUT_FOR_DELIVERY':
      return 'outForDeliveryAt' as const;
    case 'DELIVERED':
      return 'deliveredAt' as const;
    default:
      return null;
  }
}

export class OrderSimulatorService {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly stepSeconds: number,
  ) {}

  /**
   * Advances all orders whose persisted nextTransitionAt <= now.
   * Uses atomic conditional updateMany per order to prevent duplicate transitions
   * even across multiple workers or restarts.
   */
  async advanceDueOrders(now: Date = new Date()): Promise<{ transitioned: number }> {
    const dueOrders = await this.prisma.order.findMany({
      where: {
        status: { in: ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY'] },
        nextTransitionAt: { lte: now },
      },
      select: {
        id: true,
        status: true,
        nextTransitionAt: true,
      },
      orderBy: { nextTransitionAt: 'asc' },
      take: 100,
    });

    let transitioned = 0;

    for (const order of dueOrders) {
      const nextStatus = NEXT_ORDER_STATUS[order.status];
      if (!nextStatus) continue;

      const tsField = timestampFieldForStatus(nextStatus);
      const nextTransitionAt =
        nextStatus === 'DELIVERED'
          ? null
          : new Date(now.getTime() + this.stepSeconds * 1000);

      const updateData: Record<string, unknown> = {
        status: nextStatus,
        nextTransitionAt,
      };
      if (tsField) {
        updateData[tsField] = now;
      }

      const result = await this.prisma.order.updateMany({
        where: {
          id: order.id,
          status: order.status,
          nextTransitionAt: order.nextTransitionAt,
        },
        data: updateData,
      });

      if (result.count === 1) {
        transitioned += 1;
      }
    }

    return { transitioned };
  }

  /**
   * Controllable development/test helper to advance a single order one lifecycle step immediately.
   */
  async advanceOrderNow(userId: string, orderId: string, now: Date = new Date()) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', `Order ${orderId} not found`);
    }
    if (order.userId !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this order');
    }

    const nextStatus = NEXT_ORDER_STATUS[order.status];
    if (!nextStatus) {
      throw new AppError(
        409,
        'ORDER_TERMINAL_STATUS',
        `Order in status ${order.status} cannot advance further`,
      );
    }

    const tsField = timestampFieldForStatus(nextStatus);
    const nextTransitionAt =
      nextStatus === 'DELIVERED'
        ? null
        : new Date(now.getTime() + this.stepSeconds * 1000);

    const updateData: Record<string, unknown> = {
      status: nextStatus,
      nextTransitionAt,
    };
    if (tsField) {
      updateData[tsField] = now;
    }

    const updated = await this.prisma.order.updateMany({
      where: {
        id: order.id,
        status: order.status,
      },
      data: updateData,
    });

    if (updated.count !== 1) {
      throw new AppError(409, 'ORDER_STATE_CONFLICT', 'Order status changed concurrently');
    }

    return this.prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: {
        restaurant: { select: { id: true, name: true, city: true, cuisine: true } },
        items: true,
      },
    });
  }

  start(pollIntervalMs: number): void {
    if (this.timer) return;

    const tick = async () => {
      if (this.running) return;
      this.running = true;
      try {
        await this.advanceDueOrders();
      } catch (err) {
        logger.error({ err }, 'Order simulator tick failed');
      } finally {
        this.running = false;
      }
    };

    // Recover overdue transitions immediately on startup
    void tick();
    this.timer = setInterval(() => {
      void tick();
    }, pollIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
