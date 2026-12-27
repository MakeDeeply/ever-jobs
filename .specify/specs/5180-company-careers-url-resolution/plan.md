# Plan 5180 — Company Careers URL Resolution

| Field | Value |
| --- | --- |
| Spec ID | 5180 |
| Status | In Progress |
| Date | 2026-12-27 |
| Owner | ever-jobs |

## 1. Implementation Phases

### Phase 1 — Shared Helpers (`@ever-jobs/common`)
- Add `describeUrlHostPathForLog`, `resolveCareersUrl`, and `applyCareersUrlWarning` to `packages/common/src/utils/url-guard.ts`.
- Built directly on `pinUrlToHosts` (for host matching, `upgradeHttp`, credentials rejection, port rejection, and private-network hostname checks).
- Add comprehensive unit tests in `packages/common/__tests__/url-guard.spec.ts`.

### Phase 2 — API Metrics Fix (`apps/api`)
- Update `JobsService.scrapeOne` in `apps/api/src/jobs/jobs.service.ts` so `outcome === 'ok'` maps to metric status `'success'` instead of `'partial'`.
- Add a unit test in `apps/api/src/jobs/__tests__/jobs.service.spec.ts`.

### Phase 3 — Migrate 32 Company Plugins
- Migrate the 20 previously pinned plugins to `resolveCareersUrl` + `applyCareersUrlWarning`, returning `bad_input` immediately on invalid/off-domain `companyUrl` and warning on non-canonical same-host paths.
- Migrate the 12 previously unpinned plugins to `resolveCareersUrl` + `applyCareersUrlWarning` and add `allowedRedirectHosts` to their `createHttpClient` calls.
- For `buildnebula`, `minervahumanoids`, and `hlaboratories`, validate and compare against their careers page URL while continuing to fetch their fixed content/API endpoint on the pinned origin.

### Phase 4 — Tests, Docs & Verification
- Update existing unit tests in the migrated plugins where Spec 1689 previously asserted silent fallback on off-domain `companyUrl`.
- Add tests covering bare-domain/homepage resolution, non-canonical path warnings, and `bad_input` rejection.
- Update `docs/index.md` and `docs/log.md`.
- Run Jest unit tests for `@ever-jobs/common`, `apps/api` (`jobs.service.spec.ts`), and all 32 migrated plugins, plus `tsc --noEmit` and `npm run lint:docs`.

## 2. Packages Touched

- `packages/common`
- `apps/api`
- 32 packages under `packages/plugins/source-company-*`
- `.specify/specs/5180-company-careers-url-resolution/`
- `docs/index.md`, `docs/log.md`

## 3. Risks & Mitigations

- **Credential / query token leakage in diagnostics:** Always format caller URLs through `describeUrlHostPathForLog` (host + path only, never userinfo/query/fragment).
- **Multi-source fan-out impact:** Returning `bad_input` from a plugin does not throw; `JobsService` isolates per-source results cleanly and records `bad_input` in per-source diagnostics.
- **Special-case plugins (`int-dyn`, `pulsespace`, `syncere`, fixed-endpoint plugins):** Inspect each plugin's `scrape()` and `fetchJobs()` flow individually before editing so existing fallback/strategy behavior is preserved.
