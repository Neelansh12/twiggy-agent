import { AgentMessageRole, AgentConversationState, Prisma, type PrismaClient } from '@prisma/client';
import type { AgentState, IntentState } from './types/agent.types.js';

export class ConversationService {
  constructor(private readonly prisma: PrismaClient) {}

  async getOrCreate(userId: string, conversationId?: string) {
    if (conversationId) {
      const conversation = await this.prisma.agentConversation.findFirst({
        where: { id: conversationId, userId },
        include: { messages: { orderBy: { createdAt: 'desc' }, take: 12 } },
      });
      if (!conversation) throw new Error('Conversation not found');
      return conversation;
    }
    return this.prisma.agentConversation.create({
      data: { userId },
      include: { messages: true },
    });
  }

  async addMessage(
    conversationId: string,
    role: 'user' | 'assistant' | 'system' | 'tool',
    content: string,
    intentState?: IntentState,
    toolMetadata?: unknown,
  ) {
    await this.prisma.agentMessage.create({
      data: {
        conversationId,
        role: role as AgentMessageRole,
        content,
        intentState: intentState
          ? (intentState as unknown as Prisma.InputJsonValue)
          : undefined,
        toolMetadata: toolMetadata ? (toolMetadata as Prisma.InputJsonValue) : undefined,
      },
    });
  }

  async updateState(
    conversationId: string,
    values: {
      state: AgentState;
      intentState?: IntentState;
      pendingConfirmationId?: string | null;
      pendingCartFingerprint?: string | null;
      pendingSubtotal?: number | null;
      highValueApproved?: boolean;
      geminiPreviousId?: string | null;
    },
  ) {
    return this.prisma.agentConversation.update({
      where: { id: conversationId },
      data: {
        state: values.state as AgentConversationState,
        intentState: values.intentState
          ? (values.intentState as unknown as Prisma.InputJsonValue)
          : undefined,
        pendingConfirmationId: values.pendingConfirmationId,
        pendingCartFingerprint: values.pendingCartFingerprint,
        pendingSubtotal: values.pendingSubtotal,
        highValueApproved: values.highValueApproved,
        geminiPreviousId: values.geminiPreviousId,
      },
    });
  }

  async history(userId: string, conversationId: string) {
    return this.prisma.agentConversation.findFirst({
      where: { id: conversationId, userId },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
  }

  async list(userId: string) {
    return this.prisma.agentConversation.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      include: {
        messages: {
          where: { role: 'user' },
          orderBy: { createdAt: 'asc' },
          take: 1,
          select: { content: true, createdAt: true },
        },
      },
    });
  }
}
