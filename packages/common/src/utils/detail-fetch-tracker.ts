import {
  ScrapeDiagnostics,
  classifyScrapeError,
  preferRefusalError,
  refusalFromScrapeError,
} from '@ever-jobs/models';
import { sanitizeErrorText } from '../http/raw-capture';
import { describeUrlHostPathForLog } from './url-guard';

/** Maximum length of `ScrapeDiagnostics.detail` produced by `DetailFetchTracker`. */
export const DETAIL_FETCH_MAX_DETAIL_CHARS = 300;

/** Matches HTTP 503 / Service Unavailable in error messages lacking a numeric status. */
const SERVICE_UNAVAILABLE_TEXT = /\b503\b|service unavailable/i;

/**
 * Extract a numeric HTTP response status from an Axios-like error object,
 * strictly from `err.response.status` (never from free-text message parsing).
 */
export function httpStatusOf(err: unknown): number | undefined {
  const status = (err as { response?: { status?: unknown } } | null | undefined)?.response?.status;
  return typeof status === 'number' && Number.isFinite(status) ? status : undefined;
}

/** Whether `err` carries an HTTP 404 or 410 response status. */
export function isGoneHttpError(err: unknown): boolean {
  const status = httpStatusOf(err);
  return status === 404 || status === 410;
}

/**
 * Whether `err` indicates the host is pushing back (a refusal under
 * `refusalFromScrapeError` or HTTP 503 Service Unavailable).
 */
export function isRefusalOr503Error(err: unknown): boolean {
  if (err === undefined || err === null) return false;
  const status = httpStatusOf(err);
  if (status === 503) return true;
  if (refusalFromScrapeError(err) !== null) return true;
  if (typeof status !== 'number') {
    const msg = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
    if (SERVICE_UNAVAILABLE_TEXT.test(msg)) return true;
  }
  return false;
}

/**
 * Tracks per-job detail-page HTTP fetches during a company plugin scrape and
 * produces a single `ScrapeDiagnostics` entry (Spec 5181).
 *
 * Counting rules:
 * - Count only HTTP detail requests actually made (call `recordSuccess()` or
 *   `recordError(err, url)` once per request).
 * - HTTP 404 and 410 (strictly by `response.status`) count as `gone`, not
 *   `failed`, so isolated stale links do not mark a scrape `'partial'`.
 * - Non-gone failures select the reported error via `preferRefusalError` so a
 *   later 429/503/401/403/407/challenge/`rate_limited`/`blocked` supersedes an
 *   earlier 502 or timeout.
 * - Pass `producedJobs` measured **before** applying `applyInput` filters.
 */
export class DetailFetchTracker {
  private _attempted = 0;
  private _failed = 0;
  private _gone = 0;
  private _reportedError: unknown = undefined;
  private _reportedUrl: string | undefined = undefined;
  private _firstGoneUrl: string | undefined = undefined;

  get attempted(): number {
    return this._attempted;
  }

  get failed(): number {
    return this._failed;
  }

  get gone(): number {
    return this._gone;
  }

  get reportedError(): unknown {
    return this._reportedError;
  }

  /** Record a completed detail HTTP request that did not fail. */
  recordSuccess(): void {
    this._attempted += 1;
  }

  /**
   * Record a rejected detail HTTP request.
   * HTTP 404/410 (by `response.status`) increments `gone`; all other errors
   * increment `failed` and update the reported error via `preferRefusalError`.
   */
  recordError(err: unknown, detailUrl?: string): void {
    this._attempted += 1;
    if (isGoneHttpError(err)) {
      this._gone += 1;
      if (this._firstGoneUrl === undefined && detailUrl) {
        this._firstGoneUrl = detailUrl;
      }
      return;
    }

    this._failed += 1;
    const prev = this._reportedError;
    // Prefer a hard refusal (429/401/403/407/challenge/rate_limited/blocked)
    // over an earlier 503 so multi-location stops still fire when
    // EVER_JOBS_SEARCH_STOP_ON_503=false.
    const chosen =
      prev !== undefined &&
      refusalFromScrapeError(prev) === null &&
      refusalFromScrapeError(err) !== null
        ? err
        : preferRefusalError(prev, err);
    this._reportedError = chosen;
    if (chosen === err && prev !== err) {
      this._reportedUrl = detailUrl;
    }
  }

  /**
   * Build the final diagnostic from recorded outcomes and `producedJobs`
   * (measured before `applyInput` filtering). First matching rule wins:
   *
   * 1. `failed > 0` and reported error is a refusal or 503 → classified reason, even with jobs.
   * 2. `failed > 0` and `producedJobs > 0` → `'partial'`, even if filters later remove every job.
   * 3. `failed > 0` and `producedJobs === 0` → classified error.
   * 4. `failed === 0`, all attempted pages gone, `producedJobs > 0` → `'partial'`.
   * 5. `failed === 0`, all attempted pages gone, `producedJobs === 0` → `'fetch_error'` (listing is live).
   * 6. Otherwise → `undefined`.
   */
  toDiagnostics(producedJobs: number): ScrapeDiagnostics | undefined {
    if (this._failed > 0) {
      const classified =
        refusalFromScrapeError(this._reportedError) ?? classifyScrapeError(this._reportedError);
      const detail = this.formatFailureDetail(classified);
      if (isRefusalOr503Error(this._reportedError)) {
        return new ScrapeDiagnostics(classified.reason, detail);
      }
      if (producedJobs > 0) {
        return new ScrapeDiagnostics('partial', detail);
      }
      return new ScrapeDiagnostics(classified.reason, detail);
    }

    if (this._attempted > 0 && this._gone === this._attempted) {
      const detail = this.formatAllGoneDetail();
      if (producedJobs > 0) {
        return new ScrapeDiagnostics('partial', detail);
      }
      return new ScrapeDiagnostics('fetch_error', detail);
    }

    return undefined;
  }

  private formatFailureDetail(classified: ScrapeDiagnostics): string {
    const counts =
      this._gone > 0
        ? `${this._failed}/${this._attempted} detail fetches failed, ${this._gone} gone`
        : `${this._failed}/${this._attempted} detail fetches failed`;
    const head = `${counts} [${classified.reason}]`;
    const status = httpStatusOf(this._reportedError);
    const rawDetail = classified.detail ? sanitizeErrorText(classified.detail).replace(/\s+/g, ' ').trim() : '';
    const detailWithStatus =
      typeof status === 'number' && !new RegExp(`\\b${status}\\b`).test(rawDetail)
        ? rawDetail
          ? `HTTP ${status} (${rawDetail})`
          : `HTTP ${status}`
        : rawDetail;
    const urlSuffix = this._reportedUrl
      ? ` (${describeUrlHostPathForLog(this._reportedUrl)})`
      : '';
    const full = detailWithStatus ? `${head}: ${detailWithStatus}${urlSuffix}` : `${head}${urlSuffix}`;
    return full.slice(0, DETAIL_FETCH_MAX_DETAIL_CHARS);
  }

  private formatAllGoneDetail(): string {
    const head = `${this._gone}/${this._attempted} detail fetches gone (404/410)`;
    const urlSuffix = this._firstGoneUrl
      ? ` (${describeUrlHostPathForLog(this._firstGoneUrl)})`
      : '';
    return `${head}${urlSuffix}`.slice(0, DETAIL_FETCH_MAX_DETAIL_CHARS);
  }
}
