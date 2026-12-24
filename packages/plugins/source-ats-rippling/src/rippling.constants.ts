/** Rippling ATS public web base URL (used for board and job links). */
export const RIPPLING_BASE_URL = "https://ats.rippling.com";

/** Rippling public ATS v2 JSON API base URL. */
export const RIPPLING_API_BASE_URL =
  "https://api.rippling.com/platform/api/ats/v2/board";

/** Default page size for the v2 JSON jobs listing endpoint. */
export const RIPPLING_PAGE_SIZE = 100;

/** Maximum simultaneous public job-detail requests. */
export const RIPPLING_DETAIL_CONCURRENCY = 5;

/** Build the public v2 JSON listing endpoint for a board page. */
export function ripplingJobsUrl(
  companySlug: string,
  page: number,
  pageSize: number = RIPPLING_PAGE_SIZE,
): string {
  return `${RIPPLING_API_BASE_URL}/${encodeURIComponent(companySlug)}/jobs?page=${page}&pageSize=${pageSize}`;
}

/** Build the public v2 JSON detail endpoint for a board job. */
export function ripplingDetailUrl(companySlug: string, jobId: string): string {
  return `${RIPPLING_API_BASE_URL}/${encodeURIComponent(companySlug)}/jobs/${encodeURIComponent(jobId)}`;
}

/** Default headers for Rippling requests */
export const RIPPLING_HEADERS: Record<string, string> = {
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
};
