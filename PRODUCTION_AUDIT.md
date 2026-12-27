# Twiggy Genie Production Audit

## Initial findings

This audit separates verified evidence from checks that remain blocked. No production database reset or broad cleanup was performed. Render log access was unavailable because the Render MCP server returned unauthorized.

### P0 — Production signup/login requests are sent to Vercel, not the API

- Vercel's production environment has no environment variables configured (`vercel env ls production --format json` returned an empty list).
- `apps/web/src/services/api.ts` defaults to a same-origin API URL in production when `VITE_API_URL` is unset.
- The deployed Vercel `/api/health` request returned HTML, and a signup POST returned 405. Vercel serves the web application; it is not the Express API.
- The Render API health route returned JSON 200. An invalid login returned the expected 401 response, and malformed signup returned a validation 400. This establishes that the Render auth route and a database-backed login lookup respond; it does not establish which Neon branch Render uses.
- CORS preflight from the Vercel origin returned 204 with the expected origin and headers.

**Root cause:** missing production `VITE_API_URL`, not a Gemini API key failure. The frontend was calling its own Vercel origin, where the API routes do not exist.

**Remediation:** resolved by setting Vercel production `VITE_API_URL` to the Render API origin and deploying production build `dpl_7Mf4FxXpFDR16R8p5NLa62ecwbaU`. Follow-up API and browser smoke tests are recorded below.

### P1 — Compound affirmative text can satisfy the order-confirmation parser

`ConfirmationService.parse` accepts affirmative prefixes such as `yes, ` and `confirm, ` without requiring the rest of the message to be an affirmative confirmation. For example, “Yes, but change the address” is classified as positive. In a pending confirmation state, that outcome reaches the order execution path rather than preserving the preview for clarification.

This was a concrete regression in the otherwise verified confirmation flow. Positive parsing now requires a complete, unambiguous phrase; regression tests cover affirmative messages that include changes. The checkout service's expiring, fingerprint-bound, single-use confirmation checks remain intact.

### P1 — Evaluation-token route allows unbounded account creation

`POST /api/eval/token` is unauthenticated, creates a new database user on each valid request, and is explicitly excluded from the shared authentication rate limiter. The generated identity is isolated from ordinary users, but public unlimited account creation exposes the database and bcrypt work to resource-exhaustion abuse.

The endpoint contract is preserved and the existing authentication rate limiter is now applied in source. Confirm the API redeploy before treating this mitigation as live; do not disable the route without reviewing the evaluation contract.

### P1 — Dependency audit reports four high-severity advisories

Both `npm audit` and `npm audit --omit=dev` report four high-severity issues: `prisma`, `@prisma/config`, `deepmerge-ts`, and `effect`; no critical issues were reported. The installed Prisma version is 6.19.3. The previously supplied instruction not to upgrade Prisma is being respected, so dependency remediation is not included here; this remains an explicit security follow-up requiring approval to update Prisma and revalidate the deployed build.

### P1 — Integration test setup can erase the target database

The auth, commerce, and MCP integration suites call unscoped `deleteMany()` during setup. They were not run. The auth-test Neon branch was not subjected to broad cleanup. These suites must be isolated or made non-destructive before running them against any persistent database.

### P2 — Browser authentication state is memory-only

`AuthContext` stores the access token only in React state. Reloading the page clears the session and requires logging in again. This does not weaken server authentication, but the behavior should be documented and revisited if persistent sessions are required.

### P2 — SSE is framed but not incrementally streamed

The agent service completes its Gemini/MCP work before returning. The controller then writes the collected events and emits each assistant message as a single `message.delta`. This is not live token/tool streaming. The interface should not claim incremental streaming until the event flow is changed and measured.

## Controls verified by source review

- Signup/login fields match backend schemas; passwords are bcrypt-hashed, duplicate emails map to 409, and successful responses use safe user objects plus signed JWTs.
- Authenticated identity is taken from the verified JWT, not a client-provided user ID. Cart and order services scope reads and writes by authenticated user ID.
- Dietary, allergen, availability, and budget checks are enforced by backend services. Restaurant descriptions are omitted from search/menu responses and are explicitly treated as untrusted in the agent prompt.
- Order confirmation tokens are stored as digests, expire, bind to a cart fingerprint, and are consumed transactionally.
- Logging redacts authorization headers, cookies, passwords, password hashes, tokens, and API-key fields.
- No tracked `.env` file or `.env` history entry was found. A common-secret-pattern scan matched only `.env.example` and an integration-test fixture; no actual secret value was emitted by the scan.

## Verification limits

- The Render `DATABASE_URL` branch could not be independently confirmed because Render environment access was unavailable. The direct Render invalid-login response proves database-backed lookup is reachable, not that it points to the intended production branch.
- Render deployment logs could not be inspected.
- No production orders were placed. Cross-user order isolation is supported by code review and existing tests, but a live cross-user order access test was not performed.
- The existing 40-intent report records a sequential run on `auth-test` with 36/40 expected checks passing and no orders intentionally placed. It was not rerun during this audit.

## Remediation and follow-up verification

- Set Vercel production `VITE_API_URL` to `https://twiggy-genie-api-neelansh12.onrender.com`. Deployment `dpl_7Mf4FxXpFDR16R8p5NLa62ecwbaU` reached `READY`; the public app returned 200 and its production JavaScript bundle contained the Render origin.
- A React signup on the deployed app reached the authenticated application. A separate live API smoke returned signup 201, login 200, `/api/auth/me` 200, and own-cart 200. Duplicate signup returned 409 `EMAIL_EXISTS`; invalid signup returned 400 `VALIDATION_ERROR`; incorrect password returned 401 `INVALID_CREDENTIALS`. JWT validity was verified by the protected profile endpoint. Response objects omitted both password and password-hash fields; bcrypt storage is verified by source review, not a database query.
- **Production data caveat:** The signup checks mistakenly used the live Render service instead of a verified test database. Two synthetic test users were created and remain. No users were deleted, and no further write tests should target production.
- The repository fix now requires complete affirmative phrases for order confirmation; compound affirmatives containing cart changes remain ambiguous. The public evaluation-token route now uses the existing auth rate limiter. Both changes passed the unit suite, API typecheck, lint, and production build. They require deployment to Render before they are considered live.
- `npm run test:unit`: 56/56 passed. `npm run typecheck --workspace=@twiggy-genie/api`, `npm run lint`, and `npm run build`: passed.
- Both full and `--omit=dev` npm audits still report four high-severity dependency findings. No dependency was upgraded; resolving these requires approval to update Prisma and revalidate compatibility.
