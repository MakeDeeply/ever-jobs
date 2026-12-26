export const NAVIERMARITIME_COMPANY_NAME = 'Navier';
export const NAVIERMARITIME_ORIGIN = 'https://www.naviermaritime.com';
export const NAVIERMARITIME_CAREERS_URL = `${NAVIERMARITIME_ORIGIN}/careers`;
export const NAVIERMARITIME_DEFAULT_TIMEOUT_SECONDS = 30;

/**
 * Hosts this plugin may fetch — covers the canonical domain (`naviermaritime.com`)
 * and the legacy rebrand domain (`navierboat.com`, which 301-redirects here).
 */
export const NAVIERMARITIME_ALLOWED_HOSTS: readonly string[] = [
  'naviermaritime.com',
  'navierboat.com',
];

export const NAVIERMARITIME_ROLE_SELECTOR = 'div.career-role';
export const NAVIERMARITIME_TITLE_SELECTOR = 'p.career-role-title';
export const NAVIERMARITIME_LEDE_SELECTOR = 'p.career-role-lede';
export const NAVIERMARITIME_APPLY_BTN_SELECTOR = 'a.career-role-btn';

export const NAVIERMARITIME_SEGMENT_SPLIT_RE = /\s*[·•|]\s*/;
export const NAVIERMARITIME_LOCATION_OR_SPLIT_RE = /\s+or\s+/i;
export const NAVIERMARITIME_TRAVEL_SUFFIX_RE = /,?\s+with\s+travel\b.*$/i;
