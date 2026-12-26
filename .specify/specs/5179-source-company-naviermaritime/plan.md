# Plan: 5179 — source-company-naviermaritime

| Field | Value |
| --- | --- |
| Spec ID | 5179 |
| Slug | source-company-naviermaritime |
| Status | done |
| Owner | agent |
| Created | 2026-12-26 |

## Architecture

Self-contained company source plugin under `packages/plugins/source-company-naviermaritime/`:

- `package.json` — `@ever-jobs/source-company-naviermaritime`
- `tsconfig.json` — extends `../../../tsconfig.base.json`
- `src/naviermaritime.constants.ts` — canonical URLs, allowed hosts (`naviermaritime.com`, `navierboat.com`), selectors, regexes
- `src/naviermaritime.service.ts` — `@SourcePlugin({ site: Site.NAVIERMARITIME, name: 'Navier', category: 'company', companyDomains: ['naviermaritime.com', 'navierboat.com'] })`, `HttpClient` GET, Cheerio parser, location normalization, filtering, diagnostics
- `src/naviermaritime.module.ts` — NestJS module exporting `NavierMaritimeService`
- `src/index.ts` — barrel exports
- `__tests__/naviermaritime.service.spec.ts` — unit tests covering the captured live HTML fixture, multi-location and travel-suffix parsing, `companyUrl` host pinning, filtering/pagination, empty board, and HTTP errors

## Registration

Wire in the four standard places:
1. `packages/models/src/enums/site.enum.ts` — `NAVIERMARITIME = 'naviermaritime'`
2. `packages/plugins/index.ts` — import and append `NavierMaritimeModule` to `ALL_SOURCE_MODULES`
3. `tsconfig.base.json` — `@ever-jobs/source-company-naviermaritime` path alias
4. `jest.config.js` — matching `moduleNameMapper` entry

## Documentation

- Add Spec 5179 row to `docs/index.md`.
- Prepend changelog entry to `docs/log.md`.

## Verification

- Focused Jest suite: `npx jest packages/plugins/source-company-naviermaritime/__tests__/ --no-cache`
- Package TypeScript check: `npx tsc --noEmit -p packages/plugins/source-company-naviermaritime/tsconfig.json`
- Live smoke scrape via `ts-node` against `https://www.naviermaritime.com/careers` (and `companyUrl: 'https://navierboat.com/careers'`).
