# Tasks: 5091 — Source Company Plugin: RDW (Redwire Corporation)

- [x] Create Spec Kit (spec.md, plan.md, tasks.md) under `.specify/specs/5091-source-company-rdw/`
- [x] Scaffold `packages/plugins/source-company-rdw` package (package.json, tsconfig.json, index.ts, module.ts, constants.ts, service.ts)
- [x] Implement `RdwService` scraping logic (BrowserPool, search pagination, detail JSON-LD, normalization)
- [x] Register plugin in `site.enum.ts`, `packages/plugins/index.ts`, `tsconfig.base.json`, `jest.config.js`
- [x] Write unit tests with fixture HTML
- [x] Run `npx tsc --noEmit` and `npx jest --testPathPatterns source-company-rdw`
- [x] Update `docs/index.md` and `docs/log.md`
- [x] Commit, push, and open ever-jobs PR
- [x] Phase 2: inspect navigation response + HTML for WAF/access challenges on search and detail pages
- [x] Phase 2: parse `.table-counts` and pagination links, track listings vs details, and report shortfall/repeated/missing-next diagnostics
- [x] Phase 2: add bounded in-memory retry progress with TTL, forced-refresh reset, and conflict invalidation
- [x] Phase 2: extend `rdw.service.spec.ts` and `rdw.hardening.spec.ts` with offline acceptance tests
