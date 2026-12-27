# Spec: 5179 — source-company-naviermaritime

| Field | Value |
| --- | --- |
| Spec ID | 5179 |
| Slug | source-company-naviermaritime |
| Status | draft |
| Owner | agent |
| Created | 2026-12-26 |

## Problem

Navier's careers page (`https://www.naviermaritime.com/careers`, with `https://navierboat.com/careers` 301-redirecting to the canonical domain) lists open roles directly in static Webflow HTML without an external ATS. No source plugin covers `naviermaritime.com` or `navierboat.com`, so Navier's open roles are invisible to callers.

## Scope

- New `source-company-naviermaritime` plugin (`Site.NAVIERMARITIME = 'naviermaritime'`, `companyDomains: ['naviermaritime.com', 'navierboat.com']`).
- Single plain-HTTP `GET` of `https://www.naviermaritime.com/careers` (or a caller-supplied `companyUrl` pinned to `naviermaritime.com` / `navierboat.com`) via `@ever-jobs/common`'s `createHttpClient` with `allowedRedirectHosts` pinned to `['naviermaritime.com', 'navierboat.com']`.
- Cheerio parse of `div.career-role` cards into `JobPostDto[]`, with standard `searchTerm`, `location`, `offset`, and `resultsWanted` filtering and `ScrapeDiagnostics`.
- 4-place plugin registration (`site.enum.ts`, `packages/plugins/index.ts`, `tsconfig.base.json`, `jest.config.js`).
- Unit tests against a captured HTML fixture plus edge cases (location parsing, multi-location / travel suffixes, host pinning, empty/error states, filters).

## Non-goals

- Browser rendering or Playwright fallback (the Webflow page serves full static HTML on direct HTTP GET; verified live: 5 roles).
- Submitting or scraping the generic `/contact?topic=Careers` Webflow form (it carries no per-role description beyond the careers card).
- Scraping non-careers pages (`/commercial`, `/defense`, `/about`, `/pioneer`).

## Contracts

### Request

- Default URL: `https://www.naviermaritime.com/careers`.
- Caller `input.companyUrl`: pinned to `['naviermaritime.com', 'navierboat.com']` via `pinUrlToHosts(..., { upgradeHttp: true })`; off-domain or malformed URLs are ignored with a debug log in favour of the default URL.
- HTTP redirects are pinned via `allowedRedirectHosts: ['naviermaritime.com', 'navierboat.com']`.

### Source HTML shape (verified live: 5 roles)

Each role is rendered as a `div.career-role`:

```html
<div class="career-role">
  <p class="eyebrow career-role-title">
    Senior Naval Architect · Engineering · Alameda, California
  </p>
  <p class="lede career-role-lede">
    Design the hulls and foils of the 45 to 180 ft vessels...
  </p>
  <a class="btn solid career-role-btn w-button"
     href="/contact?topic=Careers&amp;role=Senior%20Naval%20Architect">
    Apply →
  </a>
</div>
```

### Mapping to `JobPostDto`

- `p.career-role-title` is split on middot (`·`, plus `•` / `|` defensively):
  - Segment 0 → `title` (falls back to `role` query parameter on `a.career-role-btn[href]` if needed; card skipped if empty).
  - Segment 1 (when ≥ 3 segments) → `department`.
  - Last segment (when ≥ 2 segments) → location text.
- Location parsing:
  - Split multi-location phrases on `\s+or\s+` (e.g. `Washington, D.C. or Alameda, California` → two `LocationDto` entries).
  - Strip trailing qualifier phrases such as `, with travel` before calling `parseLocationText()`.
  - `location` = `locations[0] ?? null`; `locations` populated when non-empty.
- `description`: normalized plain text from `p.career-role-lede` (omitted when empty).
- `jobUrl` / `jobUrlDirect` / `applyUrl`: resolved `a.career-role-btn[href]` against the careers page origin (pinned to allowed hosts; falls back to the careers page URL if missing or off-domain).
- `id`: `naviermaritime-${slug(title)}` (deduplicated with `-2`, `-3`, … if duplicate titles appear); `atsId`: `${slug(title)}`.
- `site`: `Site.NAVIERMARITIME`, `atsType`: `'naviermaritime'`, `companyName`: `'Navier'`, `companyUrl`: `'https://www.naviermaritime.com'`.

### Diagnostics & Filtering

- 0 parsed roles → `new JobResponseDto([], new ScrapeDiagnostics('empty', 'no career roles on the Navier careers page'))`.
- Errors → `new JobResponseDto([], classifyScrapeError(error))`.
- `searchTerm` matches `title`, `department`, or `description` (case-insensitive substring).
- `location` matches any `loc.displayLocation()` (case-insensitive substring).
- `offset` / `resultsWanted` slice the filtered list (defaults `0` / `100`).
