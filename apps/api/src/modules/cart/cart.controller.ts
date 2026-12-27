import type { Request, Response } from 'express';
import { AppError } from '../../utils/errors.js';
import { AddCartItemSchema, CartItemIdParamsSchema, UpdateCartItemSchema } from './cart.schemas.js';
import type { CartService } from './cart.service.js';

export class CartController {
  constructor(private readonly cartService: CartService) {}

  getCart = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    const cart = await this.cartService.getCart(req.user.id);
    res.status(200).json({ cart });
  };

  addItem = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    const input = AddCartItemSchema.parse(req.body);
    const cart = await this.cartService.addItem(req.user.id, input);
    res.status(201).json({ cart });
  };

  updateItem = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    const { itemId } = CartItemIdParamsSchema.parse(req.params);
    const input = UpdateCartItemSchema.parse(req.body);
    const cart = await this.cartService.updateItem(req.user.id, itemId, input);
    res.status(200).json({ cart });
  };

  removeItem = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    const { itemId } = CartItemIdParamsSchema.parse(req.params);
    const cart = await this.cartService.removeItem(req.user.id, itemId);
    res.status(200).json({ cart });
  };
}
