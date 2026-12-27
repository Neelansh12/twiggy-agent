import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { cartApi, genieApi, orderApi, ApiError } from '../services/api';
import { parseSseBuffer } from '../utils/sse';
import type {
  AgentEvent,
  AgentResponse,
  Cart,
  ConversationHistory,
  ConversationSummary,
  ConversationMessage,
  Order,
} from '../types';
import { useAuth } from './AuthContext';

export interface ToolTrace {
  name: string;
  state: 'running' | 'complete' | 'error';
  summary?: string;
  detail?: unknown;
}

interface AppContextValue {
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  messages: ConversationMessage[];
  cart: Cart | null;
  orders: Order[];
  activeOrderId: string | null;
  toolTrace: ToolTrace[];
  streaming: boolean;
  error: string | null;
  confirmationEvents: AgentEvent[];
  startNewConversation: () => void;
  selectConversation: (id: string) => Promise<void>;
  refreshConversations: () => Promise<void>;
  refreshCart: () => Promise<void>;
  refreshOrders: () => Promise<void>;
  sendMessage: (message: string) => Promise<void>;
  cancelStream: () => void;
  updateCartItem: (itemId: string, quantity: number) => Promise<void>;
  removeCartItem: (itemId: string) => Promise<void>;
  cancelOrder: (orderId: string) => Promise<void>;
  selectOrder: (orderId: string) => void;
  clearError: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function localMessage(
  role: ConversationMessage['role'],
  content: string,
): ConversationMessage {
  return {
    id: `${role}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    role,
    content,
    intentState: null,
    toolMetadata: null,
    createdAt: new Date().toISOString(),
  };
}

export function AppProvider({ children }: { children: ReactNode }) {
  const { token, logout } = useAuth();
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [toolTrace, setToolTrace] = useState<ToolTrace[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmationEvents, setConfirmationEvents] = useState<AgentEvent[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const refreshConversations = async () => {
    if (!token) return;
    const result = await genieApi.listConversations(token);
    setConversations(result.conversations);
  };

  const refreshCart = async () => {
    if (!token) return;
    const result = await cartApi.get(token);
    setCart(result.cart);
  };

  const refreshOrders = async () => {
    if (!token) return;
    const result = await orderApi.list(token);
    setOrders(result.orders);
  };

  useEffect(() => {
    if (!token) {
      setConversations([]);
      setMessages([]);
      setCart(null);
      setOrders([]);
      setActiveConversationId(null);
      return;
    }
    void Promise.all([refreshConversations(), refreshCart(), refreshOrders()]);
  }, [token]);

  useEffect(() => {
    if (!activeOrderId || !token) return;
    const polling = window.setInterval(async () => {
      const current = orders.find((order) => order.id === activeOrderId);
      if (
        current &&
        (current.status === 'DELIVERED' || current.status === 'CANCELLED')
      ) {
        window.clearInterval(polling);
        return;
      }
      try {
        const result = await orderApi.get(token, activeOrderId);
        setOrders((existing) =>
          existing.map((order) => (order.id === result.order.id ? result.order : order)),
        );
      } catch {
        window.clearInterval(polling);
      }
    }, 5000);
    return () => window.clearInterval(polling);
  }, [activeOrderId, token, orders]);

  const startNewConversation = () => {
    cancelStream();
    setActiveConversationId(null);
    setMessages([]);
    setToolTrace([]);
    setConfirmationEvents([]);
    setError(null);
  };

  const selectConversation = async (id: string) => {
    if (!token) return;
    const history: ConversationHistory = await genieApi.getConversation(token, id);
    setActiveConversationId(id);
    setMessages(history.messages);
    setToolTrace([]);
    setConfirmationEvents([]);
    await refreshCart();
  };

  const applyAgentResponse = async (
    response: AgentResponse,
    options: { skipAssistantMessages?: boolean } = {},
  ) => {
    setActiveConversationId(response.conversationId);
    const nextConfirmations = response.confirmationRequiredEvents ?? [];
    setConfirmationEvents((current) => {
      if (nextConfirmations.length === 0) return [];
      const previousPreview = [...current]
        .reverse()
        .find((event) => event.data !== undefined)?.data;
      return nextConfirmations.map((event) =>
        event.data === undefined && previousPreview !== undefined
          ? { ...event, data: previousPreview }
          : event,
      );
    });

    const nextTrace: ToolTrace[] = [
      ...(response.toolStartEvents ?? []).map((event) => ({
        name: event.toolName ?? 'Tool',
        state: 'running' as const,
        summary: event.message,
      })),
    ];
    for (const completion of response.toolCompletionEvents ?? []) {
      const toolName = completion.toolName ?? 'Tool';
      const index = nextTrace.findIndex(
        (trace) =>
          trace.name === toolName &&
          trace.state === 'running',
      );
      if (index >= 0) {
        nextTrace[index] = {
          name: nextTrace[index]?.name ?? 'Tool',
          state: completion.code ? 'error' : 'complete',
          summary: completion.code
            ? completion.code
            : 'Completed successfully',
          detail: completion.data,
        };
      }
    }
    setToolTrace((current) => nextTrace.length > 0 ? nextTrace : current);

    if (!options.skipAssistantMessages) {
      for (const text of response.assistantMessages ?? []) {
        setMessages((current) => [...current, localMessage('assistant', text)]);
      }
    }
    await refreshCart();
    await refreshConversations();
    if (response.orderResult) {
      await refreshOrders();
    }
  };

  const sendMessage = async (message: string) => {
    if (!token || streaming) return;
    setError(null);
    setStreaming(true);
    setMessages((current) => [...current, localMessage('user', message)]);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await genieApi.chat(
        token,
        message,
        activeConversationId ?? undefined,
        controller.signal,
      );
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as {
          error?: { message?: string; code?: string };
        };
        if (response.status === 401) logout();
        throw new ApiError(
          body.error?.message ?? 'Genie could not complete the request',
          response.status,
          body.error?.code,
        );
      }

      if (response.headers.get('content-type')?.includes('text/event-stream')) {
        if (!response.body) throw new Error('The streaming response was unavailable');
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let finalResponse: AgentResponse | null = null;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          buffer = parseSseBuffer(buffer, (frame) => {
            if (!frame.data || frame.data === '[DONE]') return;
            try {
              const payload = JSON.parse(frame.data) as
                | AgentResponse
                | AgentEvent
                | { delta?: string; conversationId?: string };
              if ('delta' in payload && typeof payload.delta === 'string') {
                const delta = payload.delta;
                setMessages((current) => {
                  const last = current[current.length - 1];
                  if (last?.role === 'assistant' && last.id.endsWith('-stream')) {
                    return [
                      ...current.slice(0, -1),
                      { ...last, content: last.content + delta },
                    ];
                  }
                  const streamMessage = localMessage('assistant', delta);
                  return [
                    ...current,
                    { ...streamMessage, id: `${streamMessage.id}-stream` },
                  ];
                });
              } else if ('events' in payload) {
                finalResponse = payload;
              } else if ('type' in payload) {
                if (payload.type === 'tool_start') {
                  setToolTrace((current) => [
                    ...current,
                    {
                      name: payload.toolName ?? 'Tool',
                      state: 'running',
                      summary: payload.message,
                    },
                  ]);
                }
                if (payload.type === 'tool_completion') {
                  const toolName = payload.toolName ?? 'Tool';
                  setToolTrace((current) =>
                    current.map((trace) =>
                      trace.name === toolName && trace.state === 'running'
                        ? {
                            ...trace,
                            state: payload.code ? 'error' : 'complete',
                            summary: payload.code ?? 'Completed successfully',
                            detail: payload.data,
                          }
                        : trace,
                    ),
                  );
                }
              }
            } catch {
              // Ignore malformed frames while preserving the rest of the stream.
            }
          });
        }
        if (finalResponse) await applyAgentResponse(finalResponse, { skipAssistantMessages: true });
      } else {
        const payload = (await response.json()) as AgentResponse;
        await applyAgentResponse(payload);
      }
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === 'AbortError') return;
      setError(caught instanceof Error ? caught.message : 'Network connection failed');
    } finally {
      abortRef.current = null;
      setStreaming(false);
    }
  };

  const cancelStream = () => abortRef.current?.abort();

  const updateCartItem = async (itemId: string, quantity: number) => {
    if (!token) return;
    const result = await cartApi.updateItem(token, itemId, quantity);
    setCart(result.cart);
  };

  const removeCartItem = async (itemId: string) => {
    if (!token) return;
    const result = await cartApi.removeItem(token, itemId);
    setCart(result.cart);
  };

  const cancelOrder = async (orderId: string) => {
    if (!token) return;
    const result = await orderApi.cancel(token, orderId);
    setOrders((current) =>
      current.map((order) => (order.id === result.order.id ? result.order : order)),
    );
  };

  return (
    <AppContext.Provider
      value={{
        conversations,
        activeConversationId,
        messages,
        cart,
        orders,
        activeOrderId,
        toolTrace,
        streaming,
        error,
        confirmationEvents,
        startNewConversation,
        selectConversation,
        refreshConversations,
        refreshCart,
        refreshOrders,
        sendMessage,
        cancelStream,
        updateCartItem,
        removeCartItem,
        cancelOrder,
        selectOrder: setActiveOrderId,
        clearError: () => setError(null),
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used inside AppProvider');
  return context;
}
