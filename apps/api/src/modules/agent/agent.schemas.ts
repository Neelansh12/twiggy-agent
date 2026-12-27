import { z } from 'zod';

export const agentChatSchema = z.object({
  conversationId: z.string().trim().min(1).max(64).optional(),
  message: z.string().trim().min(1).max(4000),
});
