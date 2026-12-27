import type { PrismaClient } from '@prisma/client';
import type { AppEnv } from '../../config/env.js';
import { ConfirmationService } from './confirmation.service.js';
import { ConversationService } from './conversation.service.js';
import {
  GeminiClient,
  createGeminiFunctionResult,
  type GeminiFunctionResult,
  type GeminiInput,
} from './gemini.client.js';
import { IntentService } from './intent.service.js';
import { AgentMcpClient } from './mcp.client.js';
import { GENIE_SYSTEM_PROMPT } from './prompt/system.prompt.js';
import { ToolBridgeService } from './tool-bridge.service.js';
import type { AgentChatResult, AgentEvent, AgentState, IntentState } from './types/agent.types.js';

interface AgentDependencies {
  prisma: PrismaClient;
  env: AppEnv;
}

function payloadText(result: unknown): Record<string, unknown> {
  if (!result || typeof result !== 'object') return {};
  const record = result as {
    content?: Array<{ type?: string; text?: string }>;
  };
  const text = record.content?.find((item) => item.type === 'text')?.text;
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function toolError(result: unknown): { code: string; message: string } {
  const error = payloadText(result).error;
  if (error && typeof error === 'object') {
    const details = error as { code?: unknown; message?: unknown };
    return {
      code: typeof details.code === 'string' ? details.code : 'ORDER_FAILED',
      message:
        typeof details.message === 'string'
          ? details.message
          : 'The order could not be placed',
    };
  }
  return { code: 'ORDER_FAILED', message: 'The order could not be placed' };
}

function previewFingerprint(preview: Record<string, unknown>): string {
  return JSON.stringify({
    restaurant: preview.restaurant,
    items: preview.items,
    subtotal: preview.subtotal,
    delivery_fee: preview.delivery_fee,
    taxes: preview.taxes,
    total: preview.total,
    effective_budget_limit: preview.effective_budget_limit,
    delivery_eta_minutes: preview.delivery_eta_minutes,
    delivery_address: preview.delivery_address,
  });
}

export class AgentService {
  private readonly conversations: ConversationService;
  private readonly intentService = new IntentService();
  private readonly confirmationService = new ConfirmationService();

  constructor(private readonly deps: AgentDependencies) {
    this.conversations = new ConversationService(deps.prisma);
  }

  async chat(
    userId: string,
    bearerToken: string,
    conversationId: string | undefined,
    message: string,
  ): Promise<AgentChatResult> {
    const conversation = await this.conversations.getOrCreate(userId, conversationId);
    const rawIntent = conversation.intentState as unknown as Partial<IntentState> | null;
    const intent = await this.mergeProfileIntent(
      userId,
      this.intentService.parse(message, {
        ...(rawIntent ?? {}),
        allergens: Array.isArray(rawIntent?.allergens) ? rawIntent.allergens : [],
      }),
    );
    await this.conversations.addMessage(conversation.id, 'user', message, intent);

    const events: AgentEvent[] = [];
    const confirmationOutcome =
      conversation.state === 'CART_PREVIEWED' ||
      conversation.state === 'HIGH_VALUE_APPROVAL_REQUIRED' ||
      conversation.state === 'FINAL_CONFIRMATION_REQUIRED'
        ? this.confirmationService.parse(message)
        : 'ambiguous';

    if (
      conversation.state === 'CART_PREVIEWED' ||
      conversation.state === 'HIGH_VALUE_APPROVAL_REQUIRED' ||
      conversation.state === 'FINAL_CONFIRMATION_REQUIRED'
    ) {
      if (confirmationOutcome === 'negative') {
        await this.conversations.updateState(conversation.id, {
          state: 'CART_BUILDING',
          intentState: intent,
          pendingConfirmationId: null,
          pendingCartFingerprint: null,
          pendingSubtotal: null,
          highValueApproved: false,
        });
        const event: AgentEvent = {
          type: 'assistant',
          message: 'Understood. The order was not placed. What would you like to change?',
        };
        events.push(event);
        await this.conversations.addMessage(conversation.id, 'assistant', event.message ?? '');
        return this.result(conversation.id, 'CART_BUILDING', events, undefined);
      }

      if (confirmationOutcome === 'positive' && conversation.state === 'HIGH_VALUE_APPROVAL_REQUIRED') {
        await this.conversations.updateState(conversation.id, {
          state: 'FINAL_CONFIRMATION_REQUIRED',
          intentState: intent,
          highValueApproved: true,
        });
        const event: AgentEvent = {
          type: 'confirmation_required',
          message: 'High-value approval received. Please confirm once more to place the order.',
          confirmationStep: 'final_confirmation',
        };
        events.push(event);
        await this.conversations.addMessage(conversation.id, 'assistant', event.message ?? '', intent);
        return this.result(conversation.id, 'FINAL_CONFIRMATION_REQUIRED', events, undefined);
      }

      if (confirmationOutcome === 'ambiguous') {
        await this.conversations.updateState(conversation.id, {
          state: conversation.state as AgentState,
          intentState: intent,
        });
        const message = 'Please respond explicitly with “Confirm” or “No, do not place it”.';
        events.push({ type: 'assistant', message });
        events.push({
          type: 'confirmation_required',
          message,
          confirmationStep:
            conversation.state === 'HIGH_VALUE_APPROVAL_REQUIRED'
              ? 'acknowledgement'
              : 'final_confirmation',
        });
        await this.conversations.addMessage(conversation.id, 'assistant', message, intent);
        return this.result(conversation.id, conversation.state as AgentState, events, undefined);
      }

      if (
        confirmationOutcome === 'positive' &&
        (conversation.state === 'CART_PREVIEWED' ||
          conversation.state === 'FINAL_CONFIRMATION_REQUIRED')
      ) {
        return this.executeConfirmedOrder(
          userId,
          bearerToken,
          conversation.id,
          intent,
          conversation,
          conversation.state === 'FINAL_CONFIRMATION_REQUIRED',
        );
      }
    }

    if (!this.deps.env.GEMINI_API_KEY || !this.deps.env.GEMINI_MODEL) {
      await this.conversations.updateState(conversation.id, {
        state: 'ORDER_FAILED',
        intentState: intent,
      });
      const event: AgentEvent = {
        type: 'error',
        code: 'GEMINI_NOT_CONFIGURED',
        message: 'Genie is not configured. Set GEMINI_API_KEY and GEMINI_MODEL in the local environment.',
      };
      await this.conversations.addMessage(conversation.id, 'assistant', event.message ?? '', intent);
      return this.result(conversation.id, 'ORDER_FAILED', [event], undefined);
    }

    const mcp = new AgentMcpClient(
      this.deps.env.MCP_BASE_URL ?? 'http://localhost:3000',
      bearerToken,
    );
    await mcp.connect();

    try {
      const bridge = new ToolBridgeService();
      const declarations = await bridge.discover(mcp);
      const gemini = new GeminiClient(
        this.deps.env.GEMINI_API_KEY,
        this.deps.env.GEMINI_MODEL,
      );

      const recent = await this.deps.prisma.agentMessage.findMany({
        where: { conversationId: conversation.id },
        orderBy: { createdAt: 'desc' },
        take: 12,
      });
      const boundedContext = recent
        .reverse()
        .map((item) => `${item.role}: ${item.content}`)
        .join('\n');
      const stateContext = `Active constraints: ${JSON.stringify(intent)}\nRecent context:\n${boundedContext}`;

      let previousId = conversation.geminiPreviousId ?? undefined;
      let input: GeminiInput = stateContext;
      let currentState: AgentState = conversation.state as AgentState;
      let usage: unknown;

      for (let round = 0; round < this.deps.env.AGENT_MAX_TOOL_ROUNDS; round += 1) {
        const response = await this.withTimeout(
          gemini.create(input, declarations, GENIE_SYSTEM_PROMPT, previousId),
        );
        previousId = response.id;
        usage = response.usage;

        const functionCalls = response.functionCalls;
        const text = response.text;
        if (text) {
          await this.conversations.addMessage(conversation.id, 'assistant', text, intent);
          events.push({ type: 'assistant', message: text });
        }
        if (functionCalls.length === 0) break;

        const functionResults: GeminiFunctionResult[] = [];
        for (const call of functionCalls) {
          const started: AgentEvent = { type: 'tool_start', toolName: call.name };
          events.push(started);

          const guard = () => {
            if (call.name !== 'place_order') {
              return { allowed: true, highValueAcknowledged: false };
            }
            return {
              allowed: false,
              highValueAcknowledged: false,
              reason: 'The order cannot be placed before explicit application-level approval',
            };
          };

          try {
            const result = await this.withTimeout(
              bridge.execute(mcp, call.name, call.arguments, guard),
            );
            const payload = payloadText(result);
            const isError = Boolean((result as { isError?: boolean }).isError);
            events.push({ type: 'tool_completion', toolName: call.name, data: result });

            if (!isError && call.name === 'add_to_cart') {
              await this.invalidatePending(conversation.id, intent);
              currentState = 'CART_BUILDING';
              events.push({ type: 'cart_change', toolName: call.name, data: payload });
            }
            if (!isError && call.name === 'preview_order') {
              const subtotal = Number(payload.subtotal ?? 0);
              const fingerprint = previewFingerprint(payload);
              const highValue = payload.high_value_acknowledgement_required === true;
              const confirmationId = String(payload.confirmation_id ?? '');
              await this.conversations.updateState(conversation.id, {
                state: highValue ? 'HIGH_VALUE_APPROVAL_REQUIRED' : 'CART_PREVIEWED',
                intentState: intent,
                pendingConfirmationId: confirmationId,
                pendingCartFingerprint: fingerprint,
                pendingSubtotal: subtotal,
                highValueApproved: false,
                geminiPreviousId: previousId,
              });
              currentState = highValue ? 'HIGH_VALUE_APPROVAL_REQUIRED' : 'CART_PREVIEWED';
              events.push({
                type: 'confirmation_required',
                message: highValue
                  ? 'High-value order. Two explicit confirmations are required.'
                  : 'The cart preview is ready. A final explicit confirmation is required.',
                data: payload,
                confirmationStep: highValue ? 'acknowledgement' : 'final_confirmation',
              });
            }
            if (!isError && call.name === 'place_order') {
              currentState = 'ORDER_COMPLETED';
              await this.conversations.updateState(conversation.id, {
                state: 'ORDER_COMPLETED',
                intentState: intent,
                pendingConfirmationId: null,
                pendingCartFingerprint: null,
                pendingSubtotal: null,
                highValueApproved: false,
                geminiPreviousId: previousId,
              });
              events.push({ type: 'order_result', data: payload });
            }

            functionResults.push(createGeminiFunctionResult(call, result, isError));
          } catch (error) {
            const safe = this.safeError(error);
            events.push({ type: 'tool_completion', toolName: call.name, code: safe.code, data: safe });
            functionResults.push(createGeminiFunctionResult(call, safe, true));
          }
        }

        input = functionResults as never;
      }

      await this.conversations.updateState(conversation.id, {
        state: currentState,
        intentState: intent,
        geminiPreviousId: previousId,
      });
      await this.conversations.updateState(conversation.id, {
        state: currentState,
        intentState: intent,
      });
      return this.result(conversation.id, currentState, events, usage);
    } finally {
      await mcp.close();
    }
  }

  async history(userId: string, conversationId: string) {
    return this.conversations.history(userId, conversationId);
  }

  async list(userId: string) {
    const conversations = await this.conversations.list(userId);
    return conversations.map((conversation) => ({
      id: conversation.id,
      state: conversation.state,
      updatedAt: conversation.updatedAt,
      title: conversation.messages[0]?.content.slice(0, 80) ?? 'New conversation',
    }));
  }

  private async executeConfirmedOrder(
    _userId: string,
    bearerToken: string,
    conversationId: string,
    intent: IntentState,
    conversation: Awaited<ReturnType<ConversationService['getOrCreate']>>,
    finalHighValue: boolean,
  ): Promise<AgentChatResult> {
    const mcp = new AgentMcpClient(
      this.deps.env.MCP_BASE_URL ?? 'http://localhost:3000',
      bearerToken,
    );
    await mcp.connect();
    try {
      const bridge = new ToolBridgeService();
      await bridge.discover(mcp);
      await this.conversations.updateState(conversationId, {
        state: 'ORDER_EXECUTION',
        intentState: intent,
      });

      if (!conversation.pendingConfirmationId) {
        return this.refreshConfirmationPreview(
          mcp,
          bridge,
          conversationId,
          intent,
          'The previous order preview is unavailable. Review this fresh preview and confirm again.',
        );
      }

      const placeResult = await bridge.execute(
        mcp,
        'place_order',
        {
          confirmation_id: conversation.pendingConfirmationId,
          high_value_acknowledged: finalHighValue,
        },
        () => ({
          allowed: true,
          highValueAcknowledged: finalHighValue,
        }),
      );
      if ((placeResult as { isError?: boolean }).isError) {
        const failure = toolError(placeResult);
        if (
          ['CONFIRMATION_EXPIRED', 'CART_MODIFIED', 'INVALID_CONFIRMATION', 'HIGH_VALUE_ACK_REQUIRED'].includes(
            failure.code,
          )
        ) {
          const message =
            failure.code === 'CONFIRMATION_EXPIRED'
              ? 'That order preview expired. Review this refreshed preview and confirm again.'
              : failure.code === 'HIGH_VALUE_ACK_REQUIRED'
                ? 'This order needs an additional high-value acknowledgement. Review this refreshed preview and acknowledge it.'
                : 'The cart or delivery details changed after the preview. Review this refreshed preview and confirm again.';
          return this.refreshConfirmationPreview(
            mcp,
            bridge,
            conversationId,
            intent,
            message,
          );
        }

        await this.conversations.updateState(conversationId, {
          state: 'ORDER_FAILED',
          intentState: intent,
          pendingConfirmationId: null,
          pendingCartFingerprint: null,
          pendingSubtotal: null,
          highValueApproved: false,
        });
        const event: AgentEvent = {
          type: 'error',
          code: failure.code,
          message: failure.message,
        };
        await this.conversations.addMessage(conversationId, 'assistant', event.message ?? '', intent);
        return this.result(conversationId, 'ORDER_FAILED', [event], undefined);
      }

      const placed = payloadText(placeResult);
      await this.conversations.updateState(conversationId, {
        state: 'ORDER_COMPLETED',
        intentState: intent,
        pendingConfirmationId: null,
        pendingCartFingerprint: null,
        pendingSubtotal: null,
        highValueApproved: false,
      });
      const event: AgentEvent = {
        type: 'order_result',
        message: 'The order was placed successfully.',
        data: placed,
      };
      await this.conversations.addMessage(conversationId, 'assistant', event.message ?? '', intent);
      return this.result(conversationId, 'ORDER_COMPLETED', [event], undefined);
    } finally {
      await mcp.close();
    }
  }

  private async refreshConfirmationPreview(
    mcp: AgentMcpClient,
    bridge: ToolBridgeService,
    conversationId: string,
    intent: IntentState,
    message: string,
  ): Promise<AgentChatResult> {
    const previewResult = await bridge.execute(
      mcp,
      'preview_order',
      {},
      () => ({ allowed: true, highValueAcknowledged: false }),
    );
    if ((previewResult as { isError?: boolean }).isError) {
      const failure = toolError(previewResult);
      const message = failure.message ?? 'The updated order preview could not be loaded. Please try again.';
      await this.conversations.updateState(conversationId, {
        state: 'ORDER_FAILED',
        intentState: intent,
        pendingConfirmationId: null,
        pendingCartFingerprint: null,
        pendingSubtotal: null,
        highValueApproved: false,
      });
      const event: AgentEvent = {
        type: 'error',
        code: failure.code,
        message,
      };
      await this.conversations.addMessage(conversationId, 'assistant', message, intent);
      return this.result(conversationId, 'ORDER_FAILED', [event], undefined);
    }

    const preview = payloadText(previewResult);
    const confirmationId =
      typeof preview.confirmation_id === 'string' ? preview.confirmation_id : '';
    const subtotal = Number(preview.subtotal);
    if (!confirmationId || !Number.isFinite(subtotal)) {
      const message = 'The updated order preview could not be verified. Please try again.';
      const event: AgentEvent = {
        type: 'error',
        code: 'INVALID_PREVIEW',
        message,
      };
      await this.conversations.updateState(conversationId, {
        state: 'ORDER_FAILED',
        intentState: intent,
        pendingConfirmationId: null,
        pendingCartFingerprint: null,
        pendingSubtotal: null,
        highValueApproved: false,
      });
      await this.conversations.addMessage(conversationId, 'assistant', message, intent);
      return this.result(conversationId, 'ORDER_FAILED', [event], undefined);
    }

    const highValue = preview.high_value_acknowledgement_required === true;
    const nextState: AgentState = highValue
      ? 'HIGH_VALUE_APPROVAL_REQUIRED'
      : 'CART_PREVIEWED';
    await this.conversations.updateState(conversationId, {
      state: nextState,
      intentState: intent,
      pendingConfirmationId: confirmationId,
      pendingCartFingerprint: previewFingerprint(preview),
      pendingSubtotal: subtotal,
      highValueApproved: false,
    });

    const event: AgentEvent = {
      type: 'confirmation_required',
      message,
      data: preview,
      confirmationStep: highValue ? 'acknowledgement' : 'final_confirmation',
    };
    await this.conversations.addMessage(conversationId, 'assistant', message, intent);
    return this.result(conversationId, nextState, [event], undefined);
  }

  private async mergeProfileIntent(userId: string, intent: IntentState): Promise<IntentState> {
    const profile = await this.deps.prisma.userProfile.findUnique({ where: { userId } });
    if (!profile) return intent;
    return {
      ...intent,
      city: intent.city ?? profile.city,
      diet: intent.diet ?? profile.diet,
      allergens: [...new Set([...(intent.allergens ?? []), ...profile.allergens])],
      maxCartTotal: intent.maxCartTotal ?? profile.defaultBudget,
    };
  }

  private async invalidatePending(conversationId: string, intent: IntentState) {
    await this.conversations.updateState(conversationId, {
      state: 'CART_BUILDING',
      intentState: intent,
      pendingConfirmationId: null,
      pendingCartFingerprint: null,
      pendingSubtotal: null,
      highValueApproved: false,
    });
  }

  private async withTimeout<T>(promise: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('Genie request timed out')),
        this.deps.env.AGENT_TIMEOUT_MS,
      );
    });
    try {
      return await Promise.race([promise, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private safeError(error: unknown): { code: string; message: string } {
    if (error instanceof Error) {
      return {
        code: 'AGENT_TOOL_ERROR',
        message: error.message.slice(0, 500),
      };
    }
    return { code: 'AGENT_TOOL_ERROR', message: 'A tool operation failed safely' };
  }

  private result(
    conversationId: string,
    state: AgentState,
    events: AgentEvent[],
    usage: unknown,
  ): AgentChatResult {
    const assistantMessages = events
      .filter((event) => event.type === 'assistant')
      .map((event) => event.message)
      .filter((message): message is string => Boolean(message));
    return {
      conversationId,
      state,
      assistantMessages,
      events,
      toolStartEvents: events.filter((event) => event.type === 'tool_start'),
      toolCompletionEvents: events.filter((event) => event.type === 'tool_completion'),
      cartChanges: events.filter((event) => event.type === 'cart_change'),
      clarificationRequests: events.filter((event) => event.type === 'clarification'),
      confirmationRequiredEvents: events.filter(
        (event) => event.type === 'confirmation_required',
      ),
      orderResult: events.find((event) => event.type === 'order_result'),
      safeErrors: events.filter((event) => event.type === 'error'),
      usage,
    };
  }
}
