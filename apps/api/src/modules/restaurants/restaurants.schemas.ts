import { z } from 'zod';
import { ALLOWED_CITIES } from '../../config/env.js';

export const RestaurantSearchQuerySchema = z.object({
  city: z.enum(ALLOWED_CITIES).optional(),
  cuisine: z.string().trim().min(1).max(100).optional(),
  veg: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => (typeof v === 'boolean' ? v : v === 'true'))
    .optional(),
  jainOnly: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => (typeof v === 'boolean' ? v : v === 'true'))
    .optional(),
  maxPrice: z.coerce.number().int().positive().max(100000).optional(),
  minRating: z.coerce.number().finite().min(0).max(5).optional(),
  maxEta: z.coerce.number().int().positive().max(300).optional(),
  spiceLevel: z.coerce.number().int().min(0).max(5).optional(),
});

export type RestaurantSearchQuery = z.infer<typeof RestaurantSearchQuerySchema>;
