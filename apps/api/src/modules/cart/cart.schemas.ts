import { z } from 'zod';

export const MAX_ITEM_QUANTITY = 20;

export const AddCartItemSchema = z
  .object({
    dishId: z.string().trim().min(1).max(32),
    quantity: z.number().int().positive().max(MAX_ITEM_QUANTITY),
    maxTotal: z.number().int().positive().max(100000).optional(),
    replaceCart: z.boolean().optional(),
  })
  .strict();

export const UpdateCartItemSchema = z
  .object({
    quantity: z.number().int().positive().max(MAX_ITEM_QUANTITY),
    maxTotal: z.number().int().positive().max(100000).optional(),
  })
  .strict();

export const CartItemIdParamsSchema = z.object({
  itemId: z.string().trim().min(1).max(64),
});

export type AddCartItemInput = z.infer<typeof AddCartItemSchema>;
export type UpdateCartItemInput = z.infer<typeof UpdateCartItemSchema>;
