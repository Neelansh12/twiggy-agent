import type { Request, Response } from 'express';
import { AppError } from '../../utils/errors.js';
import { OrderIdParamsSchema } from '../orders/orders.schemas.js';
import type { OrderSimulatorService } from './simulator.service.js';

export class SimulatorController {
  constructor(private readonly simulatorService: OrderSimulatorService) {}

  advanceOrder = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    const { orderId } = OrderIdParamsSchema.parse(req.params);
    const order = await this.simulatorService.advanceOrderNow(req.user.id, orderId);
    res.status(200).json({ order });
  };
}
