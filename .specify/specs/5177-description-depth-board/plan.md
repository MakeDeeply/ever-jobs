# Plan 5177 — `descriptionDepth: 'board'` Rollout, Validation & Store Overwrite Protection

| Field | Value |
| --- | --- |
| Spec | `5177-description-depth-board` |
| Status | Implemented |
| Date | 2026-12-25 |

## Phases

1. **Phase 1 — Store Overwrite Protection**:
   - Update `upsertCanonical` in `packages/plugins/store-sqlite-drizzle/src/store-sqlite-drizzle.service.ts` and `UPSERT_CANONICAL_CHUNK_SQL` (and any single-row upsert) in `packages/plugins/store-postgres-prisma/src/store-postgres-prisma.service.ts`.
   - Add unit tests in both store packages.
2. **Phase 2 — Validation, GraphQL & Shared Helper**:
   - Export `DESCRIPTION_DEPTHS` / `DescriptionDepth` and replace `@IsString()` with `@IsIn(DESCRIPTION_DEPTHS)` on `ScraperInputDto.descriptionDepth` in `packages/models`.
   - Expose `descriptionDepth` on `SearchJobsInput` in `apps/api/src/jobs/gql-types.ts` and forward it in `apps/api/src/jobs/jobs.resolver.ts` (including cache key).
   - Add `packages/common/src/utils/description-depth.ts` (`resolveDescriptionDepthBudget`, `isBoardOnlyDepth`), export from `packages/common/src/index.ts`, and add unit tests.
3. **Phase 3 — Wire 35 US Detail-Fetching ATS Plugins**:
   - Audit each of the 35 plugins' detail-fetch loop, unset default budget, and any detail-dependent filters.
   - Apply `resolveDescriptionDepthBudget(input.descriptionDepth, ...)` cleanly so `'board'` skips all per-job detail requests, `'detail-25'` caps at 25, `'detail-all'` fetches all (within plugin safety cap), and `undefined` keeps the existing default.
   - Add/extend unit tests verifying `'board'` behavior.
4. **Phase 4 — Docs & Verification**:
   - Update `docs/index.md` and `docs/log.md`.
   - Run Jest suites, `tsc --noEmit`, `npm run lint:docs`, commit, push, open PR targeting `develop`, and verify CI.

## Risks & Mitigations

- **False `'partial'` diagnostics on `'board'`**: ensure plugins that compute `partial` from missing/failed details only count failures on jobs actually scheduled for detail fetch (0 failures when budget is 0).
- **Detail-derived title/location/date fields**: ensure every plugin still emits a valid `id`, `title`, and `jobUrl` when detail fetches are skipped (leaving unavailable fields `null`).
- **Breaking existing defaults**: pass each plugin's existing default budget into `resolveDescriptionDepthBudget` so callers omitting `descriptionDepth` observe zero behavior change.
