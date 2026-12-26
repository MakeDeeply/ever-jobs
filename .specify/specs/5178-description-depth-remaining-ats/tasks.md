# Tasks 5178 — `descriptionDepth: 'board'` Rollout Across Remaining Detail-Fetching ATS Plugins

| Field | Value |
| --- | --- |
| Spec | `5178-description-depth-remaining-ats` |
| Status | Complete |
| Date | 2026-12-26 |

## Task List

- [x] **T1:** Wire `resolveDescriptionDepthBudget()` in Batch 1 (`altamira`, `applied`, `concludis`, `digitalrecruiters`, `factorial`, `gohire`, `greeting`, `hireserve`).
- [x] **T2:** Wire `resolveDescriptionDepthBudget()` in Batch 2 (`hron`, `inrecruiting`, `jobadder`, `keka`, `kenjo`, `oleeo`, `oorwin`, `otys`, `prescreen`).
- [x] **T3:** Wire `resolveDescriptionDepthBudget()` in Batch 3 (`recruitis`, `rexx`, `sagehr`, `successfactors`, `taleez`, `teamdash`, `tribepad`, `umantis`, `zimyo`).
- [x] **T4:** Add targeted `descriptionDepth: 'board'` unit tests, update `docs/index.md` and `docs/log.md`, run Jest + `tsc --noEmit` + `npm run lint:docs`, commit, push, open PR, and verify CI.
