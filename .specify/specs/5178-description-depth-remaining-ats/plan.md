# Plan 5178 — `descriptionDepth: 'board'` Rollout Across Remaining Detail-Fetching ATS Plugins

| Field | Value |
| --- | --- |
| Spec | `5178-description-depth-remaining-ats` |
| Date | 2026-12-26 |

## Phases

1. **Batch 1 (8 plugins):** `altamira`, `applied`, `concludis`, `digitalrecruiters`, `factorial`, `gohire`, `greeting`, `hireserve`.
2. **Batch 2 (9 plugins):** `hron`, `inrecruiting`, `jobadder`, `keka`, `kenjo`, `oleeo`, `oorwin`, `otys`, `prescreen`.
3. **Batch 3 (9 plugins):** `recruitis`, `rexx`, `sagehr`, `successfactors`, `taleez`, `teamdash`, `tribepad`, `umantis`, `zimyo`.
4. **Tests & Verification:** Add targeted `descriptionDepth: 'board'` unit tests across representative plugins, run Jest on all 26 plugin packages, run `npx tsc --project tsconfig.typecheck.json --noEmit` and `npm run lint:docs`.
5. **Docs & PR:** Update `docs/index.md` and `docs/log.md`, mark `tasks.md` complete, commit, push, open PR targeting `develop`, and verify CI + Devin Review.

## Risks

- Plugins that extract detail-only fields (`applied`, `inrecruiting`, `otys`, `taleez`) must still build valid minimal `{ id, title, jobUrl }` records in `board` mode without fabricating duplicate IDs or crashing on missing detail data.
- Paginated plugins that fetch details per page (`digitalrecruiters`, `oorwin`, `recruitis`) must track a shared remaining detail budget across pages so `detail-25` is bounded across the whole scrape and `board` stays at 0.
- Plugins with `randomSleep` between detail chunks (`applied`, `factorial`, `hron`, `jobadder`, `prescreen`, `rexx`, `sagehr`, `teamdash`, `tribepad`) must skip sleeps once `detailBudget` is exhausted.
