import { z } from 'zod';

export const RestaurantIdParamsSchema = z.object({
  restaurantId: z.string().trim().min(1).max(32),
});
