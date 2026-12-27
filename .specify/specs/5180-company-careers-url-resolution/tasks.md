# Tasks 5180 — Company Careers URL Resolution

| Field | Value |
| --- | --- |
| Spec ID | 5180 |
| Status | In Progress |
| Date | 2026-12-27 |
| Owner | ever-jobs |

## Task List

- [ ] **T1 — Shared helpers in `@ever-jobs/common`:** Implement `describeUrlHostPathForLog`, `resolveCareersUrl`, and `applyCareersUrlWarning` in `packages/common/src/utils/url-guard.ts` and add unit tests in `packages/common/__tests__/url-guard.spec.ts`.
- [ ] **T2 — `JobsService.scrapeOne` metric fix:** Treat `diagnostics.reason === 'ok'` as `'success'` in `apps/api/src/jobs/jobs.service.ts` and add a unit test in `apps/api/src/jobs/__tests__/jobs.service.spec.ts`.
- [ ] **T3 — Migrate 20 previously pinned company plugins:** Update `4earth_tech`, `ampflame`, `buildnebula`, `changrobotics_ai`, `comma_ai`, `getmaxspace`, `int-dyn`, `labs_actor`, `minervahumanoids`, `mundane_co`, `naviermaritime`, `pulsespace`, `revoy`, `soundryx`, `tau-robotics`, `thermwood`, `thoron_us`, `wercomfg`, `xgsenergy`, `xlight` to use `resolveCareersUrl` and `applyCareersUrlWarning`.
- [ ] **T4 — Migrate 12 previously unpinned company plugins:** Update `argospace`, `atlasspace`, `cascade_space`, `deftai_co`, `gengalactic`, `hlaboratories`, `kyberlabs_ai`, `launchpadbuild_ai`, `renewmfgsol`, `syncere`, `thespaceportcompany`, `thinkorbital` to use `resolveCareersUrl`, `applyCareersUrlWarning`, and `allowedRedirectHosts`.
- [ ] **T5 — Update & expand unit tests:** Update Spec 1689 off-domain fallback assertions to `bad_input`, verify redaction, and test homepage + non-canonical path behavior across migrated plugins.
- [ ] **T6 — Docs & verification:** Update `docs/index.md` and `docs/log.md`, run Jest suites, `tsc --noEmit`, and `npm run lint:docs`.
