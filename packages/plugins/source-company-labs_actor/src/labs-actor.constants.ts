export const LABS_ACTOR_COMPANY_NAME = 'Actor';
export const LABS_ACTOR_ORIGIN = 'https://labs.actor';
export const LABS_ACTOR_CAREERS_URL = `${LABS_ACTOR_ORIGIN}/hiring`;
export const LABS_ACTOR_DEFAULT_TIMEOUT_SECONDS = 30;
/** Main bundle referenced by the SPA shell. */
export const LABS_ACTOR_MAIN_JS_RE = /src="(\/static\/js\/main\.[0-9a-f]+\.js)"/i;
/**
 * Webpack runtime chunk map inside `n.u=e=>"static/js/"+e+"."+{…}[e]+".chunk.js"`.
 * Group 1 is the `{115:"bae9c619",…}` id→hash map body.
 *
 * The separator is `\s*(?:,\s*)?` rather than the fork's `\s*,?\s*` (Spec
 * 1689): with no comma, the two `\s*` could split a whitespace run k+1 ways
 * per pair, so a map that fails to match backtracked exponentially.
 */
export const LABS_ACTOR_CHUNK_MAP_RE =
  /\{((?:\d+:"[0-9a-f]+"\s*(?:,\s*)?)+)\}\s*\[\s*\w+\s*\]\s*\+\s*"\.chunk\.js"/;
export const LABS_ACTOR_CHUNK_PAIR_RE = /(\d+):"([0-9a-f]+)"/g;
/** Most chunks to fetch while looking for the hiring chunk. */
export const LABS_ACTOR_MAX_CHUNKS = 15;
/**
 * Start of the embedded jobs array: supports both the legacy inline-title shape
 * (`=[{id:"…",title:"`) and the split-map shape (`=[{id:"…",team:"`, where
 * `title`/`slug` live in a sibling `JSON.parse('{...}')` map). Other chunks
 * ship their own `[{id:…}]` literals (e.g. `{id:"excavator",name:…}`), so the
 * anchor still requires a job-entry second field (`title` or `team`).
 */
export const LABS_ACTOR_JOBS_ARRAY_RE =
  /=\s*\[\{\s*id\s*:\s*["'][^"']*["']\s*,\s*(?:title|team)\s*:\s*["']/;
/**
 * Detects an explicit empty jobs array chained with `.map(` inside a recognized
 * hiring chunk (matching the live `[...].map(...)` shape without tripping on
 * unrelated `=[]` initializers like `useState([])`).
 */
export const LABS_ACTOR_EMPTY_JOBS_ARRAY_RE = /=\s*\[\s*\]\s*\.map\s*\(/;
/** Detects the current on-page `#apply` form (`/api/career-application`). */
export const LABS_ACTOR_APPLY_FORM_RE =
  /\/api\/career-application|\bid\s*:\s*["']apply["']/;
/** Apply mailbox by team — the site's own rule (Hardware/Growth go to lane@). */
export const LABS_ACTOR_APPLY_DEFAULT_EMAIL = 'shashi@labs.actor';
export const LABS_ACTOR_APPLY_LANE_EMAIL = 'lane@labs.actor';
export const LABS_ACTOR_APPLY_LANE_TEAMS = new Set(['hardware', 'growth']);
/**
 * Hosts a caller-supplied `companyUrl` may point at — mirrors the plugin's
 * `companyDomains` (Spec 1689). Anything else is ignored in favour of
 * {@link LABS_ACTOR_CAREERS_URL}.
 */
export const LABS_ACTOR_ALLOWED_HOSTS: readonly string[] = ['labs.actor'];
/**
 * Largest bracket-balanced literal sliced out of a chunk (Spec 1689). Chunks
 * are third-party JS; a literal past this size is treated as malformed rather
 * than scanned and regex-matched in full.
 */
export const LABS_ACTOR_MAX_LITERAL_CHARS = 1_000_000;
