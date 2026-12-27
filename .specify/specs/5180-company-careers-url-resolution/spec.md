# Spec 5180 — Company Careers URL Resolution (`resolveCareersUrl`)

| Field | Value |
| --- | --- |
| Spec ID | 5180 |
| Status | In Progress |
| Date | 2026-12-27 |
| Owner | ever-jobs |

## 1. Problem Statement

Company plugins (`source-company-*`) already hardcode their canonical careers page or API endpoint, yet 32 plugins that accept an optional `input.companyUrl` have three inconsistencies:

1. **Homepage / bare-domain URLs break:** 19 host-pinned plugins and 11 unpinned plugins pass `input.companyUrl` straight to `HttpClient.get()` when a caller supplies `https://<domain>/` or `<domain>`, fetching the marketing homepage (0 jobs) instead of the careers page.
2. **Off-domain URLs are silently ignored (or unpinned):** Spec 1689 adopted a "pin-or-ignore" policy that logged off-domain `companyUrl` values at `debug` and silently fell back to the canonical URL, hiding caller mistakes and domain changes. Twelve additional company plugins did not pin `input.companyUrl` or pass `allowedRedirectHosts` at all.
3. **Non-canonical same-host paths are silent:** When a caller specifies a non-root path on a valid company host that differs from the plugin's canonical careers URL, the caller receives no indication that a non-canonical path was fetched (nor what was passed vs canonical when 0 jobs or errors occur).

Additionally, `JobsService.scrapeOne` counts any response with `jobs.length > 0` and a non-null `diagnostics` object as metric status `partial`, even when `diagnostics.reason === 'ok'`.

## 2. Scope

### 2.1 Shared Helpers in `@ever-jobs/common`

Add two helpers in `packages/common/src/utils/url-guard.ts` (re-exported via `@ever-jobs/common`):

1. **`resolveCareersUrl(requested, canonicalUrl, allowedHosts, opts?)`** (built on `pinUrlToHosts`):
   - **Omitted / empty `companyUrl`:** returns `{ ok: true, url: canonicalUrl }`.
   - **Invalid, malformed, non-http(s), internal/private, credential-bearing, or off-domain `companyUrl`:** returns `{ ok: false, diagnostics: new ScrapeDiagnostics('bad_input', ...) }` naming the redacted passed host/path and the expected `allowedHosts` plus `canonicalUrl`. This replaces Spec 1689's "pin-or-ignore" rule for off-domain `companyUrl` values, including in multi-source searches.
   - **Valid host in `allowedHosts` with bare domain or root path (`/` with no query string):** returns `{ ok: true, url: canonicalUrl }`.
   - **Valid host in `allowedHosts` with explicit non-root path (or query string):**
     - Compare normalized URLs ignoring `http:`→`https:`, leading `www.`, trailing `/`, and `#fragment`.
     - If a query string is present on a non-root path, treat it as non-canonical so it is fetched as passed with a warning.
     - If it matches `canonicalUrl`, returns `{ ok: true, url: canonicalUrl }`.
     - Otherwise returns `{ ok: true, url: pinnedUrl, warning }` where `warning` includes both the redacted passed URL (host + path only — never credentials or query strings, e.g. `mundane.co/jobs` for `https://mundane.co/jobs?token=abc`) and the canonical URL.
2. **`applyCareersUrlWarning(response, warning)`**:
   - When `warning` is absent, returns `response` unchanged.
   - When `response.diagnostics` is present, appends `warning` to `diagnostics.detail` (preserving `reason`).
   - When `response.diagnostics` is absent and `response.jobs.length > 0`, attaches `new ScrapeDiagnostics('ok', warning)`.
   - When `response.diagnostics` is absent and `response.jobs.length === 0`, attaches `new ScrapeDiagnostics('empty', warning)`.

### 2.2 `JobsService.scrapeOne` Metric Fix

Update `apps/api/src/jobs/jobs.service.ts` so `scraperRequestsTotal` records `status: 'success'` when `!outcome || outcome === 'ok'`, matching `settledDiagnostic`'s existing handling of `diag.reason === 'ok'`.

### 2.3 Migrated Company Plugins (32 total)

- **20 previously pinned plugins:**
  `4earth_tech`, `ampflame`, `buildnebula`, `changrobotics_ai`, `comma_ai`, `getmaxspace`, `int-dyn`, `labs_actor`, `minervahumanoids`, `mundane_co`, `naviermaritime`, `pulsespace`, `revoy`, `soundryx`, `tau-robotics`, `thermwood`, `thoron_us`, `wercomfg`, `xgsenergy`, `xlight`.
- **12 previously unpinned plugins (also adding `allowedRedirectHosts` to `createHttpClient`):**
  `argospace`, `atlasspace`, `cascade_space`, `deftai_co`, `gengalactic`, `hlaboratories`, `kyberlabs_ai`, `launchpadbuild_ai`, `renewmfgsol`, `syncere`, `thespaceportcompany`, `thinkorbital`.
- **Fixed-endpoint plugins (`buildnebula`, `minervahumanoids`, `hlaboratories`):**
  Use the company's careers page URL as `canonicalUrl` for validation and non-canonical path comparison, while continuing to fetch their fixed JSON/API content endpoint on the pinned origin.

## 3. Non-Goals / Deliberately Excluded

- **`source-company-rdw`, `source-company-trossenrobotics`, and `source-company-stratolaunch`** also read `input.companyUrl` but implement custom search/board URL logic; they are deliberately excluded from this spec.
- Migrating `source-company-mundane_co`'s extraction/JSON-LD/detail-partial logic is tracked in a subsequent PR; here it receives only the `resolveCareersUrl` migration alongside the other 31 plugins.
- Plugins that ignore `input.companyUrl` (1,627 ATS-delegating or fixed-URL company plugins) are out of scope.

## 4. Contracts & Redaction

- Redacted display of passed URLs in warnings and `bad_input` diagnostics MUST expose only `host + pathname` (never `user:pass@`, never `?query`, never `#fragment`). Unparseable values render as `<unparseable>`.
- When `resolveCareersUrl` returns `{ ok: false, diagnostics }`, the plugin returns `new JobResponseDto([], resolved.diagnostics)` immediately without issuing any HTTP or browser request.

## 5. Test Plan

1. Unit tests in `packages/common/__tests__/url-guard.spec.ts` for `resolveCareersUrl` and `applyCareersUrlWarning` covering:
   - omitted/empty, bare domain, root homepage `/`, legacy/alias domain in `allowedHosts`;
   - canonical match ignoring `http:`→`https:`, `www.`, trailing `/`, `#fragment`;
   - non-canonical path and non-root query string returning warning with host+path only (verifying query tokens and credentials are never included);
   - off-domain, malformed, private IP, credential-bearing URLs returning `bad_input` without leaking credentials/queries;
   - `applyCareersUrlWarning` on jobs>0 (`ok`), jobs===0 (`empty`), and existing diagnostics (appended `detail`).
2. Unit test in `apps/api/src/jobs/__tests__/jobs.service.spec.ts` verifying `scraperRequestsTotal` increments with `status: 'success'` (not `'partial'`) when a plugin returns jobs alongside `ScrapeDiagnostics('ok', ...)`.
3. Update existing Spec 1689 off-domain fallback tests in the migrated plugins to assert `bad_input` (and zero HTTP calls), and verify bare-domain/homepage resolution + non-canonical warning propagation across migrated plugin specs.
