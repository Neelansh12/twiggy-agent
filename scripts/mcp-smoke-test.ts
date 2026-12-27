import 'dotenv/config';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const BASE_URL = (process.env.API_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const MCP_URL = new URL(`${BASE_URL}/mcp`);

const EXPECTED_TOOLS = [
  'add_to_cart',
  'cancel_order',
  'get_menu',
  'place_order',
  'preview_order',
  'search_restaurants',
  'track_order',
  'view_cart',
];

async function getEvalToken(profile: {
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  city: string;
  budget: number;
}): Promise<string> {
  const res = await fetch(`${BASE_URL}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  if (!res.ok) {
    throw new Error(`POST /api/eval/token failed with HTTP ${res.status}`);
  }
  const body = (await res.json()) as { token?: string };
  if (!body.token) {
    throw new Error('Missing token in /api/eval/token response');
  }
  return body.token;
}

async function connectClient(token?: string): Promise<Client> {
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const transport = new StreamableHTTPClientTransport(MCP_URL, {
    requestInit: { headers },
  });
  const client = new Client({ name: 'twiggy-smoke-test', version: '1.0.0' });
  await client.connect(transport);
  return client;
}

function parseToolPayload(result: Awaited<ReturnType<Client['callTool']>>) {
  const text = (result.content as Array<{ type: string; text?: string }>)[0]?.text ?? '{}';
  return JSON.parse(text) as Record<string, unknown>;
}

async function main() {
  console.log(`Running MCP smoke test against ${MCP_URL.toString()}`);

  // 4. Reject missing token
  const noAuthRes = await fetch(MCP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  if (noAuthRes.status !== 401) {
    throw new Error(`Expected 401 without token, got ${noAuthRes.status}`);
  }
  console.log('✓ Rejected missing bearer token (401)');

  // 5. Reject invalid token
  const badAuthRes = await fetch(MCP_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer invalid-token',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  if (badAuthRes.status !== 401) {
    throw new Error(`Expected 401 with invalid token, got ${badAuthRes.status}`);
  }
  console.log('✓ Rejected invalid bearer token (401)');

  // 6. Obtain two fresh eval tokens (never printed)
  const [tokenA, tokenB] = await Promise.all([
    getEvalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 1000 }),
    getEvalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 1000 }),
  ]);

  const [clientA, clientB] = await Promise.all([connectClient(tokenA), connectClient(tokenB)]);
  console.log('✓ Connected two concurrent MCP clients with eval tokens');

  try {
    // 2 & 3. Tool discovery & exact 8 names
    const toolsList = await clientA.listTools();
    const names = toolsList.tools.map((t) => t.name).sort();
    if (JSON.stringify(names) !== JSON.stringify(EXPECTED_TOOLS)) {
      throw new Error(`Unexpected tool list: ${names.join(', ')}`);
    }
    console.log('✓ Discovered exact 8 MCP tools');

    // 7. search_restaurants
    const searchRes = await clientA.callTool({
      name: 'search_restaurants',
      arguments: { city: 'Bengaluru', vegetarian_only: true },
    });
    if (searchRes.isError) throw new Error('search_restaurants failed');
    console.log('✓ search_restaurants succeeded');

    // 8. get_menu on R001
    const menuRes = await clientA.callTool({
      name: 'get_menu',
      arguments: { restaurant_id: 'R001' },
    });
    if (menuRes.isError) throw new Error('get_menu R001 failed');
    console.log('✓ get_menu(R001) succeeded');

    // 9. add_to_cart D0001
    const addRes = await clientA.callTool({
      name: 'add_to_cart',
      arguments: { dish_id: 'D0001', quantity: 1 },
    });
    if (addRes.isError) throw new Error(`add_to_cart D0001 failed: ${JSON.stringify(addRes)}`);
    console.log('✓ add_to_cart(D0001) succeeded');

    // 10. view_cart isolation check (User B cart must be empty)
    const [cartA, cartB] = await Promise.all([
      clientA.callTool({ name: 'view_cart', arguments: {} }),
      clientB.callTool({ name: 'view_cart', arguments: {} }),
    ]);
    const cartBData = parseToolPayload(cartB) as { cart: { items: unknown[] } };
    if (cartA.isError || cartB.isError || cartBData.cart.items.length !== 0) {
      throw new Error('Per-user cart isolation failed');
    }
    console.log('✓ Per-user cart isolation verified');

    // 11. preview_order
    const previewRes = await clientA.callTool({ name: 'preview_order', arguments: {} });
    if (previewRes.isError) throw new Error('preview_order failed');
    const preview = parseToolPayload(previewRes) as { confirmation_id: string };
    console.log('✓ preview_order succeeded');

    // 15. Invalid confirmation rejection
    const badConfirm = await clientA.callTool({
      name: 'place_order',
      arguments: { confirmation_id: 'not-a-valid-confirmation-id' },
    });
    if (!badConfirm.isError) throw new Error('Expected invalid confirmation to fail');
    console.log('✓ Invalid confirmation rejected');

    // 16. Cross-user confirmation rejection
    const stolenConfirm = await clientB.callTool({
      name: 'place_order',
      arguments: { confirmation_id: preview.confirmation_id },
    });
    if (!stolenConfirm.isError) throw new Error('Expected cross-user confirmation to fail');
    console.log('✓ Cross-user confirmation rejected');

    // 12. place_order
    const placeRes = await clientA.callTool({
      name: 'place_order',
      arguments: { confirmation_id: preview.confirmation_id, high_value_acknowledged: false },
    });
    if (placeRes.isError) throw new Error('place_order failed');
    const placed = parseToolPayload(placeRes) as { order: { id: string; status: string } };
    console.log(`✓ place_order succeeded (status: ${placed.order.status})`);

    // 13. track_order + cross-user rejection
    const trackA = await clientA.callTool({
      name: 'track_order',
      arguments: { order_id: placed.order.id },
    });
    const trackB = await clientB.callTool({
      name: 'track_order',
      arguments: { order_id: placed.order.id },
    });
    if (trackA.isError || !trackB.isError) {
      throw new Error('track_order ownership check failed');
    }
    console.log('✓ track_order and cross-user isolation verified');

    // 14. cancel_order
    const cancelRes = await clientA.callTool({
      name: 'cancel_order',
      arguments: { order_id: placed.order.id },
    });
    if (cancelRes.isError) throw new Error('cancel_order failed');
    console.log('✓ cancel_order succeeded');

    console.log('\nAll 16 MCP smoke checks PASSED.');
  } finally {
    await Promise.all([clientA.close(), clientB.close()]);
  }
}

main().catch((err) => {
  console.error('MCP smoke test FAILED:', err instanceof Error ? err.message : err);
  process.exit(1);
});
