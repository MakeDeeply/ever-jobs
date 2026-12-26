# Spec 5178 — `descriptionDepth: 'board'` Rollout Across Remaining Detail-Fetching ATS Plugins

| Field | Value |
| --- | --- |
| Spec ID | `5178-description-depth-remaining-ats` |
| Status | In Progress |
| Date | 2026-12-26 |
| Related | Spec 5177 (`descriptionDepth: 'board'` rollout & store protection) |

## Problem Statement

Spec 5177 added store description overwrite protection, `@IsIn` + GraphQL `descriptionDepth` validation, `resolveDescriptionDepthBudget()` in `@ever-jobs/common`, and wired the initial 31 US detail-fetching ATS/Notion plugins. Across the remaining `source-ats-*` plugins, 26 plugins still perform per-job detail requests unconditionally even when a caller supplies `descriptionDepth: 'board'`.

## Scope

Wire `resolveDescriptionDepthBudget()` across all 26 remaining detail-fetching `source-ats-*` plugins:

1. `source-ats-altamira`
2. `source-ats-applied`
3. `source-ats-concludis`
4. `source-ats-digitalrecruiters`
5. `source-ats-factorial`
6. `source-ats-gohire`
7. `source-ats-greeting`
8. `source-ats-hireserve`
9. `source-ats-hron`
10. `source-ats-inrecruiting`
11. `source-ats-jobadder`
12. `source-ats-keka`
13. `source-ats-kenjo`
14. `source-ats-oleeo`
15. `source-ats-oorwin`
16. `source-ats-otys`
17. `source-ats-prescreen`
18. `source-ats-recruitis`
19. `source-ats-rexx`
20. `source-ats-sagehr`
21. `source-ats-successfactors` (CSB HTML detail enrichment path)
22. `source-ats-taleez`
23. `source-ats-teamdash`
24. `source-ats-tribepad`
25. `source-ats-umantis`
26. `source-ats-zimyo`

All other `source-ats-*` plugins either already support `descriptionDepth` (33 plugins) or make no per-job detail requests (~127 listing-only plugins).

## Contract

- Use `resolveDescriptionDepthBudget(input.descriptionDepth, { defaultBudget, maxBudget })` from `@ever-jobs/common`.
- When `descriptionDepth: 'board'`:
  - Make **zero** per-job detail HTTP requests.
  - Skip inter-batch detail pacing sleeps (`randomSleep`) when no further detail requests remain.
  - Preserve all listing-provided fields and any listing-provided descriptions.
  - Emit valid `JobPostDto` records with minimum `{ id, title, jobUrl }` (unavailable detail-only fields remain `null`/`undefined`).
  - Do not emit false `'partial'` diagnostics when detail fetches were intentionally skipped.
- When `descriptionDepth` is omitted, preserve each plugin's existing default behavior.

## Non-Goals

- Modifying single-request/listing-only ATS plugins or stripping listing-provided descriptions.
- Changing store persistence, DTO validation, or GraphQL schema (already covered in Spec 5177).

## Test Plan

- Add targeted `descriptionDepth: 'board'` unit tests verifying zero per-job detail HTTP requests and clean diagnostics.
- Run Jest across all 26 modified plugin suites.
- Run `npx tsc --project tsconfig.typecheck.json --noEmit` and `npm run lint:docs`.
