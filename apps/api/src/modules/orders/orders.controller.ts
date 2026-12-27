import type { Request, Response } from 'express';
import { AppError } from '../../utils/errors.js';
import { OrderIdParamsSchema } from './orders.schemas.js';
import type { OrdersService } from './orders.service.js';

export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  list = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    const orders = await this.ordersService.listOrders(req.user.id);
    res.status(200).json({ orders });
  };

  getById = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    const { orderId } = OrderIdParamsSchema.parse(req.params);
    const order = await this.ordersService.getOrderById(req.user.id, orderId);
    res.status(200).json({ order });
  };

  cancel = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    const { orderId } = OrderIdParamsSchema.parse(req.params);
    const order = await this.ordersService.cancelOrder(req.user.id, orderId);
    res.status(200).json({ order });
  };
}
