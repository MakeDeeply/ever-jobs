# Tasks 5176 — `not_found` ScrapeReason & Board-Level 404/410 Diagnostics

- [x] **T1:** Add `'not_found'` to `ScrapeReason` and `ACTIONABLE_SCRAPE_REASONS`, and map 404/410/`not found` in `classifyScrapeError()` (`packages/models`).
- [x] **T2:** Update `packages/models` tests, `apps/api` docs & `search-completeness` tests, and `scripts/scaffold-ats-delegate-company-source.ts` + its spec.
- [x] **T3:** Fix swallowed board-level 404/410/4xx and vendor nonexistent-board stubs across `source-ats-*` plugins (splitting 403 → `'blocked'`, 404/410 → `'not_found'`, other 4xx → `'bad_input'`, without throwing or affecting detail-page 404s).
- [x] **T4:** Update affected plugin unit tests asserting `bad_input` or bare empty on 404/410 board responses.
- [x] **T5:** Update `docs/index.md` and `docs/log.md`, run Jest + `tsc --noEmit` + `npm run lint:docs`, commit, push, open PR, and verify CI.
