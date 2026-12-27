import { z } from 'zod';

export const OrderIdParamsSchema = z.object({
  orderId: z.string().trim().min(1).max(64),
});
