import { z } from 'zod';
import { ALLOWED_CITIES, ALLOWED_DIETS } from '../../config/env.js';
import { AllergenArraySchema } from '../auth/auth.schemas.js';

export const UpdateProfileSchema = z
  .object({
    address: z.string().trim().min(1).max(500).nullable().optional(),
    city: z.enum(ALLOWED_CITIES).optional(),
    diet: z.enum(ALLOWED_DIETS).optional(),
    allergens: AllergenArraySchema.optional(),
    defaultBudget: z.number().int().positive().max(100000).optional(),
    latitude: z.number().finite().min(-90).max(90).nullable().optional(),
    longitude: z.number().finite().min(-180).max(180).nullable().optional(),
  })
  .strict();

export type UpdateProfileInput = z.infer<typeof UpdateProfileSchema>;
