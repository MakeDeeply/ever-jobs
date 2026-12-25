# Spec 5177 — `descriptionDepth: 'board'` Rollout, Validation & Store Overwrite Protection

| Field | Value |
| --- | --- |
| Status | Implemented |
| Date | 2026-12-25 |
| Scope | `@ever-jobs/models`, `@ever-jobs/common`, `apps/api`, `store-sqlite-drizzle`, `store-postgres-prisma`, 35 US detail-fetching `source-ats-*` plugins |

## Problem Statement

`ScraperInputDto.descriptionDepth` (`'board' | 'detail-25' | 'detail-all'`) is currently only read by 3 ATS plugins (`inhire`, `kula_ai`, `softy`), is validated only with `@IsString()`, and is not exposed on the GraphQL `SearchJobsInput`. In addition, both persistence stores (`store-sqlite-drizzle` and `store-postgres-prisma`) unconditionally overwrite `canonical_job.description` on upsert, so a `'board'` run with persistence enabled can erase previously stored descriptions.

## Scope

1. **Store overwrite protection** (`store-sqlite-drizzle`, `store-postgres-prisma`): preserve existing non-empty `canonical_job.description` on upsert when incoming `description` is `NULL` or empty (`''`).
2. **DTO validation & GraphQL** (`@ever-jobs/models`, `apps/api`):
   - Validate `ScraperInputDto.descriptionDepth` with `@IsIn(['board', 'detail-25', 'detail-all'])` so invalid values fail with HTTP 400 instead of silently using the default.
   - Expose and validate `descriptionDepth` on GraphQL `SearchJobsInput` and forward it through `JobsResolver` (including cache key).
3. **Shared helper** (`@ever-jobs/common`): add `resolveDescriptionDepthBudget(descriptionDepth, { defaultBudget, maxBudget })` and `isBoardOnlyDepth(descriptionDepth)` so plugins share consistent depth-to-budget resolution while preserving each plugin's existing unset default.
4. **ATS plugin rollout (35 US detail-fetching plugins)**:
   - Wire `resolveDescriptionDepthBudget` across 23 core detail-fetching ATS plugins (`rippling`, `workday`, `workable`, `adp`, `breezyhr`, `workatastartup`, `bamboohr`, `gem`, `dover`, `paylocity`, `jazzhr`, `paycom`, `appone`, `gusto-hosted`, `prismhr`, `dayforce`, `eddy`, `isolved`, `jobvite`, `notion-pages`, `octbr_ai`, `polymer`, `submit4jobs`) plus 12 additional US detail-fetching ATS plugins (`taleo`, `avature`, `brassring`, `peoplefluent`, `applicantpro`, `applicantstack`, `catsone`, `ceipal`, `harri`, `pcrecruiter`, `vivahr`, `workstream`).
   - Under `descriptionDepth: 'board'`, make zero per-job detail requests, return `JobPostDto[]` with listing fields (minimum contract: `id`, `title`, `jobUrl`; unavailable detail-derived fields `null`), preserve any descriptions already present in the listing payload, and do not emit a false `'partial'` diagnostic.
   - Under unset `descriptionDepth`, preserve each plugin's existing default behavior.

## Non-Goals

- Stripping descriptions from single-request ATS plugins (`greenhouse`, `lever`, `ashby`, etc.).
- Adding `totalAvailable` or changing the `JobPostDto[]` response shape.
- Wiring non-US long-tail detail-fetching ATS plugins in this PR.

## Contracts

- `DESCRIPTION_DEPTHS = ['board', 'detail-25', 'detail-all'] as const`
- `resolveDescriptionDepthBudget(depth, { defaultBudget, maxBudget? })`:
  - `'board'` → `0`
  - `'detail-25'` → `Math.min(25, maxBudget ?? 25)`
  - `'detail-all'` → `maxBudget ?? Number.MAX_SAFE_INTEGER`
  - `undefined` → `defaultBudget`
- Store upsert SQL: `description = COALESCE(NULLIF(excluded.description, ''), canonical_job.description)` (SQLite) and `"description" = COALESCE(NULLIF(EXCLUDED."description", ''), "canonical_job"."description")` (Postgres).

## Test Plan

- Unit tests in `store-sqlite-drizzle` and `store-postgres-prisma` verifying `null`/`''` incoming description preserves an existing stored description while non-empty incoming description updates it.
- Unit tests in `packages/common` for `resolveDescriptionDepthBudget` and `isBoardOnlyDepth`.
- Validation tests in `apps/api` for REST (`ValidationPipe` / `ScraperInputDto`) and GraphQL (`SearchJobsInput` + `JobsResolver`).
- Unit tests across updated ATS plugins verifying `descriptionDepth: 'board'` makes zero detail HTTP calls and returns valid `JobPostDto[]` without `'partial'` diagnostics.
- `npx tsc --project tsconfig.typecheck.json --noEmit` and `npm run lint:docs`.
