# Tasks 5177 — `descriptionDepth: 'board'` Rollout, Validation & Store Overwrite Protection

| Field | Value |
| --- | --- |
| Spec | `5177-description-depth-board` |
| Status | Complete |
| Date | 2026-12-25 |

## Task List

- [x] **T1:** Protect `canonical_job.description` from `NULL`/empty overwrites on upsert in `store-sqlite-drizzle` and `store-postgres-prisma`, with unit tests.
- [x] **T2:** Tighten `ScraperInputDto.descriptionDepth` validation to `@IsIn`, expose `descriptionDepth` in GraphQL `SearchJobsInput` + `JobsResolver`, and add `resolveDescriptionDepthBudget` + tests in `@ever-jobs/common`.
- [x] **T3:** Wire `descriptionDepth` across the 23 core + 12 additional US detail-fetching `source-ats-*` plugins with unit tests.
- [x] **T4:** Update `docs/index.md` and `docs/log.md`, run Jest + `tsc --noEmit` + `npm run lint:docs`, commit, push, open PR, and verify CI.
