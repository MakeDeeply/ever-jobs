# Plan 5176 — `not_found` ScrapeReason & Board-Level 404/410 Diagnostics

| Field | Value |
| --- | --- |
| Spec | `5176-not-found-board-diagnostics` |
| Status | Implemented |
| Date | 2026-12-25 |

## Phases

1. **Core diagnostics & API (`packages/models`, `apps/api`, `scripts`)**
   - Add `'not_found'` to `ScrapeReason` and `ACTIONABLE_SCRAPE_REASONS` in `packages/models/src/dtos/scrape-diagnostics.dto.ts`.
   - Update `classifyScrapeError()` to map `\b(404|410)\b|not found` to `'not_found'` before the generic `\b4\d\d\b` `'bad_input'` fallback.
   - Update `apps/api` Swagger docs (`jobs.controller.ts`) and `search-completeness` unit tests to cover `'not_found'`.
   - Update `scripts/scaffold-ats-delegate-company-source.ts` (`notFoundReason: 'not_found'`) and its spec.

2. **Audit & update `source-ats-*` plugins swallowing board-level 404/410s**
   - Group A: plugins explicitly catching `status === 404` / `410` on board fetches (including the 17 that grouped `403` with `404` — split `403`/`401` to `'blocked'` and `404`/`410` to `'not_found'`).
   - Group B: plugins catching broad `status >= 400 && status < 500` on board fetches — return `'blocked'` for `401`/`403`/`407`, `'not_found'` for `404`/`410`, `'bad_input'` for other `4xx`.
   - Group C: vendor-specific nonexistent-board 200 stubs (Paycom missing `sessionJWT`/unavailable stub, GoHire `200 {}`, Workstream `"Record does not exist"`, Oorwin `{ status: 404 }`, Ceipal HTML 404/`success: 0`).
   - Ensure detail-page 404 handlers stay untouched (never emit board-level `'not_found'`).

3. **Update affected unit tests & docs**
   - Update existing unit tests in `packages/plugins/` that asserted `bad_input` on HTTP 404/410 board responses (or asserted bare `diagnostics: undefined` on swallowed 404s).
   - Update `docs/index.md` and append a changelog entry to `docs/log.md`.
   - Run targeted Jest suites, `tsc --noEmit`, `npm run lint:docs`, open PR targeting `develop`, and verify CI.

## Risks & Mitigations

- **Circuit breaker regression:** every board-level 404/410 handler returns `JobResponseDto([], new ScrapeDiagnostics('not_found', ...))` instead of throwing.
- **Detail-page 404 confusion:** only board/listing/bootstrap requests emit `'not_found'`; detail-fetch helpers keep their existing per-job skip/partial behavior.
- **Existing test expectations:** 94 plugin specs currently assert `bad_input` on 404/410; update all affected specs and verify with Jest.
