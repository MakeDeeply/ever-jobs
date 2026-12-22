# Spec: 5151

| Field | Value |
| ----- | ----- |
| Spec ID | 5151 |
| Slug | source-company-labs_actor |
| Status | Done |
| Owner | Devin (for MakeDeeply) |

## Problem statement

Actor (`labs.actor` — robotics/autonomy for heavy equipment; Mountain
View, CA) lists open roles on `https://labs.actor/hiring`. The page is
a ~1 KB React SPA shell; the postings are not rendered into the served
HTML and no recognized ATS serves the board, so it needs a dedicated
company plugin.

## Scope

- New plugin `source-company-labs_actor`,
  `Site.LABS_ACTOR = 'labs_actor'` (the Spec 5069 domain derivation —
  `labs.actor` → `labs_actor`). `companyDomains: ['labs.actor']`
  declared to pre-claim the host.
- The hiring view is a webpack lazy chunk, so job data is reached by
  static fetches only — no headless render:
  1. GET the careers URL → extract `/static/js/main.{hash}.js` from the
     shell.
  2. GET the main bundle → extract the webpack chunk map
     (`{115:"bae9c619",…}[e]+".chunk.js"`) → candidate chunk URLs.
  3. GET chunks until one contains the jobs-array anchor
     (`=[{id:"…",title:"` — other chunks ship their own `[{id:…}]`
     literals such as the machine-spec array `{id:"excavator",name:…}`,
     so the anchor matches the job-entry shape), then parse entries by
     balanced-bracket slicing — the array literal is never evaluated.
- Entries carry `{id, title, team, location, type, summary,
  responsibilities[], requirements[]}` — verified live: 4 roles (GTM &
  Data Partnerships / Growth, Hardware Engineer / Hardware, Machine
  Learning Engineer - Policies / Autonomy, Deployed Software Engineer /
  Field).
- Per entry:
  - `id`/`atsId` = `labs_actor-{entry.id}` (native slugs: `gtm`,
    `hardware`, `ml`, `deployed`).
  - `team` → `department`.
  - `location` ("Mountain View, CA", or "Mountain View, CA · Travel")
    → the `·` tail is a qualifier, stripped before `parseLocationText`.
  - `type` ("Full-time · On-site", "Full-time · Field") →
    `extractJobType` for `jobType`, plus raw `employmentType`.
  - `description` composed from `summary` + `responsibilities` (site
    heading "What you will do") + `requirements` ("What we are looking
    for").
  - `jobUrl`/`jobUrlDirect` = the careers page — roles expand inline,
    no per-role pages exist.
  - `applyUrl` = the site's own per-role mailto:
    `lane@labs.actor` for teams Hardware/Growth,
    `shashi@labs.actor` otherwise, subject `"{title} — application"`.

## Non-goals

- No headless/browser rendering; the bundle data is complete.
- No `datePosted`, `compensation`, or per-role detail URLs — the site
  publishes none.
- No follow-through to the mailto target.

## Contracts

- `IScraper.scrape(ScraperInputDto) → JobResponseDto`.
- No chunk containing a jobs array → `JobResponseDto([])` with an
  `empty` diagnostic.

## Test plan

- Unit spec over a fixture slice of the real `848` chunk: entry count,
  field mapping, id shape, department/location/type mapping,
  description composition, per-team apply mailto routing, empty/
  invalid payload diagnostics, `searchTerm`/`location`/`resultsWanted`
  filters.

## Phase 2 (2026-12-22) — Dual-format hiring chunk, per-role URLs, and apply-mode detection

### Problem statement
The live hiring chunk moved role `title` and `slug` out of the roles array into a separate `JSON.parse('{...}')` metadata map merged by `id` (with a `"general"` entry present only in the map), switched to per-role `/hiring/<slug>` URLs and an on-page `#apply` form (`POST /api/career-application`), and added `requirementsHeading` and optional `niceToHave` fields. Because `LABS_ACTOR_JOBS_ARRAY_RE` required inline `title:"`, the plugin failed to match the hiring chunk and returned 0 jobs.

### Scope
- Support **both** the new split-map chunk shape and the legacy inline-title chunk shape in `source-company-labs_actor`:
  - Parse any `JSON.parse('{...}')` `{ [id]: { slug, title } }` metadata map in the hiring chunk (never `eval`).
  - Anchor the roles array on `=[{id:"...",(title|team):"` so both inline-title and split-map arrays match while still rejecting unrelated arrays like `{id:"excavator",name:...}`.
  - Merge `title` and `slug` from the metadata map by `id` (inline fields win when present). Entries that exist only in the map (e.g. `"general"`) are naturally excluded because iteration runs over the roles array.
  - Build `jobUrl`/`jobUrlDirect` as `<origin>/hiring/<slug>` when `slug` is present (preserving the caller's on-domain `companyUrl` origin/base path), falling back to `careersUrl` when no `slug` exists.
  - Detect the apply mechanism from the hiring chunk: when the chunk contains the on-page apply form (`/api/career-application` or `id:"apply"`), set `applyUrl` to `${jobUrl}#apply`; otherwise keep the legacy per-team `mailto:` CTA (`lane@labs.actor` for Hardware/Growth, `shashi@labs.actor` otherwise).
  - Strip `· ...` qualifiers from both `location` and `type` before `parseLocationText` / `extractJobType`, preserving raw `employmentType`.
  - Compose `description` using `requirementsHeading` when present (default `"What we are looking for:"`) and appending `"Nice to have:"` when `niceToHave` is non-empty.
  - Return a `fetch_error` diagnostic when the shell lacks a main bundle, the main bundle lacks a chunk map, or no chunk carries a parseable hiring array; return `empty` only when a recognized hiring chunk explicitly has zero roles or caller filters match zero roles.
  - Verified live: 6 named roles (`gtm`, `hardware`, `technician`, `ml`, `deployed`, `intern`).

### Phase 2 test plan
- Offline unit tests covering:
  - Live-shaped 6-role split-map chunk (`JSON.parse` metadata map + `"general"` excluded, `/hiring/<slug>` URLs, `#apply` URLs, `Mountain View, CA`, `Internship` + `Full-time` `jobType`, custom `requirementsHeading` + `niceToHave` on `technician`).
  - Legacy inline-title + `mailto:` chunk fixture (all existing assertions preserved).
  - Mixed/hybrid cases (e.g. split-map chunk with `mailto:` instead of `#apply` form, and on-domain `companyUrl` preserving origin for `/hiring/<slug>`).
  - `fetch_error` diagnostics on missing main bundle, missing hiring chunk, or oversized malformed array literal, and `empty` on a confirmed empty roles array or 0-match filter.
