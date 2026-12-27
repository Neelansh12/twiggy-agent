import { z } from 'zod';

export const PlaceOrderSchema = z
  .object({
    confirmationId: z.string().trim().min(16, 'Valid confirmationId is required').max(256),
    highValueAcknowledged: z.boolean().default(false),
  })
  .strict();

export type PlaceOrderInput = z.infer<typeof PlaceOrderSchema>;
