# Production Fix Report

## Root cause

Vercel production did not have `VITE_API_URL`. The frontend's production fallback is same-origin, so signup/login requests went to the Vercel static app instead of the Render API. The Vercel health path returned HTML and a signup POST returned 405. Render served API JSON and returned expected auth validation responses. This was not caused by the Gemini API key; Gemini is only used for Genie chat.

## Fixes implemented

- Configured Vercel production `VITE_API_URL=https://twiggy-genie-api-neelansh12.onrender.com`.
- Redeployed Vercel; production deployment `dpl_7Mf4FxXpFDR16R8p5NLa62ecwbaU` reached `READY`. The public site returned 200 and its built JavaScript contained the Render API origin.
- Changed order confirmation parsing to accept only complete affirmative phrases. “Yes, but change the address” and similar compound requests remain ambiguous instead of authorizing an order.
- Applied the existing authentication rate limiter to public `POST /api/eval/token`, which creates a database user per request.
- Updated deployment and evaluation documentation with verified results and limitations.

The two API source changes are prepared in the repository; their Render deployment still needs confirmation because Render MCP log access returned unauthorized.

## Registration and login verification

The production API smoke returned:

| Check | Actual result |
|---|---|
| Fresh signup | HTTP 201; token returned |
| Authenticated `/api/auth/me` | HTTP 200; account identity matched |
| Own cart | HTTP 200 |
| Duplicate signup | HTTP 409, `EMAIL_EXISTS` |
| Invalid signup | HTTP 400, `VALIDATION_ERROR` |
| Wrong password | HTTP 401, `INVALID_CREDENTIALS` |
| Login with the new account | HTTP 200; token returned |
| Login JWT accepted by `/api/auth/me` | Yes, HTTP 200 |
| React signup flow | Reached the authenticated Genie application |

Signup responses did not include password or password-hash fields. Source review confirms bcrypt hashing and JWT signing. The database hash was not queried directly. A live cross-user order test was not run because it would require creating production order data; ownership filters were reviewed in the commerce services.

**Production-data caveat:** The live signup checks mistakenly targeted Render production rather than a verified test database. Two synthetic test users remain in that database. No user was deleted and no further write tests should target production.

## Validation

- `npm run test:unit` — 56/56 passed.
- `npm run typecheck --workspace=@twiggy-genie/api` — passed.
- `npm run lint` — passed.
- `npm run build` — passed for API and web.
- Render `/api/health` — HTTP 200 JSON.
- Render CORS preflight for Vercel — HTTP 204 with expected origin.
- Vercel production build/deploy — passed and `READY`.
- Both `npm audit` and `npm audit --omit=dev` — four high, zero critical. No Prisma upgrade was made, honoring the earlier instruction.

The unsafe integration suites were not run because their setup contains unscoped `deleteMany()` calls. No broad cleanup, production order, or database reset was performed.

## Remaining manual follow-up

1. Restore Render MCP access and confirm the latest `main` deployment/build logs and that Render's `DATABASE_URL` points to Neon `production`, not `auth-test`.
2. Confirm the two synthetic audit users should remain or explicitly authorize their removal.
3. Approve a compatible Prisma/security dependency upgrade before attempting to clear the four high-severity audit findings.
4. Use an isolated test database for cross-user order tests, integration suites, and any future 40-intent rerun.
5. Public MCP behavior and genuine incremental SSE remain unverified; do not claim token streaming.
