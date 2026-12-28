# Tasks 5181 — Company Detail-Fetch Diagnostics

| Field | Value |
| --- | --- |
| Spec ID | 5181 |
| Status | Done |
| Date | 2026-12-28 |
| Owner | ever-jobs |

- [x] **T1:** Implement `DetailFetchTracker` in `packages/common/src/utils/detail-fetch-tracker.ts` and export from `packages/common/src/utils/index.ts`.
  - Acceptance: Counts only attempted requests, separates 404/410 `gone` by `response.status`, picks reported error via `preferRefusalError`, implements the 6-row decision table, sanitizes with `sanitizeErrorText` + `describeUrlHostPathForLog`, puts counts and reason first, caps detail text at 300 chars.
- [x] **T2:** Add `packages/common/__tests__/detail-fetch-tracker.spec.ts` covering all 6 decision-table rows, 404 mixed with timeout, 502 followed by 429, filtered-out jobs (`producedJobs > 0`), redaction, and 300-char cap.
- [x] **T3:** Migrate the 6 listing + optional detail enrichment plugins (`avalanchefusion`, `flymotionus`, `framework_co`, `hyl_io`, `reelementtech`, `vightaero`) to `DetailFetchTracker`, measuring `producedJobs` before `applyInput` and counting only requests actually made.
- [x] **T4:** Migrate the 4 detail-required plugins (`cascade_space`, `gengalactic`, `soundryx`, `wercomfg`) to `DetailFetchTracker`, preserving drop-on-rejection behavior and composing with `applyCareersUrlWarning`.
- [x] **T5:** Update probe-based `comma_ai` with probe-failure tracking (jobs found → no diagnostic; 0 jobs + any probe failure including 404 → classified error via `preferRefusalError`; 0 jobs + no failures → `'empty'`).
- [x] **T6:** Update `wercomfg` `"tolerates a detail fetch failure"` to expect `'partial'`, add unit tests across all 11 plugins, and add the `JobsService` multi-location 429 stop test.
- [x] **T7:** Update `docs/index.md` and `docs/log.md`, run Jest suites, `tsc --noEmit`, and `npm run lint:docs`.
