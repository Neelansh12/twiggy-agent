# Security Review

## Authentication and identity

- HS256 JWTs are verified by one shared authentication middleware for REST and MCP.
- Missing, malformed, invalid, and expired bearer tokens are rejected.
- Access tokens are held in frontend memory only.
- Evaluation tokens create fresh database users and profiles.
- Passwords are hashed; API keys and bearer tokens are never persisted or logged.

## Isolation

- Commerce services derive ownership from the verified `req.user.id`.
- MCP tool arguments cannot supply a user ID.
- Cart, confirmation, order, cancellation, conversation, and profile operations enforce ownership.
- Stateless MCP server instances are created for each request and are bound to one verified user.

## Confirmation and ordering

- Preview IDs contain 256 bits of cryptographic randomness and store only a SHA-256 digest.
- Confirmations are user- and cart-bound, expire, and are consumed in a serializable PostgreSQL transaction.
- Cart fingerprints include the restaurant, effective budget, dish IDs, quantities, and prices.
- Cart modifications invalidate outstanding confirmations.
- High-value orders require both backend acknowledgement and separate application-level confirmation gates.
- Gemini function calls cannot place an order directly; model-initiated `place_order` calls are rejected unless a deterministic confirmation workflow allows placement.

## Commerce policy

- Diet, Jain, egg/non-vegetarian, allergen, availability, restaurant, and budget rules are enforced in shared commerce services.
- Restaurant descriptions are omitted from REST/MCP responses and never passed to the agent prompt.
- MCP tool names and argument schemas originate from the MCP server.

## Transport and application security

- Helmet is enabled.
- CORS has no wildcard credentialed origin; configured origins are allowlisted.
- JSON request size is bounded.
- Zod validates request bodies and MCP tool schemas.
- MCP Host/DNS-rebinding validation is enabled in production and localhost validation is used in development/test.
- Streamable HTTP is stateless and exposes only `POST /mcp`; `GET` and `DELETE` return `405`.
- API errors do not include stack traces to clients.

## Dependency review

`npm audit --omit=dev` reported four high-severity transitive findings in Prisma tooling:

- `@prisma/config`
- `deepmerge-ts`
- `effect`
- `prisma`

No critical runtime vulnerability was reported. The finding is part of a major Prisma dependency chain; no blind major upgrade was applied during this verification phase.

## Verified limitations

- The production database and Gemini key were not configured in this workspace, so real 40-intent and live backend smoke execution could not be claimed.
- Integration tests require `TEST_DATABASE_URL` and remain environment-gated.
- A real browser E2E run could not be claimed without a running configured backend and frontend.
