# Tasks: 5148

| Field | Value |
| ----- | ----- |
| Spec ID | 5148 |
| Slug | source-company-4earth_tech |
| Status | Done |

- [x] Scaffold `packages/plugins/source-company-4earth_tech/` package files.
- [x] Implement `four-earth-tech.service.ts` + constants + types with
      balanced-bracket JS-literal extraction.
- [x] Register `Site.FOUR_EARTH_TECH` in `site.enum.ts`,
      `packages/plugins/index.ts`, `tsconfig.base.json`, `jest.config.js`.
- [x] Add careers shell + chunk fixtures + unit spec covering parse,
      composed description, ids, empty/error diagnostics, input filters.
- [x] Run jest, `tsc --project tsconfig.typecheck.json`, `lint:docs`.
- [x] Update `docs/index.md` + `docs/log.md`; commit; open PR to `develop`.
- [x] Phase 2: discover all `Careers-*.js` chunks + direct static relative
      imports and extract distinct `/careers/<slug>` detail links.
- [x] Phase 2: reconcile native IDs, deduplicate, report incomplete/error
      diagnostics instead of `empty`, and set detail link URLs when present.
- [x] Phase 2: add single-source non-ok/non-empty cache guard to
      `apps/api/src/jobs/jobs.resolver.ts`.
- [x] Phase 2: extend `four-earth-tech.service.spec.ts` and add API
      partial-source + retry cache tests.
