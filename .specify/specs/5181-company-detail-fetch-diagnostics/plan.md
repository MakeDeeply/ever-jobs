# Plan 5181 — Company Detail-Fetch Diagnostics

| Field | Value |
| --- | --- |
| Spec ID | 5181 |
| Status | Done |
| Date | 2026-12-28 |
| Owner | ever-jobs |

## 1. Implementation Phases

### Phase 1 — Shared Helper (`@ever-jobs/common`)
- Create `packages/common/src/utils/detail-fetch-tracker.ts` exporting `DetailFetchTracker` (and helper `isGoneStatus` / `isRefusalOr503Error`).
- Export from `packages/common/src/utils/index.ts`.
- Add unit tests in `packages/common/__tests__/detail-fetch-tracker.spec.ts`.

### Phase 2 — Plugin Rollout (11 Custom Company Plugins)
- **6 listing + optional detail enrichment:** `avalanchefusion`, `flymotionus`, `framework_co`, `hyl_io`, `reelementtech`, `vightaero`.
- **4 detail-required:** `cascade_space`, `gengalactic`, `soundryx`, `wercomfg`.
- **1 probe-based:** `comma_ai` (separate probe semantics using `preferRefusalError` + `classifyScrapeError` + `sanitizeErrorText` + `describeUrlHostPathForLog`).

### Phase 3 — Plugin & `JobsService` Unit Tests
- Update `wercomfg` `"tolerates a detail fetch failure"` to expect `'partial'`.
- Add unit tests across all 11 plugins covering partial failure, all-gone/all-failed, refusal/503 escalation, filtered-out jobs, and `comma_ai` probe behavior.
- Add `JobsService` multi-location test verifying a detail-page 429 stops subsequent locations even when jobs were returned.

### Phase 4 — Docs & Verification
- Update `docs/index.md` and `docs/log.md`.
- Run Jest across `@ever-jobs/common`, `apps/api/src/jobs`, and all 11 plugins; run `tsc --noEmit -p apps/api/tsconfig.json`; run `npm run lint:docs`.

## 2. Risks & Mitigations
- **Caching regressions:** `'partial'` single-source responses are not cached by existing search-cache rules; isolated 404/410 links are tracked as `gone` (not `failed`) so stale single links do not trigger `'partial'`.
- **Refusal visibility:** Returning the classified refusal reason (even with jobs > 0) lets `JobsService.refusalFromDiagnostics` stop multi-location loops while `settledDiagnostic` and metrics still report `'partial'` when jobs were returned.
