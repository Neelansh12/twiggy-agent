import { describe, expect, it } from 'vitest';
import { parseOrderPreview, requiresHighValueAcknowledgement } from './order-preview';

const preview = {
  confirmation_id: 'confirmation-123',
  restaurant: { id: 'R001', name: 'Cafe', city: 'Bengaluru', cuisine: 'South Indian' },
  items: [{ dishId: 'D0001', dishName: 'Idli', unitPrice: 100, quantity: 2, lineTotal: 200 }],
  subtotal: 200,
  delivery_fee: 0,
  taxes: 0,
  total: 200,
  effective_budget_limit: 500,
  delivery_eta_minutes: 30,
  delivery_address: 'Test address',
  expires_at: '2026-12-27T15:00:00.000Z',
  high_value_acknowledgement_required: false,
};

describe('order preview payloads', () => {
  it('does not classify a false high-value flag as requiring acknowledgement', () => {
    expect(requiresHighValueAcknowledgement(preview)).toBe(false);
    expect(requiresHighValueAcknowledgement({ ...preview, high_value_acknowledgement_required: true })).toBe(true);
  });

  it('accepts the complete backend preview shape and rejects incomplete previews', () => {
    expect(parseOrderPreview(preview)).toMatchObject({
      restaurant: { name: 'Cafe' },
      items: [{ lineTotal: 200 }],
      total: 200,
    });
    expect(parseOrderPreview({ ...preview, total: undefined })).toBeNull();
  });
});
