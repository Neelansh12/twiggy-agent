# Twiggy Genie — Phase 1 & Phase 2

Modular food-ordering backend built with Node.js 22+, TypeScript (strict), Express 5, PostgreSQL, Prisma ORM, and Zod.

- **Phase 1**: Monorepo foundation, PostgreSQL schema, dataset validation & idempotent seeding, authentication, profiles, and `POST /api/eval/token`.
- **Phase 2**: Commerce API (restaurant search, menus, cart, checkout preview & confirmation, order placement, lifecycle simulator, tracking, and cancellation).

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for service relationships and security invariants.

## Prerequisites

- Node.js `>= 22.0.0`
- npm `>= 10`
- PostgreSQL 17 (or compatible 14+)

## Setup

```bash
npm install
cp .env.example .env
```

Update `.env` with your PostgreSQL credentials (`DATABASE_URL`, `TEST_DATABASE_URL`) and a `JWT_SECRET` of at least 32 characters.

### Key Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `TRAVEL_SPEED_KMPH` | `24` | Average delivery speed for ETA calculation |
| `ROUTE_DISTANCE_MULTIPLIER` | `1.3` | Multiplier applied to straight-line Haversine distance |
| `ORDER_CONFIRMATION_TTL_SECONDS` | `300` | Confirmation expiry window (5 minutes) |
| `HIGH_VALUE_THRESHOLD_INR` | `2000` | Orders above this subtotal require `highValueAcknowledged: true` |
| `SIMULATOR_ENABLED` | `true` | Enables background DB-backed order simulator |
| `SIMULATOR_STEP_SECONDS` | `30` | Dwell duration between simulated order statuses |
| `SIMULATOR_POLL_INTERVAL_MS` | `5000` | Simulator polling interval |

## Database, Validation & Seeding

```bash
npm run prisma:generate
npm run db:migrate:dev -- --name init
npm run dataset:validate
npm run db:seed
npm run db:verify
```

## Build, Type Check, Lint & Tests

```bash
npm run typecheck
npm run lint
npm run build
npm run test:unit        # dataset + auth + policy unit tests
npm run test:integration # PostgreSQL integration tests (requires TEST_DATABASE_URL)
npm test
```

## API Endpoints

### Phase 1 (Auth, Profile & Evaluation)
- `GET /api/health`
- `POST /api/auth/signup`
- `POST /api/auth/login`
- `GET /api/auth/me` (Bearer JWT)
- `PATCH /api/profile` (Bearer JWT)
- `POST /api/eval/token` (returns exact `{ "token": "<jwt>" }`; fresh user per request)

### Phase 2 (Commerce API — all require Bearer JWT)
- `GET /api/restaurants?city=&cuisine=&veg=&maxPrice=&minRating=&maxEta=&spiceLevel=`
  - City validated against the 6 dataset cities.
  - Uses actual dish prices (not `priceBand`) and dish-level ETA.
  - Excludes incompatible dishes per user diet/allergens; `veg=true` excludes `egg` and `nonveg`.
  - Respects both `isOpen` and `openHours` (supports overnight windows like `22:00-02:00`).
  - Omits untrusted restaurant `description`.
- `GET /api/restaurants/:restaurantId/menu`
  - Returns exact dataset dish attributes plus `eligible` and `ineligibilityReasons`.
- `GET /api/cart`
- `POST /api/cart/items` — `{ "dishId": "D0001", "quantity": 1, "maxTotal": 500, "replaceCart": false }`
- `PATCH /api/cart/items/:itemId` — `{ "quantity": 2, "maxTotal": 500 }`
- `DELETE /api/cart/items/:itemId`
- `POST /api/orders/preview` — generates high-entropy `confirmationId` (stores only SHA-256 digest), binds cart fingerprint, checks availability/diet/allergens/budget, returns `expiresAt` and `highValueAcknowledgementRequired`.
- `POST /api/orders` — `{ "confirmationId": "...", "highValueAcknowledged": false }`
- `GET /api/orders`
- `GET /api/orders/:orderId`
- `POST /api/orders/:orderId/cancel` (allowed only while `PLACED` or `ACCEPTED`)
- `POST /api/orders/:orderId/simulate-step` (development/test only; disabled in `production`)

## ETA & Distance Assumptions

- Distance uses the Haversine formula between restaurant coordinates and the user's delivery coordinates.
- When a user has no saved delivery coordinates (e.g., eval users), the backend computes the deterministic **city-centre fallback** as the arithmetic mean of all seeded restaurants in that city.
- `ETA = prep_minutes + ceil(((haversine_km * ROUTE_DISTANCE_MULTIPLIER) / TRAVEL_SPEED_KMPH) * 60)`.

## Budget & Cart Rules

- Each active cart belongs to one user and one restaurant (`replaceCart: true` explicitly switches restaurants).
- Effective budget cannot exceed `profile.defaultBudget`; a lower `maxTotal` narrows the cap.
- Every cart mutation recalculates totals from PostgreSQL prices and invalidates all outstanding confirmations.

## Order Lifecycle & Simulator

Statuses: `PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED` (or `CANCELLED` before `PREPARING`).

The simulator persists `nextTransitionAt` in PostgreSQL, recovers overdue transitions on restart, and uses atomic conditional `updateMany` statements to prevent duplicate transitions.

## Remote MCP Server (`POST /mcp`) — Phase 3

Twiggy Genie exposes a stateless **Streamable HTTP** remote MCP server using the official MCP TypeScript SDK v2 (`@modelcontextprotocol/server`, `@modelcontextprotocol/express`, `@modelcontextprotocol/client`) and **Zod v4**.

- **Endpoint**: `POST /mcp` (use HTTPS in production)
- **Authentication**: `Authorization: Bearer <token>` (verified with the same HS256 JWT middleware as `/api/*`; accepts tokens from `POST /api/eval/token`)
- **DNS-rebinding protection**: Set `MCP_ALLOWED_HOSTS` (comma-separated hostnames) in production; defaults to `localhost`, `127.0.0.1`, `[::1]` in dev/test.
- **Session methods**: `GET /mcp` and `DELETE /mcp` return `405` (stateless mode).

### Connecting with MCP Inspector

1. Obtain a test bearer token (do not commit or print tokens):
   ```powershell
   curl -X POST http://localhost:3000/api/eval/token `
     -H "Content-Type: application/json" `
     -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":1000}'
   ```
2. Open MCP Inspector:
   - **Transport**: `Streamable HTTP`
   - **URL**: `http://localhost:3000/mcp`
   - **Header**: `Authorization: Bearer <YOUR_TOKEN>`

### Smoke Test

```bash
npm run mcp:smoke
```

### Eight Registered Tools (`snake_case`)

| Tool | Inputs | Description |
| --- | --- | --- |
| `search_restaurants` | `city?`, `cuisine?`, `max_price?`, `min_rating?`, `max_eta?`, `vegetarian_only?`, `spice_level?`, `jain_only?` | Searches restaurants with server-side diet, allergen, price, spice, and ETA filtering. Omits untrusted `description`. |
| `get_menu` | `restaurant_id` | Returns structured dish catalog and per-user `eligible` flags. |
| `add_to_cart` | `dish_id`, `quantity`, `max_total?`, `replace_cart?` | Adds a compatible dish with server-side pricing and budget checks. |
| `view_cart` | *(none)* | Returns active cart, subtotal, `effectiveBudgetLimit`, and `remaining_budget`. |
| `preview_order` | *(none)* | Revalidates cart and returns `confirmation_id`, ETA, `expires_at`, and `high_value_acknowledgement_required`. |
| `place_order` | `confirmation_id`, `high_value_acknowledged?` | Places order atomically using valid, unexpired, single-use confirmation ID. |
| `track_order` | `order_id` | Returns persisted order details and lifecycle status (owner only). |
| `cancel_order` | `order_id` | Cancels order if still `PLACED` or `ACCEPTED` (owner only). |

Tool failures return MCP `isError: true` with JSON `{ "error": { "code", "message", "details?" } }`.

## Error Codes

- `400` — malformed input / validation error / invalid confirmation ID
- `401` — unauthenticated or invalid/expired JWT
- `403` — forbidden cross-user access
- `404` — missing resource
- `409` — state or business conflict (closed restaurant, cross-restaurant cart, expired/reused/modified confirmation, non-cancellable order)
- `422` — validly structured request rejected by policy (incompatible diet, allergen conflict, budget exceeded, missing high-value acknowledgement)

## Genie Agent (`POST /api/genie/chat`) — Phase 4

- **Authentication**: Bearer JWT; the same verified token is forwarded only to the MCP client.
- **Conversation input**: `{ "conversationId": "<optional>", "message": "<text>" }`
- **History**: `GET /api/genie/conversations/:conversationId`
- **Gemini**: Uses the official `@google/genai` Interactions API for tool calling.
- **MCP**: Discovers the exact eight MCP tools and executes calls through the official Streamable HTTP MCP client.
- **Safety**: The application, not Gemini, gates cart preview and order confirmation. Cart changes invalidate pending previews and approvals.
- **High-value orders**: Orders above `HIGH_VALUE_THRESHOLD_INR` require a separate high-value approval followed by a final explicit order confirmation.

Configure these variables locally (never commit them):

```text
GEMINI_API_KEY=
GEMINI_MODEL=
MCP_BASE_URL=http://localhost:3000
AGENT_MAX_TOOL_ROUNDS=8
AGENT_TIMEOUT_MS=30000
```

## Web Application (`apps/web`) — Phase 5

Start the backend and web app in separate terminals:

```bash
npm run dev
npm run dev:web
```

Open `http://localhost:5173`. The web app uses the existing authenticated API and keeps access tokens in memory, so a page reload requires logging in again. Local development can omit `VITE_API_URL`; production builds must set it to the API origin. Never use a Vite environment variable for Gemini or MCP secrets.

The application includes login/signup, profile settings, PostgreSQL-backed conversation history, JSON and batch-framed SSE Genie chat responses, live MCP tool traces, authenticated cart controls, explicit order confirmation, high-value acknowledgement, order polling, and cancellation. SSE events are emitted after the agent finishes; assistant text is not streamed token-by-token.

## Backend Deployment (Render Free)

The root [render.yaml](./render.yaml) defines the API as a Render Node web service on the Free plan. The existing API origin is `https://twiggy-genie-api-neelansh12.onrender.com`. Set its `DATABASE_URL` to the pooled Neon `production` branch; never use the temporary `auth-test` branch for the public service. The Render environment value could not be independently inspected during the latest audit.

1. Use the existing Render service for the `Neelansh12/twiggy-agent` repository on `main`; avoid creating a duplicate service.
2. Supply `DATABASE_URL` using the pooled connection string for the Neon `production` branch and `GEMINI_API_KEY` using a server-side secret. Render generates `JWT_SECRET`.
3. Verify `/api/health` at `https://twiggy-genie-api-neelansh12.onrender.com`; the endpoint currently returns JSON 200.
4. Set Vercel production `VITE_API_URL` to the Render API origin and redeploy. This variable is currently configured for `https://twiggy-agent12.vercel.app`.

`GEMINI_API_KEY` is needed for Genie chat only; it does not control signup, login, password hashing, or JWT issuance.

The Render Free web service can sleep after 15 minutes without inbound traffic and may take about a minute to wake. Render documents Free instances as suitable for testing and hobby projects, not production workloads.
