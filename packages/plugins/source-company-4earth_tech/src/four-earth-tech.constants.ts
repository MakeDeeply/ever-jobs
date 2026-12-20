export const FOUR_EARTH_TECH_COMPANY_NAME = '4Earth';
export const FOUR_EARTH_TECH_ORIGIN = 'https://www.4earth.tech';
export const FOUR_EARTH_TECH_CAREERS_URL = `${FOUR_EARTH_TECH_ORIGIN}/careers`;
export const FOUR_EARTH_TECH_DEFAULT_TIMEOUT_SECONDS = 30;
/** Careers chunk referenced by the page shell (modulepreload link or script src). */
export const FOUR_EARTH_TECH_CHUNK_RE = /(?:src|href)="(\/assets\/Careers-[a-z0-9]+\.js)"/i;
/** Basename of an eligible 4Earth careers JS module. */
export const FOUR_EARTH_TECH_MODULE_FILENAME_RE = /^Careers-[a-z0-9_-]+\.js$/i;
/** `<script ... src="...">` tag attribute in the careers shell. */
export const FOUR_EARTH_TECH_SCRIPT_SRC_RE = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi;
/** `<link ... href="...">` tag in the careers shell (filtered to modulepreload/script). */
export const FOUR_EARTH_TECH_LINK_TAG_RE = /<link\b[^>]*>/gi;
/** `<a ... href="...">` tag in the careers shell for public job detail links. */
export const FOUR_EARTH_TECH_ANCHOR_HREF_RE = /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi;
/** Public job detail path on 4earth.tech: `/careers/<slug>`. */
export const FOUR_EARTH_TECH_DETAIL_PATH_RE = /^\/careers\/([a-z0-9][a-z0-9_-]*)\/?$/i;
/** Static `import ... from "..."` or `export ... from "..."` in a Careers module (bounded to stay linear). */
export const FOUR_EARTH_TECH_STATIC_FROM_RE =
  /\b(?:import|export)(?:\s+|(?=[{*]))[^"';\n\r]{0,200}?\bfrom\s*["']([^"']+)["']/g;
/** Side-effect static `import "..."` in a Careers module. */
export const FOUR_EARTH_TECH_SIDE_EFFECT_IMPORT_RE = /\bimport\s*["']([^"']+)["']/g;
/** Start of the embedded jobs array: `=[{id:"…"` — the binding name is minified. */
export const FOUR_EARTH_TECH_JOBS_ARRAY_RE = /=\s*\[\s*\{\s*id\s*:/;
/** Explicit empty jobs array binding (e.g. `export const jobs=[]`, `jobs:[]`, `jobs=[]`). */
export const FOUR_EARTH_TECH_EMPTY_JOBS_ARRAY_RE = /\bjobs\s*[:=]\s*\[\s*\]/;
/** Standalone minified Careers data module exporting a single empty array (e.g. `const E=[];export{E as jobs};`). */
export const FOUR_EARTH_TECH_EMPTY_DATA_MODULE_RE =
  /^\s*(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*\[\s*\]\s*;?\s*(?:export\s*(?:default\s+[A-Za-z_$][\w$]*|\{[^}]*\})\s*;?\s*)?$/;
/**
 * Hosts a caller-supplied `companyUrl` may point at — mirrors the plugin's
 * `companyDomains` (Spec 1689). Anything else is ignored in favour of
 * {@link FOUR_EARTH_TECH_CAREERS_URL}.
 */
export const FOUR_EARTH_TECH_ALLOWED_HOSTS: readonly string[] = ['4earth.tech'];
/**
 * Largest bracket-balanced literal sliced out of the careers chunk (Spec
 * 1689). The chunk is third-party JS; a literal past this size is treated as
 * malformed rather than scanned and regex-matched in full.
 */
export const FOUR_EARTH_TECH_MAX_LITERAL_CHARS = 1_000_000;
