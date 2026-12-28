import {
  DETAIL_FETCH_MAX_DETAIL_CHARS,
  DetailFetchTracker,
  httpStatusOf,
  isGoneHttpError,
  isRefusalOr503Error,
} from '../src/utils/detail-fetch-tracker';

function axiosError(status: number, message = `Request failed with status code ${status}`): Error & {
  response: { status: number };
} {
  const err = new Error(message) as Error & { response: { status: number } };
  err.response = { status };
  return err;
}

describe('DetailFetchTracker (Spec 5181)', () => {
  it('returns undefined when no requests failed and none were gone', () => {
    const tracker = new DetailFetchTracker();
    tracker.recordSuccess();
    tracker.recordSuccess();

    expect(tracker.attempted).toBe(2);
    expect(tracker.failed).toBe(0);
    expect(tracker.gone).toBe(0);
    expect(tracker.toDiagnostics(2)).toBeUndefined();
    expect(tracker.toDiagnostics(0)).toBeUndefined();
  });

  it('returns undefined when zero detail requests were attempted', () => {
    const tracker = new DetailFetchTracker();
    expect(tracker.toDiagnostics(3)).toBeUndefined();
    expect(tracker.toDiagnostics(0)).toBeUndefined();
  });

  it('returns undefined for isolated 404/410 links when at least one detail succeeded', () => {
    const tracker = new DetailFetchTracker();
    tracker.recordSuccess();
    tracker.recordError(axiosError(404), 'https://example.com/careers/stale-role');
    tracker.recordError(axiosError(410), 'https://example.com/careers/removed-role');

    expect(tracker.attempted).toBe(3);
    expect(tracker.failed).toBe(0);
    expect(tracker.gone).toBe(2);
    expect(tracker.toDiagnostics(1)).toBeUndefined();
    expect(tracker.toDiagnostics(0)).toBeUndefined();
  });

  it('checks response.status strictly for 404/410, not message text', () => {
    const tracker = new DetailFetchTracker();
    tracker.recordSuccess();
    // Plain error mentioning "404" in text without response.status is a failure, not gone.
    tracker.recordError(new Error('upstream proxy returned 404 text'), 'https://example.com/careers/a');

    expect(tracker.failed).toBe(1);
    expect(tracker.gone).toBe(0);
    const diag = tracker.toDiagnostics(1);
    expect(diag?.reason).toBe('partial');
    expect(diag?.detail).toContain('1/2 detail fetches failed');
  });

  it('row 1: returns classified refusal reason even when jobs were produced (429)', () => {
    const tracker = new DetailFetchTracker();
    tracker.recordSuccess();
    tracker.recordError(axiosError(429, 'Request failed with status code 429'), 'https://example.com/careers/b');

    const diag = tracker.toDiagnostics(1);
    expect(diag?.reason).toBe('fetch_error');
    expect(diag?.detail).toContain('1/2 detail fetches failed [fetch_error]');
    expect(diag?.detail).toContain('429');
    expect(diag?.detail).toContain('example.com/careers/b');
  });

  it('row 1: returns classified reason for HTTP 503 even when jobs were produced', () => {
    const tracker = new DetailFetchTracker();
    tracker.recordSuccess();
    tracker.recordError(axiosError(503, 'Service Unavailable'), 'https://example.com/careers/b');

    const diag = tracker.toDiagnostics(1);
    expect(diag?.reason).toBe('fetch_error');
    expect(diag?.detail).toContain('1/2 detail fetches failed [fetch_error]');
    expect(diag?.detail).toContain('503');
  });

  it('row 1: returns blocked for HTTP 403 even when jobs were produced', () => {
    const tracker = new DetailFetchTracker();
    tracker.recordSuccess();
    tracker.recordError(axiosError(403, 'Forbidden'), 'https://example.com/careers/b');

    const diag = tracker.toDiagnostics(1);
    expect(diag?.reason).toBe('blocked');
    expect(diag?.detail).toContain('1/2 detail fetches failed [blocked]');
  });

  it('row 2: returns partial when failed > 0 (non-refusal) and producedJobs > 0', () => {
    const tracker = new DetailFetchTracker();
    tracker.recordSuccess();
    tracker.recordError(Object.assign(new Error('socket hangup'), { code: 'ECONNRESET' }), 'https://example.com/careers/b');

    const diag = tracker.toDiagnostics(2);
    expect(diag?.reason).toBe('partial');
    expect(diag?.detail).toContain('1/2 detail fetches failed [fetch_error]');
    expect(diag?.detail).not.toContain('all failed');
  });

  it('row 3: returns classified error when failed > 0 and producedJobs === 0', () => {
    const tracker = new DetailFetchTracker();
    const timeoutErr = Object.assign(new Error('timeout of 10000ms exceeded'), { code: 'ECONNABORTED' });
    tracker.recordError(timeoutErr, 'https://example.com/careers/a');
    tracker.recordError(timeoutErr, 'https://example.com/careers/b');

    const diag = tracker.toDiagnostics(0);
    expect(diag?.reason).toBe('timeout');
    expect(diag?.detail).toContain('2/2 detail fetches failed [timeout]');
  });

  it('row 4: returns partial when none failed, all attempted pages gone, and producedJobs > 0', () => {
    const tracker = new DetailFetchTracker();
    tracker.recordError(axiosError(404), 'https://example.com/careers/a');
    tracker.recordError(axiosError(410), 'https://example.com/careers/b');

    const diag = tracker.toDiagnostics(2);
    expect(diag?.reason).toBe('partial');
    expect(diag?.detail).toContain('2/2 detail fetches gone (404/410)');
    expect(diag?.detail).toContain('example.com/careers/a');
  });

  it('row 5: returns fetch_error (not not_found) when none failed, all attempted pages gone, and producedJobs === 0', () => {
    const tracker = new DetailFetchTracker();
    tracker.recordError(axiosError(404), 'https://example.com/careers/a');
    tracker.recordError(axiosError(404), 'https://example.com/careers/b');

    const diag = tracker.toDiagnostics(0);
    expect(diag?.reason).toBe('fetch_error');
    expect(diag?.detail).toContain('2/2 detail fetches gone (404/410)');
  });

  it('handles 404 mixed with a timeout: reports failed count plus gone count', () => {
    const tracker = new DetailFetchTracker();
    tracker.recordSuccess();
    tracker.recordError(axiosError(404), 'https://example.com/careers/gone-role');
    const timeoutErr = Object.assign(new Error('timeout of 5000ms exceeded'), { code: 'ECONNABORTED' });
    tracker.recordError(timeoutErr, 'https://example.com/careers/slow-role');

    const diag = tracker.toDiagnostics(1);
    expect(diag?.reason).toBe('partial');
    expect(diag?.detail).toContain('1/3 detail fetches failed, 1 gone [timeout]');
    expect(diag?.detail).toContain('example.com/careers/slow-role');
  });

  it('prefers 429 over an earlier 502 via preferRefusalError', () => {
    const tracker = new DetailFetchTracker();
    tracker.recordSuccess();
    tracker.recordError(axiosError(502, 'Bad Gateway'), 'https://example.com/careers/first');
    tracker.recordError(axiosError(429, 'Too Many Requests'), 'https://example.com/careers/second');

    const diag = tracker.toDiagnostics(1);
    expect(diag?.reason).toBe('fetch_error');
    expect(diag?.detail).toContain('2/3 detail fetches failed [fetch_error]');
    expect(diag?.detail).toContain('429');
    expect(diag?.detail).toContain('example.com/careers/second');
    expect(diag?.detail).not.toContain('example.com/careers/first');
  });

  it('prefers a later 429 or 403 over an earlier 503 so stopOn503=false still sees the refusal', () => {
    const t429 = new DetailFetchTracker();
    t429.recordSuccess();
    t429.recordError(axiosError(503, 'Service Unavailable'), 'https://example.com/careers/first');
    t429.recordError(axiosError(429, 'Too Many Requests'), 'https://example.com/careers/second');

    const d429 = t429.toDiagnostics(1);
    expect(d429?.reason).toBe('fetch_error');
    expect(d429?.detail).toContain('429');
    expect(d429?.detail).toContain('example.com/careers/second');

    const t403 = new DetailFetchTracker();
    t403.recordError(axiosError(503, 'Service Unavailable'), 'https://example.com/careers/first');
    t403.recordError(axiosError(403, 'Forbidden'), 'https://example.com/careers/second');

    const d403 = t403.toDiagnostics(1);
    expect(d403?.reason).toBe('blocked');
    expect(d403?.detail).toContain('403');
    expect(d403?.detail).toContain('example.com/careers/second');
  });

  it('sanitizes URLs in error text and strips query/credentials from detailUrl', () => {
    const tracker = new DetailFetchTracker();
    tracker.recordSuccess();
    tracker.recordError(
      new Error('GET https://user:secret@example.com/careers/role?token=abc123 failed'),
      'https://user:secret@example.com/careers/role?token=abc123#apply',
    );

    const diag = tracker.toDiagnostics(1);
    expect(diag?.reason).toBe('partial');
    expect(diag?.detail).not.toContain('secret');
    expect(diag?.detail).not.toContain('abc123');
    expect(diag?.detail).toContain('example.com/careers/role');
  });

  it('puts counts and reason first and caps detail text at 300 characters', () => {
    const tracker = new DetailFetchTracker();
    tracker.recordSuccess();
    tracker.recordError(
      Object.assign(new Error('x'.repeat(500)), { code: 'ECONNRESET' }),
      'https://example.com/careers/very-long-slug',
    );

    const diag = tracker.toDiagnostics(1);
    expect(diag?.detail).toBeDefined();
    expect(diag!.detail!.length).toBeLessThanOrEqual(DETAIL_FETCH_MAX_DETAIL_CHARS);
    expect(diag!.detail!.startsWith('1/2 detail fetches failed [fetch_error]: ')).toBe(true);
  });

  it('exports low-level helpers with expected behavior', () => {
    expect(httpStatusOf(axiosError(404))).toBe(404);
    expect(httpStatusOf(new Error('plain'))).toBeUndefined();
    expect(isGoneHttpError(axiosError(404))).toBe(true);
    expect(isGoneHttpError(axiosError(410))).toBe(true);
    expect(isGoneHttpError(axiosError(500))).toBe(false);
    expect(isRefusalOr503Error(axiosError(429))).toBe(true);
    expect(isRefusalOr503Error(axiosError(503))).toBe(true);
    expect(isRefusalOr503Error(axiosError(403))).toBe(true);
    expect(isRefusalOr503Error(axiosError(502))).toBe(false);
  });
});
