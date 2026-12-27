import type { Request, Response } from 'express';
import { AppError } from '../../utils/errors.js';
import { PlaceOrderSchema } from './checkout.schemas.js';
import type { CheckoutService } from './checkout.service.js';

export class CheckoutController {
  constructor(private readonly checkoutService: CheckoutService) {}

  preview = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    const preview = await this.checkoutService.previewOrder(req.user.id);
    res.status(200).json(preview);
  };

  placeOrder = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    const input = PlaceOrderSchema.parse(req.body);
    const order = await this.checkoutService.placeOrder(req.user.id, input);
    res.status(201).json({ order });
  };
}
