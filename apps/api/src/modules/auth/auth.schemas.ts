import { z } from 'zod';
import { ALLOWED_CITIES, ALLOWED_DIETS } from '../../config/env.js';

export const AllergenArraySchema = z
  .array(z.string().trim().min(1).max(64))
  .max(20)
  .transform((items) => [...new Set(items.map((item) => item.toLowerCase()))]);

export const SignupSchema = z.object({
  email: z.string().trim().email().max(255).transform((v) => v.toLowerCase()),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  city: z.enum(ALLOWED_CITIES).default('Bengaluru'),
  diet: z.enum(ALLOWED_DIETS).default('veg'),
  allergens: AllergenArraySchema.default([]),
  defaultBudget: z.number().int().positive().max(100000).default(500),
  address: z.string().trim().min(1).max(500).nullable().optional(),
  latitude: z.number().finite().min(-90).max(90).nullable().optional(),
  longitude: z.number().finite().min(-180).max(180).nullable().optional(),
});

export const LoginSchema = z.object({
  email: z.string().trim().email().max(255).transform((v) => v.toLowerCase()),
  password: z.string().min(1, 'Password is required').max(128),
});

export const EvalTokenSchema = z.object({
  diet: z.enum(ALLOWED_DIETS),
  allergens: AllergenArraySchema.default([]),
  city: z.enum(ALLOWED_CITIES),
  budget: z.number().int().positive().max(100000).default(500),
});

export type SignupInput = z.infer<typeof SignupSchema>;
export type LoginInput = z.infer<typeof LoginSchema>;
export type EvalTokenInput = z.infer<typeof EvalTokenSchema>;
