import type { Request, Response } from 'express';
import { AppError } from '../../utils/errors.js';
import { RestaurantIdParamsSchema } from './menus.schemas.js';
import type { MenusService } from './menus.service.js';

export class MenusController {
  constructor(private readonly menusService: MenusService) {}

  getMenu = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }
    const { restaurantId } = RestaurantIdParamsSchema.parse(req.params);
    const result = await this.menusService.getMenu(req.user.id, restaurantId);
    res.status(200).json(result);
  };
}
