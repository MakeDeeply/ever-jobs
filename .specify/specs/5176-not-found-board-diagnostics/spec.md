# Spec 5176 — `not_found` ScrapeReason & Board-Level 404/410 Diagnostics

| Field | Value |
| --- | --- |
| Status | Implemented |
| Date | 2026-12-25 |
| Scope | `@ever-jobs/models`, `apps/api`, `scripts/scaffold-ats-delegate-company-source.ts`, `source-ats-*` |

## 1. Problem Statement

Today, nonexistent ATS boards (HTTP 404 / 410 or vendor-specific "board does not exist" stubs) suffer from two distinct failure modes:

1. **`bad_input` is overloaded.** `classifyScrapeError()` maps HTTP 404/410 and `"not found"` errors to `'bad_input'`, lumping dead/retired boards together with invalid caller arguments, missing credentials, and egress-blocked private addresses.
2. **Board-level 404/410s are silently swallowed as `empty`.** Dozens of `source-ats-*` plugins catch HTTP 404/410 (or broad 4xx, sometimes grouped with 403) on the board request and return a bare `new JobResponseDto([])` without diagnostics. `JobsService` interprets a bare empty response as reason `'empty'`, which:
   - hides dead boards from `problemSources` and `?diagnostics=true`,
   - caches the nonexistent board as a valid empty board, and
   - lets downstream consumers treat a dead board slug as a clean zero-opening run.

## 2. Goals

1. Add `'not_found'` to `ScrapeReason` and `ACTIONABLE_SCRAPE_REASONS` in `@ever-jobs/models`.
2. Classify HTTP 404, HTTP 410, and `"not found"` errors in `classifyScrapeError()` as `'not_found'` while keeping HTTP 401/403/407/challenge as `'blocked'`, HTTP 429/5xx/network as `'fetch_error'`, and remaining 4xx / egress refusals / bad caller parameters as `'bad_input'`.
3. Update `source-ats-*` plugins that catch and swallow board-level HTTP 404/410 (or broad 4xx, or vendor-specific nonexistent-board 200 stubs such as GoHire `200 {}` and Paycom's unavailable-board stub) so they **return** `new JobResponseDto([], new ScrapeDiagnostics('not_found', ...))` instead of a bare `new JobResponseDto([])` or throwing.
   - Returning the diagnostic (rather than throwing) ensures dead slugs do not trip the per-ATS circuit breaker.
   - Separate HTTP 403/401/407 from 404/410 so access denials report `'blocked'` instead of `'not_found'` or `'empty'`.
   - Never classify detail-page 404s as `'not_found'` (a missing individual posting does not mean the board is gone; detail failures remain `'partial'` or skipped per plugin contract).
4. Update the ATS-delegate company scaffolder (`scripts/scaffold-ats-delegate-company-source.ts`) and affected unit tests from `'bad_input'` to `'not_found'` where HTTP 404/410 board responses are asserted.

## 3. Non-Goals

- Changing single-source cache rules (`CACHEABLE_SINGLE_SOURCE_REASONS` already restricts caching to `'ok'` and `'empty'`, so `'not_found'` is automatically excluded from cache and included in `problemSources`).
- Implementing `descriptionDepth: 'board'` or store upsert overwrite protection (tracked in the follow-up spec/PR).
- Changing `JobPostDto` or `JobResponseDto` shapes.

## 4. Contracts

- **`ScrapeReason`** (`packages/models/src/dtos/scrape-diagnostics.dto.ts`):
  - Adds `'not_found'`: the board/endpoint answered 404/410 (or an explicit vendor nonexistent-board signal), so the slug or URL no longer resolves to an active board.
- **`ACTIONABLE_SCRAPE_REASONS`**:
  - Includes `'not_found'`.
- **`classifyScrapeError(err)`**:
  - Preserves check order: crawl-policy errors → `browser_unavailable` → `timeout` → `blocked` (`401`/`403`/`407`/challenge) → `fetch_error` (`429`/`5xx`/network) → `not_found` (`404`/`410`/`not found`) → `bad_input` (other `4xx`) → `unknown`.
- **Circuit breaker safety**:
  - Plugins return `JobResponseDto([], new ScrapeDiagnostics('not_found', detail))` rather than throwing, so dead company slugs do not open the shared per-ATS circuit breaker.

## 5. Test Plan

1. `@ever-jobs/models`: verify `classifyScrapeError` maps 404, 410, and `"not found"` to `'not_found'`, keeps 400/422/egress as `'bad_input'`, keeps 401/403/407 as `'blocked'`, and includes `'not_found'` in `ACTIONABLE_SCRAPE_REASONS`.
2. `apps/api`: verify `search-completeness` treats `'not_found'` as failed, non-cacheable, and listed in `problemSources`.
3. `scripts`: verify `scaffold-ats-delegate-company-source.spec.ts` generates `'not_found'` assertions for 404 board tests.
4. `packages/plugins/source-ats-*` & affected `source-company-*`: verify updated 404/410 board-handling unit tests pass and distinguish `'not_found'` (404/410), `'blocked'` (403), and `'empty'` (valid 200 with 0 postings).
5. Full `tsc --project tsconfig.typecheck.json --noEmit` and `npm run lint:docs`.
