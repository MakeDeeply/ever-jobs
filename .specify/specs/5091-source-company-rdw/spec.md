# Spec: 5091 — Source Company Plugin: RDW (Redwire Corporation)

| Field          | Value                                                   |
| -------------- | ------------------------------------------------------- |
| Spec ID        | 5091                                                    |
| Slug           | source-company-rdw                                      |
| Status         | in progress                                             |
| Owner          | agent                                                   |
| Created        | 2026-08-30                                              |
| Last updated   | 2026-12-20                                              |

## Problem

Redwire Corporation (`rdw.com`, legacy `redwirespace.com`) hosts jobs on `careers.rdw.com` using Clinch Talent / Rails + Stimulus. The site is server-rendered with JSON-LD `JobPosting` detail pages and is protected by AWS WAF (raw HTTP rejected), so it needs a headless-browser company plugin. The board is not a recognized ATS and therefore falls through `find-company-ats` as `needs company plugin`.

## Goals

Add `source-company-rdw` to ingest Redwire jobs via `BrowserPool` and map them to `JobPostDto`.

## Non-goals

- Handle `careers.edgeautonomy.io` off-domain board (out of scope).
- Convert descriptions to anything other than markdown.
- Generic Clinch Talent support.

## Contract

- `ScraperInputDto` support:
  - `companyDomain: ['rdw.com']` or `['redwirespace.com']` resolves to `Site.RDW`.
  - `companyUrl` can override the start URL.
  - `resultsWanted`, `offset`, `searchTerm`, `location`, `isRemote`, `jobType` filters apply post-scrape using existing helpers.
- Output: `JobResponseDto` with `jobs`, `total` count, and standard diagnostics on errors.
- `id` stable: `rdw-<requisitionId>` or `rdw-<clinchUuid>` fallback.
- `companyName`: `Redwire Corporation`.
- `companyDomains: ['rdw.com', 'redwirespace.com']` declared in plugin metadata so both canonical and legacy domains resolve.

## Data mapping

Search page (`https://careers.rdw.com/jobs/search?page=N`):
- Pagination: `nav[aria-label="Pagination"] a[href^="/jobs/search?page="]`.
- Job cards: `article.col-12.job-search-results-card-col`.
  - Title & detail URL: `h3.card-title.job-search-results-card-title a`.
  - Requisition ID: `.job-component-requisition-identifier span`.
  - Workplace type: `.job-component-workplace-type span` (text `Remote`/`Hybrid`/`On Site`, `data-value` `remote`/`hybrid`/`on_site`).
  - Location: `.job-component-location span`.
  - Department: `.job-component-department span`.
  - Summary: `p.job-search-results-summary`.

Detail page JSON-LD (`script[type="application/ld+json"] @type JobPosting`):
- `title`, `description` (HTML), `datePosted`, `validThrough`, `employmentType`, `hiringOrganization.logo`.
- `identifier.value` (Clinch UUID).
- `jobLocation[].address` with `addressLocality`, `addressRegion` (full US state names or `Remote`), `postalCode`, `addressCountry` (two-letter code).

Title prefix normalization:
- `Temporary ` -> `JobType.TEMPORARY`.
- `Contract - ` / `Contractor, ` / `Contractor – ` -> `JobType.CONTRACT`.
- `Intern – ` / `Internship ` -> `JobType.INTERNSHIP`.
- `Hybrid, ` / `Remote, ` / `On Site, ` -> `workFromHomeType`, with `isRemote` only when prefix or card data is `Remote`.
- Strip prefix with `^(Contractor|Contract|Temporary|Internship|Intern|Hybrid|Remote|On[- ]?Site)\s*[,–—-]\s+`.

Location normalization:
- `addressCountry` maps to `Country` enum when available.
- Remote: `addressRegion === 'Remote'` with empty `addressLocality` sets `isRemote: true` and country from `addressCountry`.
- US: convert full state name in `addressRegion` to two-letter code via `getStateCode`; `addressLocality` -> city.
- Non-US: `addressLocality` + `addressCountry`.

## Risks & mitigations

- WAF blocks raw HTTP: use `BrowserPool.getPage({ proxy, stealth: true, headful: true })`.
- Detail pages are slow to fetch: sequential `page.goto` per detail to avoid rate limiting.
- `employmentType` JSON-LD always `FULL_TIME`: derive `jobType` and `workFromHomeType` from title and card `workplace-type` instead.
- Detail page may have slug-only URL without UUID: fallback to requisition id for `id`.

## Test plan

- Fixture-based Jest unit tests for:
  - Search page pagination and card extraction.
  - Detail page JSON-LD parsing.
  - Title prefix normalization (contractor, temporary, intern, hybrid, remote, on-site).
  - US and non-US location mapping; remote handling.
  - Error classification on `BrowserPool` failure.
  - Phase 2: AWS WAF / access challenge detection on search page 1 (`blocked`), search page 2 (partial with 10 of 96 expected), and detail pages (rejected before `toJobPost()`).
  - Phase 2: `.table-counts` range/total parsing, query-param preservation, repeated-page loop guard, missing next link with jobs outstanding, final partial page, real empty board, detail timeout, intentional `resultsWanted` limit, and filtered match on a later page.
  - Phase 2: In-memory retry progress resume across pages 2..10 without re-fetching page 1 or successful details, TTL expiry, query/board change reset, forced refresh (`include_raw`), and discard on completion/conflict.

## Phase 2 — WAF challenge detection, completeness diagnostics, and retry resume

- **Response & challenge inspection (`fetchHtml`)**: Keep `BrowserPool.navigate()`, allowed-host checks, crawl policy, timeouts, and bounded retries. Inspect the navigation response (status and headers such as `x-amzn-waf-action`) together with the rendered HTML. Identify AWS WAF and generic access challenges from response metadata and page content; HTTP 202 alone without challenge markers does not establish a challenge. Reject challenged pages with a `blocked`-classifying error.
- **Pagination (`.table-counts` + links)**: In `parseSearchPage()` and `hasNextPage()`, read `Displaying <start> - <end> of <total>` from `.table-counts` as well as `nav[aria-label="Pagination"]`. Use the next link and current page when available, preserve query parameters, and keep each page number distinct.
- **Completeness tracking**: Track unique listings separately from successful detail fetches. When the board promises more results (via `total` or a next link), stop with a diagnostic on an empty page, repeated-only cards, a missing next page, or an unexplained shortfall. Never loop on a repeated page. Accept a valid final page without a total when the listing structure and end of pagination are clear. Preserve `unfilteredBudget()` when the caller explicitly requests a subset.
- **Detail page challenge rejection**: Reject challenged detail pages before `toJobPost()` can substitute the card summary. Preserve legitimate detail pages that lack JSON-LD. Keep existing job IDs, location handling, and deduplication.
- **In-memory retry progress**: Retain successful search pages and detail records in memory (bounded, with TTL) keyed by board start URL and query context, separate from completed search cache entries. On a permitted retry, reuse valid cached pages/details (preserving original fetch timestamp) and fetch only missing or failed pages/details. Discard progress on TTL expiry, forced refresh (`include_raw` raw capture active), board/query change, conflicting page range/total, or completion.

## References

- `source-company-terminusindustrials` for Cheerio parsing pattern.
- `source-company-truemetalsupply` for `BrowserPool` usage.
- `JobPostDto`, `LocationDto`, `getJobTypeFromString`, `parseLocationList`, `decodeHtmlEntities`, `markdownConverter` in `@ever-jobs/common`.
