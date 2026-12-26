# Tasks: 5179 — source-company-naviermaritime

- [x] T1 — Author Spec Kit artifacts (`spec.md`, `plan.md`, `tasks.md`) under `.specify/specs/5179-source-company-naviermaritime/`.
- [x] T2 — Create `packages/plugins/source-company-naviermaritime/` (`package.json`, `tsconfig.json`, `src/{index,naviermaritime.constants,naviermaritime.module,naviermaritime.service}.ts`).
- [x] T3 — Register `source-company-naviermaritime` in `site.enum.ts`, `packages/plugins/index.ts`, `tsconfig.base.json`, and `jest.config.js`.
- [x] T4 — Add unit tests in `packages/plugins/source-company-naviermaritime/__tests__/naviermaritime.service.spec.ts` covering the live HTML fixture, location parsing, host pinning, filters, and error/empty diagnostics.
- [x] T5 — Update `docs/index.md` and `docs/log.md`.
- [x] T6 — Run focused Jest tests, `tsc --noEmit`, and a live smoke scrape against `https://www.naviermaritime.com/careers` and `https://navierboat.com/careers`.
