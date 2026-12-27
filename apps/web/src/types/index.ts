export interface Profile {
  id: string;
  address: string | null;
  city: string;
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  defaultBudget: number;
  latitude: number | null;
  longitude: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface User {
  id: string;
  email: string;
  createdAt: string;
  updatedAt: string;
  profile: Profile | null;
}

export interface AuthResult {
  token: string;
  user: User;
}

export interface CartItem {
  id: string;
  dishId: string;
  dishName: string;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}

export interface Cart {
  id: string | null;
  restaurantId: string | null;
  restaurantName: string | null;
  effectiveBudgetLimit: number;
  subtotal: number;
  itemCount: number;
  items: CartItem[];
}

export interface AgentEvent {
  type:
    | 'assistant'
    | 'tool_start'
    | 'tool_completion'
    | 'cart_change'
    | 'clarification'
    | 'confirmation_required'
    | 'order_result'
    | 'error';
  confirmationStep?: 'acknowledgement' | 'final_confirmation';
  message?: string;
  toolName?: string;
  data?: unknown;
  code?: string;
}

export interface OrderPreviewItem {
  dishId: string;
  dishName: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}

export interface OrderPreview {
  confirmation_id: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
  };
  items: OrderPreviewItem[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  effective_budget_limit: number;
  delivery_eta_minutes: number;
  delivery_address: string | null;
  expires_at: string;
  high_value_acknowledgement_required: boolean;
}

export interface AgentResponse {
  conversationId: string;
  state: string;
  assistantMessages: string[];
  events: AgentEvent[];
  toolStartEvents: AgentEvent[];
  toolCompletionEvents: AgentEvent[];
  cartChanges: AgentEvent[];
  clarificationRequests: AgentEvent[];
  confirmationRequiredEvents: AgentEvent[];
  orderResult?: AgentEvent;
  safeErrors: AgentEvent[];
  usage?: unknown;
}

export interface ConversationSummary {
  id: string;
  state: string;
  updatedAt: string;
  title: string;
}

export interface ConversationMessage {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  intentState: unknown;
  toolMetadata: unknown;
  createdAt: string;
}

export interface ConversationHistory {
  id: string;
  userId: string;
  state: string;
  messages: ConversationMessage[];
  pendingConfirmationId: string | null;
  pendingSubtotal: number | null;
  highValueApproved: boolean;
  updatedAt: string;
}

export interface OrderItem {
  id: string;
  dishId: string;
  dishNameSnapshot: string;
  unitPriceSnapshot: number;
  quantity: number;
  lineTotal: number;
}

export interface Order {
  id: string;
  userId: string;
  restaurantId: string;
  restaurant?: { id: string; name: string; city: string; cuisine: string };
  status: 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
  subtotal: number;
  deliveryAddressSnapshot: string | null;
  etaMinutes: number;
  createdAt: string;
  updatedAt: string;
  acceptedAt: string | null;
  preparingAt: string | null;
  outForDeliveryAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  items: OrderItem[];
}
