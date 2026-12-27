export type AgentState =
  | 'IDLE'
  | 'UNDERSTANDING'
  | 'CLARIFICATION_REQUIRED'
  | 'DISCOVERY'
  | 'CART_BUILDING'
  | 'CART_PREVIEWED'
  | 'HIGH_VALUE_APPROVAL_REQUIRED'
  | 'FINAL_CONFIRMATION_REQUIRED'
  | 'ORDER_EXECUTION'
  | 'ORDER_COMPLETED'
  | 'ORDER_FAILED';

export interface IntentState {
  foodPreference?: string;
  cuisine?: string;
  quantity?: number;
  peopleCount?: number;
  distinctDishCount?: number;
  city?: string;
  diet?: string;
  allergens: string[];
  jainPreference?: boolean;
  spiceLevel?: number;
  maxPerDishPrice?: number;
  maxCartTotal?: number;
  maxEta?: number;
  selectedRestaurantId?: string;
  selectedDishId?: string;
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

export interface AgentChatResult {
  conversationId: string;
  state: AgentState;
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
