import { describe, expect, it } from 'vitest';
import { ConfirmationService } from './confirmation.service.js';
import { IntentService } from './intent.service.js';
import {
  createGeminiFunctionResult,
  normalizeGeminiInteraction,
} from './gemini.client.js';
import { ToolBridgeService } from './tool-bridge.service.js';

describe('Gemini Interactions response mapping', () => {
  it('reads model text and function calls from v2 steps', () => {
    const result = normalizeGeminiInteraction({
      id: 'interaction-1',
      status: 'requires_action',
      steps: [
        { type: 'thought', signature: 'opaque-signature' },
        {
          type: 'model_output',
          content: [
            { type: 'text', text: 'Searching restaurants.' },
            { type: 'text', text: ' Checking vegetarian options.' },
          ],
        },
        {
          type: 'function_call',
          id: 'call-1',
          name: 'search_restaurants',
          arguments: { city: 'Bengaluru' },
        },
      ],
    });

    expect(result.text).toBe('Searching restaurants.\n Checking vegetarian options.');
    expect(result.functionCalls).toEqual([
      {
        id: 'call-1',
        name: 'search_restaurants',
        arguments: { city: 'Bengaluru' },
      },
    ]);
  });

  it('includes the called function name and structured result for v2 continuation', () => {
    expect(
      createGeminiFunctionResult(
        { id: 'call-1', name: 'search_restaurants' },
        { restaurants: ['R001'] },
        false,
      ),
    ).toEqual({
      type: 'function_result',
      call_id: 'call-1',
      name: 'search_restaurants',
      result: { restaurants: ['R001'] },
      is_error: false,
    });
  });
});

describe('Phase 4 confirmation gating', () => {
  const confirmations = new ConfirmationService();

  it('accepts only conservative explicit affirmative responses', () => {
    expect(confirmations.parse('Yes, place the order.')).toBe('positive');
    expect(confirmations.parse('Confirm')).toBe('positive');
    expect(confirmations.parse('Go ahead and order it')).toBe('positive');
  });

  it('rejects negative and ambiguous responses', () => {
    expect(confirmations.parse('No')).toBe('negative');
    expect(confirmations.parse('Wait')).toBe('negative');
    expect(confirmations.parse('Maybe')).toBe('ambiguous');
    expect(confirmations.parse('Actually, remove the second item')).toBe('negative');
  });

  it('does not treat an affirmative with a requested change as final confirmation', () => {
    expect(confirmations.parse('Yes, but change the address')).toBe('ambiguous');
    expect(confirmations.parse('Confirm, remove the second item')).toBe('ambiguous');
  });
});

describe('Phase 4 intent preservation', () => {
  const intent = new IntentService();

  it('preserves active allergen and budget restrictions', () => {
    const first = intent.parse('No peanuts, under ₹300', { allergens: [] });
    expect(first.allergens).toContain('peanut');
    expect(first.maxCartTotal).toBe(300);

    const next = intent.parse('Make it two', first);
    expect(next.quantity).toBe(2);
    expect(next.allergens).toContain('peanut');
    expect(next.maxCartTotal).toBe(300);
  });

  it('extracts dish, restaurant and city identifiers', () => {
    const state = intent.parse('Get D0001 from R001 in Bengaluru', { allergens: [] });
    expect(state.selectedDishId).toBe('D0001');
    expect(state.selectedRestaurantId).toBe('R001');
    expect(state.city).toBe('Bengaluru');
  });

  it.each([
    ['Find me something under ₹300.', { maxCartTotal: 300 }],
    ['I need delivery in 30 minutes.', { maxEta: 30 }],
    ['My budget is ₹1,000.', { maxCartTotal: 1000 }],
    ['Get two paneer dishes.', { distinctDishCount: 2 }],
    ['I need food for three people.', { peopleCount: 3 }],
    ['Add two portions of paneer.', { quantity: 2 }],
    ['Maximum ₹450 per dish.', { maxPerDishPrice: 450 }],
  ])('parses "%s" without confusing numeric constraints', (message, expected) => {
    expect(intent.parse(message, { allergens: [] })).toMatchObject(expected);
  });

  it('does not turn budget, ETA, party size or dish count into item quantity', () => {
    for (const message of [
      'Find me something under ₹300.',
      'I need delivery in 30 minutes.',
      'My budget is ₹1,000.',
      'Get two paneer dishes.',
      'I need food for three people.',
    ]) {
      expect(intent.parse(message, { allergens: [] }).quantity).toBeUndefined();
    }
  });
});

describe('Phase 4 MCP tool bridge', () => {
  it('rejects unknown function names instead of exposing arbitrary functions', async () => {
    const bridge = new ToolBridgeService();
    const fakeClient = {
      callTool: async () => ({ content: [] }),
    };
    await expect(
      bridge.execute(
        fakeClient as never,
        'arbitrary_server_function',
        {},
        () => ({ allowed: true, highValueAcknowledged: false }),
      ),
    ).rejects.toThrow('unknown MCP tool');
  });

  it('blocks place_order unless application confirmation guard allows it', async () => {
    const bridge = new ToolBridgeService();
    const names = [
      'search_restaurants',
      'get_menu',
      'add_to_cart',
      'view_cart',
      'preview_order',
      'place_order',
      'track_order',
      'cancel_order',
    ];
    const fakeClient = {
      listTools: async () => ({
        tools: names.map((name) => ({
          name,
          description: name,
          inputSchema: { type: 'object', properties: {} },
        })),
      }),
      callTool: async () => ({ content: [] }),
    };
    await bridge.discover(fakeClient as never);
    await expect(
      bridge.execute(
        fakeClient as never,
        'place_order',
        { confirmation_id: 'valid-confirmation-id' },
        () => ({
          allowed: false,
          highValueAcknowledged: false,
          reason: 'approval required',
        }),
      ),
    ).rejects.toThrow('approval required');
  });

  it('rejects model-initiated place_order after preview even if a confirmation ID exists', async () => {
    const bridge = new ToolBridgeService();
    const names = [
      'search_restaurants',
      'get_menu',
      'add_to_cart',
      'view_cart',
      'preview_order',
      'place_order',
      'track_order',
      'cancel_order',
    ];
    const fakeClient = {
      listTools: async () => ({
        tools: names.map((name) => ({
          name,
          description: name,
          inputSchema: { type: 'object', properties: {} },
        })),
      }),
      callTool: async () => ({ content: [] }),
    };
    await bridge.discover(fakeClient as never);
    await expect(
      bridge.execute(
        fakeClient as never,
        'place_order',
        { confirmation_id: 'preview-confirmation-id' },
        () => ({
          allowed: false,
          highValueAcknowledged: false,
          reason: 'The order cannot be placed before explicit application-level approval',
        }),
      ),
    ).rejects.toThrow('explicit application-level approval');
  });
});
