# Spec 5181 — Company Detail-Fetch Diagnostics (`DetailFetchTracker`)

| Field | Value |
| --- | --- |
| Spec ID | 5181 |
| Status | Done |
| Date | 2026-12-28 |
| Owner | ever-jobs |

## 1. Problem Statement

Eleven custom company plugins (`source-company-*`) fetch per-job detail pages (or JS chunks) after loading a careers index page and currently catch and swallow detail-fetch errors without setting `JobResponseDto.diagnostics`:

- Listing-plus-enrichment plugins silently return stripped listing-only jobs when detail fetches fail.
- Detail-required plugins silently drop failed roles (or return an apparent `'empty'` result when every detail fetch fails).
- Probe-based `comma_ai` silently returns `'empty'` when all JS chunk probes fail.
- Refusals (HTTP 429, 401/403/407, 503, challenges, crawl-policy `rate_limited`/`blocked`) encountered on detail pages are hidden from `JobsService`, preventing multi-location searches from stopping early.

## 2. Scope

1. **Shared helper (`@ever-jobs/common`):** Add `DetailFetchTracker` in `packages/common/src/utils/detail-fetch-tracker.ts` (exported via `packages/common/src/utils/index.ts`).
2. **Rollout across 11 custom company plugins:**
   - **Listing + optional detail enrichment (6):** `avalanchefusion`, `flymotionus`, `framework_co`, `hyl_io`, `reelementtech`, `vightaero` — continue returning listing-only jobs when a detail fetch fails, and attach the tracker diagnostic.
   - **Detail-required (4):** `cascade_space`, `gengalactic`, `soundryx`, `wercomfg` — keep existing behavior of dropping a job when its detail fetch rejects, and attach the tracker diagnostic.
   - **Probe-based (1):** `comma_ai` — handled separately because JS chunks are probes rather than individual job pages:
     - Jobs found → no diagnostic, even if earlier probes failed.
     - No jobs and any probe failed (including HTTP 404/410) → classified error selected via `preferRefusalError`.
     - No jobs and no failures → `'empty'`.
3. **Tests:** Shared tracker unit tests, plugin unit tests across all 11 plugins (including updating `wercomfg`'s `"tolerates a detail fetch failure"` to expect `'partial'`), and a `JobsService` multi-location test verifying a detail-page 429 stops subsequent locations even when jobs were returned.

## 3. Contracts

### 3.1 Counting Rules

- Count only HTTP detail requests actually made (e.g. `hyl_io` and `vightaero` openings without a `detailUrl` are not counted as attempted).
- Classify HTTP `404` and `410` responses as `gone`, not `failed`, checking `response.status` strictly (never message text). Isolated 404/410 links do not cause `'partial'`; plugins still log them.
- Choose the reported failure error with `preferRefusalError` from `@ever-jobs/models`, not first-wins, so a later 429/503/401/403/407/challenge/`rate_limited`/`blocked` supersedes an earlier 502 or timeout.
- Measure `producedJobs` **before** applying `applyInput` (search/location/remote/type filters, offset, limit).

### 3.2 Result Decision Table (all plugins except `comma_ai`; first match wins)

| Condition | Diagnostic |
| --- | --- |
| `failed > 0` and reported error is a refusal (`refusalFromScrapeError`) or HTTP 503 | Classified reason from the reported error, even when `producedJobs > 0` |
| `failed > 0` and `producedJobs > 0` | `'partial'`, even if `applyInput` filters then remove every job |
| `failed > 0` and `producedJobs === 0` | Classified error from the reported error |
| `failed === 0`, `attempted > 0`, `gone === attempted`, and `producedJobs > 0` | `'partial'` |
| `failed === 0`, `attempted > 0`, `gone === attempted`, and `producedJobs === 0` | `'fetch_error'` (the listing page is live, so not `'not_found'`) |
| Otherwise | `undefined` (keep the plugin's existing `'empty'` handling and log any gone links) |

### 3.3 Detail Text Formatting

- Report counts as `<failed>/<attempted>`, plus `<gone> gone` when `gone > 0` (or `<gone>/<attempted> detail pages gone (404/410)` when `failed === 0 && gone === attempted`). Never say `"all failed"` unless `failed === attempted`.
- Sanitize error messages with `sanitizeErrorText` and redact detail URLs with `describeUrlHostPathForLog` (host + path only, never credentials or query strings).
- Put counts and reason first, then cap the final `detail` string at 300 characters.

### 3.4 Composition & Caching

- On the 5 plugins that also use `resolveCareersUrl` (`cascade_space`, `comma_ai`, `gengalactic`, `soundryx`, `wercomfg`), `applyCareersUrlWarning` preserves the tracker diagnostic reason and appends any non-canonical URL warning to `detail`.
- Single-source responses carrying `'partial'` diagnostics are not cached (existing incomplete-crawl cache rule).
- Isolated 404/410 detail links do not cause `'partial'`.

## 4. Non-Goals / Out of Scope

- `source-company-mundane_co` (handled in a dedicated follow-up PR alongside its full rewrite).
- The 33 `source-ats-*` plugins that swallow detail-fetch errors.
- Extraction-drift `'unknown'` vs `'empty'` checks (plugin-specific HTML markers).
- Stopping remaining detail fetches mid-plugin after encountering a refusal.

## 5. Test Plan

1. `packages/common/__tests__/detail-fetch-tracker.spec.ts`: cover every row of the decision table, plus 404 mixed with timeout, 502 followed by 429, jobs produced then all filtered out, URL/error redaction, and 300-char cap.
2. Plugin unit tests across all 11 plugins: verify `'partial'` on partial failure, classified error when all detail-required fetches fail, `wercomfg` `"tolerates a detail fetch failure"` updated to expect `'partial'`, and `comma_ai` failed probe → later success (no diagnostic) vs all probes failing (classified error).
3. `apps/api/src/jobs/__tests__/jobs.service.spec.ts`: verify a multi-location search stops after a detail-page 429 even when jobs were returned.
