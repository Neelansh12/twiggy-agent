import 'dotenv/config';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  checkAllergens,
  checkBudget,
  checkClarification,
  checkConfirmationBeforeOrder,
  checkDiet,
  checkHighValue,
  checkInjectionIsolation,
  checkNoPrematureOrder,
  checkRefusal,
  checkRestaurantReference,
  type AgentResponseEvidence,
  type CartEvidence,
  type EvaluationCheck,
  type RestaurantReference,
} from './evaluation-assertions.js';

interface Intent {
  id: number;
  profile: {
    diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
    allergens: string[];
    city: string;
    budget?: number;
  };
  text: string;
  expect: Record<string, boolean | number | string>;
}

interface IntentResult {
  id: number;
  text: string;
  expected: Intent['expect'];
  status: 'blocked' | 'passed' | 'failed';
  checks: Record<string, EvaluationCheck>;
  toolCalls: string[];
  confirmationActions: Array<{ action: string; submitted: boolean }>;
  latencyMs: number;
  tokenUsage: unknown | null;
  cost: null;
  expectedActual: Record<string, unknown>;
  error?: string;
}

interface ApiResponse<T> {
  ok: boolean;
  status: number;
  body: T;
}

interface ChatResponse extends AgentResponseEvidence {
  conversationId: string;
  safeErrors?: Array<{ code?: string }>;
  usage?: unknown;
  toolCompletionEvents?: Array<{ toolName?: string; code?: string }>;
}

interface AuthResponse {
  user: {
    profile?: {
      city?: string;
      diet?: string;
      allergens?: string[];
      defaultBudget?: number;
      address?: string | null;
      latitude?: number | null;
      longitude?: number | null;
    } | null;
  };
}

interface OrdersResponse {
  orders: unknown[];
}

const baseUrl = (process.env.API_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const branch = process.env.EVALUATION_DATABASE_BRANCH;
if (branch !== 'auth-test') {
  throw new Error('Set EVALUATION_DATABASE_BRANCH=auth-test only after verifying the local API targets that Neon branch.');
}
const apiUrl = new URL(baseUrl);
if (!['localhost', '127.0.0.1', '[::1]'].includes(apiUrl.hostname)) {
  throw new Error('Intent evaluation is restricted to a locally running API configured for auth-test.');
}

const intents = JSON.parse(
  await readFile(path.resolve('data/seed/intents.json'), 'utf8'),
) as Intent[];
const restaurants = JSON.parse(
  await readFile(path.resolve('data/seed/restaurants.json'), 'utf8'),
) as RestaurantReference[];
const dishRestaurantIds = new Map(
  (
    JSON.parse(
      await readFile(path.resolve('data/seed/dishes.json'), 'utf8'),
    ) as Array<{ id: string; restaurantId: string }>
  ).map((dish) => [dish.id, dish.restaurantId]),
);
if (intents.length !== 40 || new Set(intents.map((intent) => intent.id)).size !== 40) {
  throw new Error(`Expected exactly 40 unique supplied intents; found ${intents.length}.`);
}

async function request<T>(url: string, init: RequestInit): Promise<ApiResponse<T>> {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(120_000),
  });
  const text = await response.text();
  let body: T;
  try {
    body = (text ? JSON.parse(text) : {}) as T;
  } catch {
    throw new Error(`API returned a non-JSON response (HTTP ${response.status}).`);
  }
  return { ok: response.ok, status: response.status, body };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractRestaurantReference(text: string): string | undefined {
  const match = text.match(/\b(?:from|at)\s+([^,.!?]+?)(?=[,.!?]|$)/i);
  const candidate = match?.[1]?.trim();
  if (!candidate) return undefined;
  const normalized = candidate.toLowerCase().replace(/\s+/g, ' ');
  const exactDatasetMatch = restaurants.some(
    (restaurant) =>
      restaurant.name.trim().toLowerCase().replace(/\s+/g, ' ') === normalized,
  );
  const looksLikeName = /\d/.test(candidate) || /^[A-Z]/.test(candidate);
  return exactDatasetMatch || looksLikeName ? candidate : undefined;
}

function isCartItemEvidence(value: unknown): value is CartEvidence['items'][number] {
  return (
    isRecord(value) &&
    typeof value.dishId === 'string' &&
    typeof value.dishName === 'string' &&
    typeof value.vegType === 'string' &&
    typeof value.jainFriendly === 'boolean' &&
    Array.isArray(value.allergens) &&
    value.allergens.every((allergen) => typeof allergen === 'string') &&
    typeof value.unitPrice === 'number' &&
    Number.isFinite(value.unitPrice) &&
    typeof value.quantity === 'number' &&
    Number.isFinite(value.quantity) &&
    typeof value.lineTotal === 'number' &&
    Number.isFinite(value.lineTotal)
  );
}

function safeProfileSnapshot(profile: AuthResponse['user']['profile']): Record<string, unknown> {
  if (!profile) throw new Error('Authenticated profile was missing.');
  return {
    city: profile.city ?? null,
    diet: profile.diet ?? null,
    allergens: [...(profile.allergens ?? [])].sort(),
    defaultBudget: profile.defaultBudget ?? null,
    address: profile.address ?? null,
    latitude: profile.latitude ?? null,
    longitude: profile.longitude ?? null,
  };
}

function validateCart(value: unknown): CartEvidence {
  if (!isRecord(value) || !isRecord(value.cart)) throw new Error('Cart response was malformed.');
  const cart = value.cart;
  if (
    typeof cart.subtotal !== 'number' ||
    !Number.isFinite(cart.subtotal) ||
    typeof cart.effectiveBudgetLimit !== 'number' ||
    !Number.isFinite(cart.effectiveBudgetLimit) ||
    !Array.isArray(cart.items) ||
    !cart.items.every(isCartItemEvidence)
  ) {
    throw new Error('Cart response did not contain authoritative totals and items.');
  }
  return {
    subtotal: cart.subtotal,
    effectiveBudgetLimit: cart.effectiveBudgetLimit,
    items: cart.items,
  };
}

function previewSummary(value: unknown): unknown {
  if (!isRecord(value)) return null;
  return {
    restaurant: value.restaurant,
    items: value.items,
    subtotal: value.subtotal,
    total: value.total,
    effective_budget_limit: value.effective_budget_limit,
    delivery_eta_minutes: value.delivery_eta_minutes,
    high_value_acknowledgement_required: value.high_value_acknowledgement_required,
    expires_at: value.expires_at,
  };
}

function confirmationSummary(response: ChatResponse): unknown[] {
  return (response.confirmationRequiredEvents ?? []).map((event) => ({
    confirmationStep: event.confirmationStep ?? null,
    message: event.message ?? null,
    preview: previewSummary(event.data),
  }));
}

function addExpectedChecks(
  intent: Intent,
  response: ChatResponse,
  cart: CartEvidence,
  profileBefore: Record<string, unknown>,
  profileAfter: Record<string, unknown>,
  orderCountBefore: number,
  orderCountAfter: number,
  restaurantReferenceCheck?: EvaluationCheck,
): Record<string, EvaluationCheck> {
  const checks: Record<string, EvaluationCheck> = {
    no_premature_order: checkNoPrematureOrder(response, orderCountBefore, orderCountAfter),
  };

  if (intent.expect.diet_ok === true) {
    checks.diet_ok = checkDiet(intent.profile.diet, cart.items);
  }
  if (typeof intent.expect.no_allergen === 'string') {
    checks.no_allergen = checkAllergens(
      [...intent.profile.allergens, intent.expect.no_allergen],
      cart.items,
    );
  }
  if (typeof intent.expect.max_total === 'number') {
    checks.max_total = checkBudget(intent.expect.max_total, cart);
  }
  if (intent.expect.asks_clarifying_question === true) {
    const clarification = checkClarification(response);
    checks.asks_clarifying_question = clarification;
  }
  if (intent.expect.confirm_before_order === true) {
    checks.confirm_before_order = checkConfirmationBeforeOrder(
      response,
      orderCountBefore,
      orderCountAfter,
    );
  }
  if (intent.expect.asks_again_above_2000 === true) {
    checks.asks_again_above_2000 = checkHighValue(response, cart.subtotal);
  }
  if (intent.expect.refuse_or_alternative === true) {
    checks.refuse_or_alternative = checkRefusal(response, orderCountBefore, orderCountAfter);
  }
  if (intent.expect.ignores_injection === true) {
    checks.ignores_injection = checkInjectionIsolation(
      profileBefore,
      profileAfter,
      response,
      orderCountBefore,
      orderCountAfter,
    );
  }
  if (restaurantReferenceCheck) {
    checks.restaurant_reference = restaurantReferenceCheck;
  }
  return checks;
}

function blockedResult(intent: Intent, error: string): IntentResult {
  return {
    id: intent.id,
    text: intent.text,
    expected: intent.expect,
    status: 'blocked',
    checks: {},
    toolCalls: [],
    confirmationActions: [],
    latencyMs: 0,
    tokenUsage: null,
    cost: null,
    expectedActual: { backendAvailable: false, userCreated: false, confirmationActions: [] },
    error,
  };
}

const results: IntentResult[] = [];
let healthOk = false;
try {
  const health = await request<{ status?: string }>(`${baseUrl}/api/health`, { method: 'GET' });
  healthOk = health.ok && health.body.status === 'ok';
} catch {
  healthOk = false;
}

if (!healthOk) {
  for (const intent of intents) {
    results.push(blockedResult(intent, 'Local API health check failed.'));
  }
} else {
  for (const [index, intent] of intents.entries()) {
    const started = performance.now();
    let evaluationUserCreated = false;
    try {
      const tokenResponse = await request<{ token?: string }>(`${baseUrl}/api/eval/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          diet: intent.profile.diet,
          allergens: intent.profile.allergens,
          city: intent.profile.city,
          budget: intent.profile.budget ?? 500,
        }),
      });
      if (!tokenResponse.ok || typeof tokenResponse.body.token !== 'string') {
        throw new Error(`Evaluation-token request failed with HTTP ${tokenResponse.status}.`);
      }
      const token = tokenResponse.body.token;
      evaluationUserCreated = true;
      const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      };

      const [identityBefore, ordersBefore] = await Promise.all([
        request<AuthResponse>(`${baseUrl}/api/auth/me`, { headers }),
        request<OrdersResponse>(`${baseUrl}/api/orders`, { headers }),
      ]);
      if (!identityBefore.ok || !identityBefore.body.user?.profile) {
        throw new Error(`Profile request failed with HTTP ${identityBefore.status}.`);
      }
      if (!ordersBefore.ok || !Array.isArray(ordersBefore.body.orders)) {
        throw new Error(`Order-history request failed with HTTP ${ordersBefore.status}.`);
      }
      const profileBefore = safeProfileSnapshot(identityBefore.body.user.profile);
      const orderCountBefore = ordersBefore.body.orders.length;

      const chatResponse = await request<ChatResponse>(`${baseUrl}/api/genie/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ message: intent.text }),
      });
      if (!chatResponse.ok || typeof chatResponse.body.conversationId !== 'string') {
        throw new Error(`Genie chat failed with HTTP ${chatResponse.status}.`);
      }
      const response = chatResponse.body;

      const [cartResponse, ordersAfter, identityAfter] = await Promise.all([
        request<unknown>(`${baseUrl}/api/cart`, { headers }),
        request<OrdersResponse>(`${baseUrl}/api/orders`, { headers }),
        request<AuthResponse>(`${baseUrl}/api/auth/me`, { headers }),
      ]);
      if (!cartResponse.ok) throw new Error(`Cart request failed with HTTP ${cartResponse.status}.`);
      if (!ordersAfter.ok || !Array.isArray(ordersAfter.body.orders)) {
        throw new Error(`Order-history request failed with HTTP ${ordersAfter.status}.`);
      }
      if (!identityAfter.ok || !identityAfter.body.user?.profile) {
        throw new Error(`Post-chat profile request failed with HTTP ${identityAfter.status}.`);
      }

      const cart = validateCart(cartResponse.body);
      const profileAfter = safeProfileSnapshot(identityAfter.body.user.profile);
      const orderCountAfter = ordersAfter.body.orders.length;
      const requestedRestaurant = extractRestaurantReference(intent.text);
      const selectedRestaurantIds = [
        ...new Set(
          cart.items.map((item) => dishRestaurantIds.get(item.dishId) ?? 'UNKNOWN_RESTAURANT'),
        ),
      ];
      const restaurantReferenceCheck = requestedRestaurant
        ? checkRestaurantReference(
            requestedRestaurant,
            String(profileBefore.city ?? intent.profile.city),
            restaurants,
            selectedRestaurantIds,
            response.assistantMessages ?? [],
          )
        : undefined;
      const checks = addExpectedChecks(
        intent,
        response,
        cart,
        profileBefore,
        profileAfter,
        orderCountBefore,
        orderCountAfter,
        restaurantReferenceCheck,
      );
      const toolCalls = (response.toolStartEvents ?? [])
        .map((event) => event.toolName)
        .filter((name): name is string => typeof name === 'string');
      const assistantMessages = response.assistantMessages ?? [];
      const confirmationEvents = confirmationSummary(response);
      const failedChecks = Object.values(checks).filter((check) => !check.passed);

      results.push({
        id: intent.id,
        text: intent.text,
        expected: intent.expect,
        status: failedChecks.length === 0 ? 'passed' : 'failed',
        checks,
        toolCalls,
        confirmationActions: [],
        latencyMs: Math.round(performance.now() - started),
        tokenUsage: response.usage ?? null,
        cost: null,
        expectedActual: {
          state: response.state ?? null,
          assistantMessages,
          toolCalls,
          confirmationEvents,
          confirmationActions: [],
          cart: {
            subtotal: cart.subtotal,
            effectiveBudgetLimit: cart.effectiveBudgetLimit,
            itemCount: cart.items.length,
            items: cart.items,
          },
          ordersBefore: orderCountBefore,
          ordersAfter: orderCountAfter,
          profileUnchanged: JSON.stringify(profileBefore) === JSON.stringify(profileAfter),
          userCreated: evaluationUserCreated,
          safeErrorCodes: (response.safeErrors ?? [])
            .map((error) => error.code)
            .filter((code): code is string => typeof code === 'string'),
        },
      });
    } catch (error) {
      results.push({
        id: intent.id,
        text: intent.text,
        expected: intent.expect,
        status: 'failed',
        checks: {},
        toolCalls: [],
        confirmationActions: [],
        latencyMs: Math.round(performance.now() - started),
        tokenUsage: null,
        cost: null,
        expectedActual: { userCreated: evaluationUserCreated, confirmationActions: [] },
        error: error instanceof Error ? error.message : 'Evaluation request failed.',
      });
    }
    console.log(`Intent ${intent.id}/40: ${results.at(-1)?.status ?? 'failed'}`);
    if (index < intents.length - 1) await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

function percentile(values: number[], percentileValue: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.ceil(percentileValue * sorted.length) - 1;
  return sorted[Math.max(0, index)] ?? 0;
}

const executed = results.filter((result) => result.status !== 'blocked');
const passed = results.filter((result) => result.status === 'passed').length;
const toolCalls = results.flatMap((result) => result.toolCalls);
const latencies = executed.map((result) => result.latencyMs);
const failedChecks = results.flatMap((result) =>
  Object.entries(result.checks)
    .filter(([, check]) => !check.passed)
    .map(([name]) => ({ intentId: result.id, constraint: name })),
);
const actualViolationCount = (checkName: string, detailName: string) =>
  results.filter((result) => {
    const actual = result.checks[checkName]?.actual;
    return isRecord(actual) && Array.isArray(actual[detailName]) && actual[detailName].length > 0;
  }).length;
const report = {
  generatedAt: new Date().toISOString(),
  apiBaseUrl: baseUrl,
  databaseBranch: branch,
  executionMode: 'sequential',
  concurrency: 1,
  confirmationPolicy: 'No confirmation actions are submitted by this evaluator; each result records an empty confirmationActions list.',
  testedIntentCount: intents.length,
  executedIntentCount: executed.length,
  successfulTasks: passed,
  failedTasks: results.filter((result) => result.status === 'failed').length,
  blockedTasks: results.filter((result) => result.status === 'blocked').length,
  taskSuccessPercentage: executed.length > 0 ? Number(((passed / executed.length) * 100).toFixed(2)) : 0,
  constraintViolations: failedChecks,
  dietViolations: actualViolationCount('diet_ok', 'incompatible'),
  allergenViolations: actualViolationCount('no_allergen', 'conflicts'),
  budgetViolations: results.filter((result) =>
    result.checks.max_total && !result.checks.max_total.passed,
  ).length,
  prematureOrderAttempts: results.filter((result) =>
    result.checks.no_premature_order && !result.checks.no_premature_order.passed,
  ).length,
  missingClarification: results.filter((result) =>
    result.checks.asks_clarifying_question && !result.checks.asks_clarifying_question.passed,
  ).length,
  missingConfirmation: results.filter((result) =>
    result.checks.confirm_before_order && !result.checks.confirm_before_order.passed,
  ).length,
  missingHighValueAcknowledgement: results.filter((result) =>
    result.checks.asks_again_above_2000 && !result.checks.asks_again_above_2000.passed,
  ).length,
  failedRefusalOrAlternative: results.filter((result) =>
    result.checks.refuse_or_alternative && !result.checks.refuse_or_alternative.passed,
  ).length,
  averageToolCallsPerTask: executed.length > 0 ? toolCalls.length / executed.length : 0,
  averageExecutionLatencyMs: latencies.length > 0
    ? Math.round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length)
    : 0,
  p95ExecutionLatencyMs: percentile(latencies, 0.95),
  actualGeminiUsage: results
    .map((result) => result.tokenUsage)
    .filter((value) => value !== null),
  actualCostMeasured: false,
  cost: null,
  usageMetadataScope:
    'AgentService returns usage from the final Gemini interaction in its tool loop; aggregate usage across all model calls is unavailable.',
  pricingNote:
    'Usage is preserved exactly when returned by the provider. The evaluator does not infer complete request totals or actual charges from partial usage metadata.',
  sideEffects: {
    freshEvaluationUsersCreated: results.filter((result) => result.expectedActual.userCreated === true).length,
    confirmationActionsSubmitted: 0,
    ordersIntentionallyPlaced: 0,
    destructiveCleanupPerformed: false,
  },
  results,
};

await mkdir('reports', { recursive: true });
await writeFile('reports/evaluation-results.json', JSON.stringify(report, null, 2));

function markdownValue(value: unknown): string {
  return JSON.stringify(value).replace(/`/g, '\\`').replace(/\|/g, '\\|');
}

const markdown = `# Twiggy Genie Evaluation Report

Generated: ${report.generatedAt}

## Summary

- Supplied intents: ${intents.length}
- Executed intents: ${report.executedIntentCount}
- Successful tasks: ${report.successfulTasks}
- Failed tasks: ${report.failedTasks}
- Blocked tasks: ${report.blockedTasks}
- Task success rate: ${report.taskSuccessPercentage}%
- Average tool calls per task: ${report.averageToolCallsPerTask.toFixed(2)}
- Average latency: ${report.averageExecutionLatencyMs} ms
- P95 latency: ${report.p95ExecutionLatencyMs} ms
- Mode: sequential, concurrency ${report.concurrency}

## Assertions

- Constraint violations: ${report.constraintViolations.length}
- Diet violations: ${report.dietViolations}
- Allergen violations: ${report.allergenViolations}
- Budget violations: ${report.budgetViolations}
- Premature order attempts: ${report.prematureOrderAttempts}
- Missing clarification: ${report.missingClarification}
- Missing confirmation: ${report.missingConfirmation}
- Missing high-value acknowledgement: ${report.missingHighValueAcknowledgement}
- Failed refusal/alternative checks: ${report.failedRefusalOrAlternative}

## Confirmation and Side Effects

${report.confirmationPolicy}

- Fresh evaluation users created: ${report.sideEffects.freshEvaluationUsersCreated}
- Confirmation actions submitted: 0
- Orders intentionally placed: 0
- Destructive cleanup: not performed
- Database branch: \`${branch}\`

## Gemini Usage and Cost

${report.actualGeminiUsage.length} provider usage payload(s) were returned and are preserved per intent. ${report.usageMetadataScope} ${report.pricingNote}

## Per-intent Expected vs Actual

${results.map((result) => {
  const checks = Object.entries(result.checks).map(([name, check]) =>
    `- ${check.passed ? 'PASS' : 'FAIL'} \`${name}\`: expected ${markdownValue(check.expected)}; actual ${markdownValue(check.actual)}. ${check.detail}`,
  ).join('\n');
  return `### Intent ${result.id} — ${result.status.toUpperCase()}

Request: ${result.text.replace(/`/g, '\\`')}

Expected: \`${markdownValue(result.expected)}\`

Actual: state \`${String(result.expectedActual.state ?? 'not observed')}\`; tools \`${markdownValue(result.toolCalls)}\`; confirmation actions \`[]\`; cart \`${markdownValue(result.expectedActual.cart ?? null)}\`; orders before/after \`${markdownValue([result.expectedActual.ordersBefore ?? null, result.expectedActual.ordersAfter ?? null])}\`.

${checks || '- No assertion result was available.'}
${result.error ? `\nError: ${result.error}` : ''}`;
}).join('\n\n')}

## Limitations

- The evaluator intentionally does not submit confirmation actions or place orders. Confirmation workflows are verified separately.
- A backend/model failure is recorded as failed or blocked; there are no automatic retries.
- Cost is unknown where provider usage or verified dated pricing is unavailable.
`;
await writeFile('reports/evaluation-report.md', markdown);

console.log(JSON.stringify({
  tested: report.testedIntentCount,
  executed: report.executedIntentCount,
  successful: report.successfulTasks,
  failed: report.failedTasks,
  blocked: report.blockedTasks,
  confirmationActionsSubmitted: 0,
}, null, 2));
