import type { DescriptionDepth } from '@ever-jobs/models';

export interface DescriptionDepthBudgetOptions {
  /**
   * Budget used when `descriptionDepth` is unset (`undefined`).
   * Pass the plugin's existing default (e.g. `Infinity` or `jobs.length` when
   * the plugin normally fetches details for every listing, or a numeric cap
   * like `25` / `50` when it already caps detail fetches).
   */
  defaultBudget: number;
  /**
   * Optional hard ceiling applied to `'detail-25'` and `'detail-all'`
   * (e.g. `resultsWanted` or a plugin-specific safety cap).
   */
  maxBudget?: number;
}

/**
 * Returns `true` when the caller explicitly requested board-only mode
 * (`descriptionDepth === 'board'`), meaning zero per-job detail requests.
 */
export function isBoardOnlyDepth(
  descriptionDepth: DescriptionDepth | string | undefined,
): boolean {
  return descriptionDepth === 'board';
}

/**
 * Resolve how many per-job detail requests a plugin should perform for a given
 * `ScraperInputDto.descriptionDepth` (Spec 5177).
 *
 * - `'board'` → `0` (make no per-job detail requests)
 * - `'detail-25'` → `Math.min(25, maxBudget)`
 * - `'detail-all'` → `maxBudget` (or `Number.MAX_SAFE_INTEGER` when omitted)
 * - `undefined` → `defaultBudget` (preserves each plugin's existing unset default)
 */
export function resolveDescriptionDepthBudget(
  descriptionDepth: DescriptionDepth | string | undefined,
  options: DescriptionDepthBudgetOptions,
): number {
  const cap =
    options.maxBudget !== undefined && Number.isFinite(options.maxBudget)
      ? Math.max(0, Math.floor(options.maxBudget))
      : Number.MAX_SAFE_INTEGER;

  if (descriptionDepth === 'board') {
    return 0;
  }
  if (descriptionDepth === 'detail-25') {
    return Math.min(25, cap);
  }
  if (descriptionDepth === 'detail-all') {
    return cap;
  }
  if (!Number.isFinite(options.defaultBudget)) {
    return cap;
  }
  return Math.max(0, Math.min(Math.floor(options.defaultBudget), cap));
}
