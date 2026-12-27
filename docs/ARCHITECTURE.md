# Twiggy Genie — Architecture (Phase 3)

## Overview

Twiggy Genie uses a single modular Express + TypeScript backend backed by PostgreSQL and Prisma ORM. Both the REST API (`/api/*`) and the remote MCP server (`POST /mcp`) delegate to the exact same domain services and policy layer — zero duplicated commerce business logic.

```mermaid
flowchart LR
  RestClient["REST Client"] --> AuthMW["JWT Auth Middleware"]
  McpClient["MCP Client / Inspector / Future Genie Agent"] --> HostMW["Host Header Validation"]
  HostMW --> AuthMW
  AuthMW --> ApiRouter["Express REST Controllers (/api)"]
  AuthMW --> McpServer["Stateless Per-Request McpServer (/mcp)"]
  ApiRouter --> Services["Shared Commerce Services\n(Restaurants, Menus, Cart, Checkout, Orders)"]
  McpServer --> Services
  Services --> Policies["Shared Policies\n(eta, hours/IST, dietary, budget, confirmation, location)"]
  Simulator["OrderSimulatorService"] --> DB[(PostgreSQL)]
  Services --> DB
```

## Phase 3 MCP Request & Isolation Flow

1. Client sends `POST /mcp` with `Authorization: Bearer <jwt>` (same HS256 JWT issued by `/api/auth/login`, `/api/auth/signup`, or `/api/eval/token`).
2. `hostHeaderValidation` / `localhostHostValidation` rejects unauthorized `Host` headers (`403`) for DNS-rebinding protection.
3. `createAuthMiddleware(env.JWT_SECRET)` verifies the bearer token and populates `req.user` (`401` if missing, malformed, or expired). Tokens are never logged.
4. A **fresh** stateless `McpServer` + `WebStandardStreamableHTTPServerTransport` (`sessionIdGenerator: undefined`) is instantiated per request and bound strictly to `McpExecutionContext { user: req.user, services }`.
5. Each of the 8 registered tools calls the underlying commerce service with the verified `context.user.id` — never accepting `user_id`, price, subtotal, or order status from tool arguments.
6. Service errors (`AppError` / `ZodError`) are returned as structured MCP errors (`isError: true`) without leaking stack traces or secrets.
7. Transport and server are closed cleanly in `finally`.

## Security Invariants

- **Untrusted restaurant data**: `description` is never returned by REST or MCP endpoints.
- **No global mutable user state**: Every MCP request builds an isolated `McpServer` bound to one verified user.
- **No wildcard credentialed CORS**: `app.ts` strips `*` from `CORS_ORIGIN`.
- **Single-use confirmations**: Only a SHA-256 digest of the 256-bit confirmation ID is stored. `place_order` consumes it atomically inside a `Serializable` PostgreSQL transaction.
- **One active cart per user**: Enforced by PostgreSQL partial unique index `carts_one_active_per_user_idx` plus bounded `P2034`/`P2002` retries.
- **IST operating hours**: Evaluated explicitly in `Asia/Kolkata` via `Intl.DateTimeFormat`.
