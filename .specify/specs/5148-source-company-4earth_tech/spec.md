# Spec: 5148

| Field | Value |
| ----- | ----- |
| Spec ID | 5148 |
| Slug | source-company-4earth_tech |
| Status | Done |
| Owner | Devin (for MakeDeeply) |

## Problem statement

4Earth (`4earth.tech` — cleantech / resource-recovery hardware; Marietta,
GA) lists open roles on `https://www.4earth.tech/careers`, a React/Vercel
site. The SSR HTML carries truncated job cards; the full postings live in
a `const E=[…]` jobs array inside the `/assets/Careers-{hash}.js` chunk.
No recognized ATS serves the board, so it needs a dedicated company
plugin.

## Scope

- New plugin `source-company-4earth_tech`, `Site.FOUR_EARTH_TECH =
  '4earth_tech'` (the Spec 5069 domain derivation — `.tech` kept, dot →
  underscore; the enum member name cannot start with a digit).
  `companyDomains: ['4earth.tech']` declared to pre-claim the host.
- Plain-HTTP GETs via `createHttpClient`, no headless:
  1. `GET /careers` → extract distinct `/careers/<slug>` job detail links
     (when present) and all eligible `/assets/Careers-{hash}.js` script
     and `modulepreload` URLs.
  2. `GET` each required `Careers-*.js` module at most once, also
     following direct static relative imports of other `Careers-*.js`
     modules (resolved relative to the importing module and pinned to
     `FOUR_EARTH_TECH_ALLOWED_HOSTS`). Stop once the jobs array accounts
     for all discovered job links (or as soon as a valid jobs array is
     found in the older single-module inline format with no detail links).
     Never follow unrelated vendor/framework imports and never execute
     downloaded JavaScript.
- The array is a minified JS literal; the binding name changes per
  deploy. Extraction locates `=[{id:"…"` and takes a balanced-bracket
  slice (bounded by `FOUR_EARTH_TECH_MAX_LITERAL_CHARS`), then splits
  top-level `{…}` objects and reads fields by key — never `eval`/`Function`.
  Distinguishes a display module without a jobs array from an explicit
  empty jobs array (`=[]`) or a malformed/oversized literal.
- Entry shape: `{id, title, location, type, mission, roleIntro,
  roleSummary, rolePoints[], sections[{heading, isList?, items[]}],
  whySection}`.
- `description` is composed as plain text: `mission`, `roleIntro`,
  `roleSummary`, `rolePoints` bullets, each section heading with its
  items (`{label, text}` pairs rendered `Label: text`, string items as
  bullets), then `whySection`.
- `id` = `4earth_tech-{entry.id}`; `atsId` = `{entry.id}` (native slugs,
  e.g. `electrical-systems-engineer`).
- `location` → `parseLocationText`; `type` → `extractJobType` for
  `jobType` plus raw `employmentType`.
- `jobUrl`/`jobUrlDirect`/`applyUrl` = the matching public detail link
  (`/careers/<slug>`) when present on the careers page; otherwise falls
  back to the careers page URL for the older inline format.
- Completeness & diagnostics (checked before applying `searchTerm`,
  `location`, `offset`, `resultsWanted`):
  - Deduplicate identical repeated records; report conflicting duplicate
    IDs, missing/unresolved detail link IDs, malformed literals, missing
    data modules, and refused external `Careers-*.js` imports as
    incomplete (`fetch_error` or the classified fetch error) with module,
    cause, received count, and expected count when known.
  - Return `empty` only when a recognized careers module explicitly
    confirms zero openings (or when a complete crawl has zero matches
    after caller filters). Missing scripts or missing job data never
    return `empty`.
  - When usable jobs remain alongside an incomplete crawl, return those
    jobs with the diagnostic so `JobsService.settledDiagnostic()` reports
    `partial`; when filters remove all usable jobs from an incomplete
    crawl, preserve the failure diagnostic rather than `empty`.
- GraphQL cache parity (`apps/api/src/jobs/jobs.resolver.ts`): mirror
  `JobsController`'s single-source guard so a single-source `partial` or
  failed result is not cached.

## Non-goals

- No headless rendering — the full payload is in the static chunk.
- No `datePosted`, `compensation`, or `department` — not published.
- No apply deep-link — applications are a modal form on the careers
  page itself.

## Contracts

- Input: `companyUrl` (defaults to `https://www.4earth.tech/careers`),
  optional `searchTerm`, `location`, `resultsWanted`, `offset`,
  `requestTimeout`, `proxies`, `caCert`.
- Output: `JobResponseDto` of `JobPostDto` rows as above, or a
  `ScrapeDiagnostics` (`empty` / classified error).

## Test plan

- Unit tests against checked-in fixtures (careers shell + Careers chunk):
  - parses both roles with title/location/type;
  - composes a multi-part `description` containing mission, role
    sections, and the why-section;
  - ids derive `4earth_tech-{entry.id}`;
  - `jobUrl`/`applyUrl` point at the careers page;
  - missing chunk link or empty array → `empty` diagnostics;
  - fetch failure → `classifyScrapeError` diagnostics;
  - `searchTerm`/`location`/`resultsWanted` filtering honored.
