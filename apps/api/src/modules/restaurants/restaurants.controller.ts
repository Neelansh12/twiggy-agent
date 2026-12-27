import type { Request, Response } from 'express';
import { AppError } from '../../utils/errors.js';
import { RestaurantSearchQuerySchema } from './restaurants.schemas.js';
import type { RestaurantsService } from './restaurants.service.js';

export class RestaurantsController {
  constructor(private readonly restaurantsService: RestaurantsService) {}

  search = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }
    const query = RestaurantSearchQuerySchema.parse(req.query);
    const result = await this.restaurantsService.searchRestaurants(req.user.id, query);
    res.status(200).json(result);
  };
}
