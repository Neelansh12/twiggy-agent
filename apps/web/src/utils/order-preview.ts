import type { OrderPreview, OrderPreviewItem } from '../types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parsePreviewItem(value: unknown): OrderPreviewItem | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.dishId !== 'string' ||
    typeof value.dishName !== 'string' ||
    !isNumber(value.unitPrice) ||
    !isNumber(value.quantity) ||
    !isNumber(value.lineTotal)
  ) {
    return null;
  }
  return {
    dishId: value.dishId,
    dishName: value.dishName,
    unitPrice: value.unitPrice,
    quantity: value.quantity,
    lineTotal: value.lineTotal,
  };
}

export function requiresHighValueAcknowledgement(value: unknown): boolean {
  return isRecord(value) && value.high_value_acknowledgement_required === true;
}

export function parseOrderPreview(value: unknown): OrderPreview | null {
  if (!isRecord(value) || !isRecord(value.restaurant)) return null;
  const restaurant = value.restaurant;
  if (
    typeof value.confirmation_id !== 'string' ||
    typeof restaurant.id !== 'string' ||
    typeof restaurant.name !== 'string' ||
    typeof restaurant.city !== 'string' ||
    typeof restaurant.cuisine !== 'string' ||
    !Array.isArray(value.items) ||
    typeof value.expires_at !== 'string' ||
    typeof value.high_value_acknowledgement_required !== 'boolean' ||
    !(value.delivery_address === null || typeof value.delivery_address === 'string') ||
    !isNumber(value.subtotal) ||
    !isNumber(value.delivery_fee) ||
    !isNumber(value.taxes) ||
    !isNumber(value.total) ||
    !isNumber(value.effective_budget_limit) ||
    !isNumber(value.delivery_eta_minutes)
  ) {
    return null;
  }

  const items = value.items.map(parsePreviewItem);
  if (items.some((item) => item === null)) return null;

  return {
    confirmation_id: value.confirmation_id,
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
    },
    items: items.filter((item): item is OrderPreviewItem => item !== null),
    subtotal: value.subtotal,
    delivery_fee: value.delivery_fee,
    taxes: value.taxes,
    total: value.total,
    effective_budget_limit: value.effective_budget_limit,
    delivery_eta_minutes: value.delivery_eta_minutes,
    delivery_address: value.delivery_address,
    expires_at: value.expires_at,
    high_value_acknowledgement_required: value.high_value_acknowledgement_required,
  };
}
