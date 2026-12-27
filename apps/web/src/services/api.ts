import type {
  AuthResult,
  Cart,
  ConversationHistory,
  ConversationSummary,
  Order,
  Profile,
  User,
} from '../types';

export function resolveApiBase(configuredUrl: string | undefined, isDev: boolean): string {
  return configuredUrl?.replace(/\/$/, '') ?? (isDev ? 'http://localhost:3000' : '');
}

const API_BASE = resolveApiBase(
  import.meta.env.VITE_API_URL as string | undefined,
  Boolean(import.meta.env.DEV),
);

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiError('The server returned an invalid response', response.status);
  }
}

export async function apiRequest<T>(
  path: string,
  token: string | null,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const response = await fetch(`${API_BASE}${path}`, { ...init, headers });
  const body = await readJson(response);
  if (!response.ok) {
    const record = body as { error?: { code?: string; message?: string } };
    throw new ApiError(
      record.error?.message ?? 'The request could not be completed',
      response.status,
      record.error?.code,
    );
  }
  return body as T;
}

export const authApi = {
  login: (email: string, password: string) =>
    apiRequest<AuthResult>('/api/auth/login', null, {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  signup: (input: Record<string, unknown>) =>
    apiRequest<AuthResult>('/api/auth/signup', null, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  me: (token: string) =>
    apiRequest<{ user: User }>('/api/auth/me', token),
};

export const profileApi = {
  update: (token: string, input: Partial<Profile>) =>
    apiRequest<{ profile: Profile }>('/api/profile', token, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
};

export const genieApi = {
  chat: (
    token: string,
    message: string,
    conversationId: string | undefined,
    signal: AbortSignal,
  ) =>
    fetch(`${API_BASE}/api/genie/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        Accept: 'text/event-stream, application/json',
      },
      body: JSON.stringify({ message, ...(conversationId ? { conversationId } : {}) }),
      signal,
    }),
  listConversations: (token: string) =>
    apiRequest<{ conversations: ConversationSummary[] }>('/api/genie/conversations', token),
  getConversation: (token: string, conversationId: string) =>
    apiRequest<ConversationHistory>(
      `/api/genie/conversations/${encodeURIComponent(conversationId)}`,
      token,
    ),
};

export const cartApi = {
  get: (token: string) =>
    apiRequest<{ cart: Cart }>('/api/cart', token),
  updateItem: (token: string, itemId: string, quantity: number) =>
    apiRequest<{ cart: Cart }>(`/api/cart/items/${encodeURIComponent(itemId)}`, token, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),
  removeItem: (token: string, itemId: string) =>
    apiRequest<{ cart: Cart }>(`/api/cart/items/${encodeURIComponent(itemId)}`, token, {
      method: 'DELETE',
    }),
};

export const orderApi = {
  list: (token: string) =>
    apiRequest<{ orders: Order[] }>('/api/orders', token),
  get: (token: string, orderId: string) =>
    apiRequest<{ order: Order }>(`/api/orders/${encodeURIComponent(orderId)}`, token),
  cancel: (token: string, orderId: string) =>
    apiRequest<{ order: Order }>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, token, {
      method: 'POST',
    }),
};
