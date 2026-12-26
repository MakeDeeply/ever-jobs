import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import * as cheerio from 'cheerio';
import { SourcePlugin } from '@ever-jobs/plugin';
import {
  classifyScrapeError,
  getJobTypeFromString,
  IScraper,
  JobPostDto,
  JobResponseDto,
  JobType,
  LocationDto,
  looksLikeChallenge,
  ScrapeDiagnostics,
  ScrapeReason,
  ScraperInputDto,
  Site,
} from '@ever-jobs/models';
import {
  BrowserPool,
  extractLdJsonBlocks,
  getRawCapture,
  JobPostingLd,
  markdownConverter,
  parseJobPostingLd,
  parseLocationList,
} from '@ever-jobs/common';
import type { Page } from 'playwright';
import {
  RDW_ALLOWED_HOST,
  RDW_CAREERS_URL,
  RDW_COMPANY_NAME,
  RDW_DEFAULT_RESULTS,
  RDW_DEFAULT_TIMEOUT_SECONDS,
  RDW_ORIGIN,
  RDW_RETRY_PROGRESS_MAX_ENTRIES,
  RDW_RETRY_PROGRESS_TTL_MS,
  RDW_SEARCH_PATH,
  isAllowedRdwUrl,
} from './rdw.constants';
import { RdwJobCard, RdwSearchPageInfo } from './rdw.types';

class RdwChallengeError extends Error {
  readonly response?: { status: number };

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'RdwChallengeError';
    if (status !== undefined) {
      this.response = { status };
    }
  }
}

interface RdwCachedPage {
  pageNum: number;
  url: string;
  parsed: RdwSearchPageInfo;
  fetchedAt: number;
}

interface RdwCachedDetail {
  job: JobPostDto;
  fetchedAt: number;
}

interface RdwRetryProgress {
  key: string;
  createdAt: number;
  expiresAt: number;
  expectedTotal: number | null;
  pages: Map<number, RdwCachedPage>;
  details: Map<string, RdwCachedDetail>;
}

/** Outcome of one board crawl: what was harvested, and what failed. */
interface RdwCrawl {
  jobs: JobPostDto[];
  /** Set when pagination stopped because a search page failed. */
  searchError?: unknown;
  searchPage?: number;
  detailAttempted: number;
  detailFailed: number;
  lastDetailError?: unknown;
  expectedTotal: number | null;
  issues: string[];
  budgetReached: boolean;
}

@SourcePlugin({
  site: Site.RDW,
  name: 'Redwire Corporation',
  category: 'company',
  companyDomains: ['rdw.com', 'redwirespace.com'],
})
@Injectable()
export class RdwService implements IScraper, OnModuleDestroy {
  private readonly logger = new Logger(RdwService.name);
  private readonly retryProgress = new Map<string, RdwRetryProgress>();

  async onModuleDestroy(): Promise<void> {
    this.retryProgress.clear();
    await BrowserPool.close().catch(() => undefined);
  }

  /** Clear in-memory retry progress (for tests or explicit operator reset). */
  clearRetryProgress(): void {
    this.retryProgress.clear();
  }

  async scrape(input: ScraperInputDto): Promise<JobResponseDto> {
    try {
      const crawl = await this.fetchJobs(input);
      const out = this.applyInput(crawl.jobs, input);
      this.logger.log(`RDW: scraped ${out.length} jobs`);
      return new JobResponseDto(out, this.crawlDiagnostics(crawl, out));
    } catch (error: unknown) {
      const diagnostics = this.classifyRdwError(error);
      this.logger.error(
        `RDW scrape failed [${diagnostics.reason}]: ${diagnostics.detail ?? this.errorLabel(error)}`,
      );
      return new JobResponseDto([], diagnostics);
    }
  }

  /**
   * What a crawl produced, and what went wrong on the way.
   *
   * `JobsService` reports a source that returned jobs *and* a diagnostic as
   * `partial` (Spec 1680), so swallowing a failure here would hide a
   * half-harvested board behind an `ok` row — and a page-one failure behind
   * `empty`, which reads as "this board has no jobs".
   */
  private crawlDiagnostics(
    crawl: RdwCrawl,
    out: JobPostDto[],
  ): ScrapeDiagnostics | undefined {
    const hasProblem =
      Boolean(crawl.searchError) ||
      crawl.detailFailed > 0 ||
      crawl.issues.length > 0;

    if (crawl.searchError && crawl.jobs.length === 0 && crawl.issues.length === 0) {
      const cause = this.classifyRdwError(crawl.searchError);
      const detail = `search page ${crawl.searchPage ?? 1} failed (${this.errorLabel(crawl.searchError)})`;
      return new ScrapeDiagnostics(cause.reason, detail);
    }

    if (hasProblem) {
      const parts: string[] = [];
      if (crawl.searchError) {
        parts.push(
          `search page ${crawl.searchPage} failed (${this.errorLabel(crawl.searchError)})`,
        );
      }
      if (crawl.detailFailed > 0) {
        parts.push(
          `${crawl.detailFailed} of ${crawl.detailAttempted} detail requests failed (${this.errorLabel(crawl.lastDetailError)})`,
        );
      }
      for (const issue of crawl.issues) {
        parts.push(issue);
      }
      if (crawl.expectedTotal !== null) {
        parts.push(
          `received ${crawl.jobs.length} of ${crawl.expectedTotal} expected`,
        );
      }
      const reason: ScrapeReason =
        crawl.searchError || crawl.lastDetailError
          ? this.classifyRdwError(crawl.searchError ?? crawl.lastDetailError).reason
          : 'fetch_error';
      return new ScrapeDiagnostics(reason, parts.join('; '));
    }

    // Spec 1683: a source that returns nothing still owes a reason.
    return out.length
      ? undefined
      : new ScrapeDiagnostics(
          'empty',
          `no postings matched on ${RDW_ORIGIN}${RDW_SEARCH_PATH}`,
        );
  }

  private async fetchJobs(input: ScraperInputDto): Promise<RdwCrawl> {
    const proxy = input.proxies?.[0];
    const timeoutMs =
      (input.requestTimeout ?? RDW_DEFAULT_TIMEOUT_SECONDS) * 1000;

    const page = await BrowserPool.getPage({
      proxy,
      stealth: true,
      headful: true,
    });

    try {
      const startUrl = this.startUrl(input);
      const progressKey = this.progressKey(startUrl, input);
      const forceRefresh = Boolean(getRawCapture());
      let allowResume = !forceRefresh;
      if (forceRefresh) {
        this.retryProgress.delete(progressKey);
      }

      for (let attempt = 0; attempt < 2; attempt++) {
        const crawlResult = await this.runCrawlAttempt(
          input,
          startUrl,
          progressKey,
          allowResume,
          page,
          timeoutMs,
        );
        if (crawlResult.restartFresh && allowResume) {
          this.retryProgress.delete(progressKey);
          allowResume = false;
          continue;
        }
        return crawlResult.crawl;
      }

      return {
        jobs: [],
        detailAttempted: 0,
        detailFailed: 0,
        expectedTotal: null,
        issues: ['crawl restarted due to conflicting board pagination'],
        budgetReached: false,
      };
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  private async runCrawlAttempt(
    input: ScraperInputDto,
    startUrl: string,
    progressKey: string,
    allowResume: boolean,
    page: Page,
    timeoutMs: number,
  ): Promise<{ crawl: RdwCrawl; restartFresh: boolean }> {
    const now = Date.now();
    this.pruneExpiredProgress(now);

    const existing = allowResume ? this.retryProgress.get(progressKey) : undefined;
    const resuming = Boolean(existing && now < existing.expiresAt);
    const progress: RdwRetryProgress = resuming
      ? existing!
      : {
          key: progressKey,
          createdAt: now,
          expiresAt: now + RDW_RETRY_PROGRESS_TTL_MS,
          expectedTotal: null,
          pages: new Map<number, RdwCachedPage>(),
          details: new Map<string, RdwCachedDetail>(),
        };

    const jobsByUrl = new Map<string, JobPostDto>();
    const listedUrls = new Set<string>();
    const visitedPages = new Set<number>();
    const issues: string[] = [];

    let pageNum = 1;
    let currentSearchUrl = this.withPage(startUrl, 1);
    let expectedTotal: number | null = resuming ? progress.expectedTotal : null;
    let lastRangeEnd: number | null = null;
    let skippedOffSite = 0;
    let attempted = 0;
    let failed = 0;
    let searchError: unknown;
    let searchPage: number | undefined;
    let lastDetailError: unknown;
    let budgetReached = false;

    // `applyInput` filters after the crawl, so an early stop is only safe
    // when nothing can filter a later job in.
    const budget = this.unfilteredBudget(input);

    while (true) {
      if (budget !== null && jobsByUrl.size >= budget) {
        budgetReached = true;
        break;
      }

      if (visitedPages.has(pageNum)) {
        issues.push(`pagination repeated page ${pageNum}`);
        break;
      }
      visitedPages.add(pageNum);

      let parsed: RdwSearchPageInfo;
      const cachedPage = resuming ? progress.pages.get(pageNum) : undefined;
      const usedCachedPage = Boolean(cachedPage && cachedPage.url === currentSearchUrl);
      if (usedCachedPage) {
        parsed = cachedPage!.parsed;
      } else {
        let searchHtml: string;
        try {
          searchHtml = await this.fetchHtml(currentSearchUrl, page, timeoutMs);
          const challenge = this.detectChallenge(searchHtml);
          if (challenge) {
            throw new RdwChallengeError(challenge);
          }
        } catch (error: unknown) {
          this.logger.warn(
            `RDW: search page ${pageNum} failed (${this.errorLabel(error)}); keeping ${jobsByUrl.size} job(s)`,
          );
          searchError = error;
          searchPage = pageNum;
          break;
        }
        parsed = this.parseSearchPage(searchHtml, pageNum, currentSearchUrl, startUrl);

        if (
          expectedTotal !== null &&
          parsed.total !== null &&
          parsed.total !== expectedTotal
        ) {
          if (resuming) {
            return {
              crawl: {
                jobs: [],
                detailAttempted: attempted,
                detailFailed: failed,
                expectedTotal,
                issues: [],
                budgetReached: false,
              },
              restartFresh: true,
            };
          }
          issues.push(
            `search page ${pageNum} reported total ${parsed.total} (expected ${expectedTotal})`,
          );
          break;
        }

        if (
          lastRangeEnd !== null &&
          parsed.rangeStart !== null &&
          parsed.rangeStart <= lastRangeEnd
        ) {
          if (resuming) {
            return {
              crawl: {
                jobs: [],
                detailAttempted: attempted,
                detailFailed: failed,
                expectedTotal,
                issues: [],
                budgetReached: false,
              },
              restartFresh: true,
            };
          }
          issues.push(
            `search page ${pageNum} range started at ${parsed.rangeStart} after ${lastRangeEnd}`,
          );
          break;
        }

        if (parsed.total !== null) {
          expectedTotal = parsed.total;
          progress.expectedTotal = expectedTotal;
        }
      }

      if (parsed.total !== null && expectedTotal === null) {
        expectedTotal = parsed.total;
        progress.expectedTotal = expectedTotal;
      }

      if (parsed.cards.length === 0) {
        if (pageNum === 1 && !parsed.hasListingStructure) {
          issues.push('search page 1 missing expected listing markup');
          break;
        }
        if (
          pageNum === 1 &&
          !parsed.hasNext &&
          (expectedTotal === null || expectedTotal === 0)
        ) {
          break;
        }
        issues.push(`search page ${pageNum} returned 0 cards`);
        break;
      }

      const allSeen = parsed.cards.every((card) => listedUrls.has(card.detailUrl));
      if (allSeen) {
        issues.push(`search page ${pageNum} repeated previously seen listings`);
        break;
      }

      if (!usedCachedPage && !parsed.missingNextLink) {
        progress.pages.set(pageNum, {
          pageNum,
          url: currentSearchUrl,
          parsed,
          fetchedAt: Date.now(),
        });
      }

      if (parsed.rangeEnd !== null) {
        lastRangeEnd = parsed.rangeEnd;
      }

      for (const card of parsed.cards) {
        if (budget !== null && jobsByUrl.size >= budget) {
          budgetReached = true;
          break;
        }
        if (listedUrls.has(card.detailUrl)) {
          continue;
        }
        listedUrls.add(card.detailUrl);

        if (!isAllowedRdwUrl(card.detailUrl)) {
          skippedOffSite += 1;
          this.logger.warn(
            `RDW: skipping off-site job link \`${card.detailUrl}\` — not on ${RDW_ALLOWED_HOST}`,
          );
          continue;
        }

        const cachedDetail = resuming ? progress.details.get(card.detailUrl) : undefined;
        if (cachedDetail) {
          jobsByUrl.set(card.detailUrl, this.cloneJobPost(cachedDetail.job));
          continue;
        }

        attempted += 1;
        try {
          const detailHtml = await this.fetchHtml(
            card.detailUrl,
            page,
            timeoutMs,
          );
          const detailChallenge = this.detectChallenge(detailHtml);
          if (detailChallenge) {
            throw new RdwChallengeError(detailChallenge);
          }
          const job = this.toJobPost(card, detailHtml);
          jobsByUrl.set(card.detailUrl, job);
          progress.details.set(card.detailUrl, {
            job: this.cloneJobPost(job),
            fetchedAt: Date.now(),
          });
        } catch (error: unknown) {
          failed += 1;
          lastDetailError = error;
          this.logger.warn(
            `RDW: detail fetch failed for ${card.detailUrl}: ${this.errorLabel(error)}`,
          );
        }
      }

      if (budget !== null && jobsByUrl.size >= budget) {
        budgetReached = true;
        break;
      }

      if (parsed.missingNextLink) {
        issues.push(`search page ${pageNum} missing next page link`);
        break;
      }

      if (!parsed.hasNext) {
        break;
      }

      const nextPageNum = parsed.nextPageNum ?? pageNum + 1;
      if (nextPageNum <= pageNum || visitedPages.has(nextPageNum)) {
        issues.push(
          `pagination stalled at page ${pageNum} (next page ${nextPageNum})`,
        );
        break;
      }

      currentSearchUrl = parsed.nextPageUrl ?? this.withPage(startUrl, nextPageNum);
      pageNum = nextPageNum;
    }

    if (
      !budgetReached &&
      !searchError &&
      issues.length === 0 &&
      expectedTotal !== null &&
      jobsByUrl.size + skippedOffSite < expectedTotal &&
      failed === 0
    ) {
      issues.push(
        `shortfall: expected ${expectedTotal} job(s), listed ${listedUrls.size}`,
      );
    }

    if (failed > 0) {
      this.logger.warn(
        `RDW: ${failed} of ${attempted} detail requests failed`,
      );
    }

    const incomplete =
      !budgetReached &&
      (Boolean(searchError) || failed > 0 || issues.length > 0);
    if (incomplete && (progress.pages.size > 0 || progress.details.size > 0)) {
      this.saveRetryProgress(progress);
    } else if (!incomplete) {
      this.retryProgress.delete(progressKey);
    }

    return {
      crawl: {
        jobs: Array.from(jobsByUrl.values()),
        searchError,
        searchPage,
        detailAttempted: attempted,
        detailFailed: failed,
        lastDetailError,
        expectedTotal,
        issues,
        budgetReached,
      },
      restartFresh: false,
    };
  }

  protected async fetchHtml(
    url: string,
    page?: Page,
    timeoutMs?: number,
  ): Promise<string> {
    const timeout = timeoutMs ?? RDW_DEFAULT_TIMEOUT_SECONDS * 1000;

    if (page) {
      return this.navigateAndReadHtml(page, url, timeout);
    }

    const p = await BrowserPool.getPage({ stealth: true, headful: true });
    try {
      return await this.navigateAndReadHtml(p, url, timeout);
    } finally {
      await p.close().catch(() => undefined);
    }
  }

  private async navigateAndReadHtml(
    page: Page,
    url: string,
    timeout: number,
  ): Promise<string> {
    let latestMainFrameResponse:
      | { status: () => number; headers: () => Record<string, string> }
      | undefined;
    const onResponse = (res: {
      request: () => { isNavigationRequest: () => boolean };
      frame: () => unknown;
      status: () => number;
      headers: () => Record<string, string>;
    }): void => {
      try {
        if (res.request().isNavigationRequest() && res.frame() === page.mainFrame()) {
          latestMainFrameResponse = res;
        }
      } catch {
        // Ignore detached-frame or mock listener errors.
      }
    };
    const listening =
      typeof page.on === 'function' && typeof page.mainFrame === 'function';
    if (listening) {
      page.on('response', onResponse as any);
    }

    try {
      const response = await BrowserPool.navigate(page, url, {
        waitUntil: 'domcontentloaded',
        timeout,
      });
      let html = await page.content();
      const initialResponse = latestMainFrameResponse ?? response;
      const initialStatus =
        typeof initialResponse?.status === 'function'
          ? initialResponse.status()
          : undefined;
      const initialHeaders =
        typeof initialResponse?.headers === 'function'
          ? initialResponse.headers()
          : undefined;

      if (
        this.detectChallenge(html, initialStatus, initialHeaders) &&
        typeof page.waitForSelector === 'function'
      ) {
        await Promise.resolve(
          page.waitForSelector(
            '.job-search-results-card-col, [aria-label="Jobs search results"], script[type="application/ld+json"]',
            { state: 'attached', timeout: timeout > 0 ? Math.min(timeout, 15_000) : 15_000 },
          ),
        ).catch(() => undefined);
        html = await page.content();
        if (this.hasRealContent(html)) {
          return html;
        }
      }

      this.assertResponseNotChallenge(html, latestMainFrameResponse ?? response);
      return html;
    } finally {
      if (listening && typeof page.off === 'function') {
        page.off('response', onResponse as any);
      }
    }
  }

  private hasRealContent(html: string): boolean {
    return (
      /job-search-results-card-col|aria-label=["']Jobs search results["']/i.test(html) ||
      (/application\/ld\+json/i.test(html) && /JobPosting/.test(html))
    );
  }

  private assertResponseNotChallenge(
    html: string,
    response: { status?: () => number; headers?: () => Record<string, string> } | null | undefined,
  ): void {
    const status =
      typeof response?.status === 'function' ? response.status() : undefined;
    const headers =
      typeof response?.headers === 'function' ? response.headers() : undefined;
    const challenge = this.detectChallenge(html, status, headers);
    if (challenge) {
      throw new RdwChallengeError(challenge, status);
    }
  }

  private detectChallenge(
    html: string,
    status?: number,
    headers?: Record<string, string>,
  ): string | null {
    const lowerHeaders: Record<string, string> = {};
    if (headers) {
      for (const [k, v] of Object.entries(headers)) {
        lowerHeaders[k.toLowerCase()] = String(v ?? '');
      }
    }

    const wafAction = lowerHeaders['x-amzn-waf-action']?.trim();
    if (wafAction) {
      return `${status !== undefined ? `HTTP ${status} ` : ''}AWS WAF ${wafAction}`;
    }

    if (status === 401 || status === 403 || status === 407) {
      return `HTTP ${status} access blocked`;
    }

    if (this.hasRealContent(html)) {
      return null;
    }

    if (
      /awswaf|aws-waf|gokuprops|awswafintegration|captcha\.awswaf\.com|token\.awswaf\.com|challenge-container|\/challenge\.js/i.test(
        html,
      )
    ) {
      return `${status !== undefined ? `HTTP ${status} ` : ''}AWS WAF challenge`;
    }

    if (
      looksLikeChallenge(html) ||
      /human verification|verify you are human|bot protection|javascript is disabled.*verify|access denied/i.test(
        html,
      )
    ) {
      return `${status !== undefined ? `HTTP ${status} ` : ''}access challenge`;
    }

    return null;
  }

  private cloneJobPost(job: JobPostDto): JobPostDto {
    return new JobPostDto({
      ...job,
      location: job.location ? new LocationDto({ ...job.location }) : null,
      ...(job.locations
        ? { locations: job.locations.map((loc) => new LocationDto({ ...loc })) }
        : {}),
      ...(job.compensation ? { compensation: { ...job.compensation } } : {}),
      ...(job.jobType ? { jobType: [...job.jobType] } : {}),
      ...(job.emails ? { emails: [...job.emails] } : {}),
    });
  }

  private progressKey(startUrl: string, input: ScraperInputDto): string {
    return JSON.stringify([
      startUrl,
      this.normalize(input.searchTerm).toLowerCase(),
      this.normalize(input.location).toLowerCase(),
      Boolean(input.isRemote),
      input.jobType ?? '',
    ]);
  }

  private pruneExpiredProgress(now: number): void {
    for (const [key, entry] of this.retryProgress.entries()) {
      if (now >= entry.expiresAt) {
        this.retryProgress.delete(key);
      }
    }
  }

  private saveRetryProgress(progress: RdwRetryProgress): void {
    this.retryProgress.delete(progress.key);
    this.retryProgress.set(progress.key, progress);
    while (this.retryProgress.size > RDW_RETRY_PROGRESS_MAX_ENTRIES) {
      const oldestKey = this.retryProgress.keys().next().value;
      if (oldestKey === undefined) break;
      this.retryProgress.delete(oldestKey);
    }
  }

  private searchUrl(input: ScraperInputDto, pageNum: number): string {
    return this.withPage(this.startUrl(input), pageNum);
  }

  /**
   * The board URL to start from: the caller's `companyUrl` when it is on
   * Redwire's own domain, otherwise this plugin's board.
   *
   * A company plugin exists to scrape one company, so an off-domain
   * `companyUrl` is either a mistake or an attempt to aim the browser
   * elsewhere. Neither deserves a failed scrape — ignore it and say so.
   */
  private startUrl(input: ScraperInputDto): string {
    const fallback = `${RDW_ORIGIN}${RDW_SEARCH_PATH}`;
    const requested = input.companyUrl?.trim();
    if (!requested) {
      return fallback;
    }
    if (!isAllowedRdwUrl(requested)) {
      this.logger.warn(
        `RDW: ignoring companyUrl \`${requested}\` — not on ${RDW_ALLOWED_HOST}`,
      );
      return fallback;
    }
    return requested;
  }

  /**
   * How many jobs the crawl may stop at, or `null` when a filter is active.
   *
   * `applyInput` runs after every page and detail has been fetched, so with no
   * filter in play the crawl can stop as soon as it holds `offset + wanted`
   * jobs. With a filter, a job that survives it may sit on any later page.
   */
  private unfilteredBudget(input: ScraperInputDto): number | null {
    const filtered =
      !!this.normalize(input.searchTerm) ||
      !!this.normalize(input.location) ||
      input.isRemote === true ||
      !!input.jobType;
    if (filtered) {
      return null;
    }
    return (
      this.nonNegativeInt(input.offset, 0) +
      this.nonNegativeInt(input.resultsWanted, RDW_DEFAULT_RESULTS)
    );
  }

  private withPage(url: string, pageNum: number): string {
    if (pageNum === 1) {
      return url;
    }
    const [base, search] = url.split('?');
    const params = new URLSearchParams(search || '');
    params.set('page', String(pageNum));
    return `${base}?${params.toString()}`;
  }

  private parseSearchPage(
    html: string,
    requestedPage = 1,
    currentSearchUrl = `${RDW_ORIGIN}${RDW_SEARCH_PATH}`,
    startUrl = `${RDW_ORIGIN}${RDW_SEARCH_PATH}`,
  ): RdwSearchPageInfo {
    const $ = cheerio.load(html);
    const cards: RdwJobCard[] = [];

    $('article.col-12.job-search-results-card-col').each((_i, el) => {
      const card = $(el);
      const titleLink = card
        .find('h3.card-title.job-search-results-card-title a')
        .first();
      const title = this.normalize(titleLink.text());
      const href = titleLink.attr('href')?.trim() ?? '';
      const detailUrl = this.resolveUrl(href, RDW_ORIGIN);

      if (!title || !detailUrl) {
        return;
      }

      const workplaceEl = card.find('.job-component-workplace-type span').first();
      const workplaceTypeText = this.normalize(workplaceEl.text()) || null;
      const workplaceTypeValue =
        workplaceEl.attr('data-value')?.trim().toLowerCase() ||
        this.inferWorkplaceValue(workplaceTypeText ?? '') ||
        null;

      cards.push({
        title,
        detailUrl,
        requisitionId:
          this.normalize(
            card.find('.job-component-requisition-identifier span').text(),
          ) || null,
        workplaceTypeText,
        workplaceTypeValue,
        locationText:
          this.normalize(card.find('.job-component-location span').text()) ||
          null,
        department:
          this.normalize(card.find('.job-component-department span').text()) ||
          null,
        summary:
          this.normalize(card.find('p.job-search-results-summary').text()) ||
          null,
      });
    });

    const { rangeStart, rangeEnd, total } = this.parsePaginationCounts($);
    const currentPage = this.resolveCurrentPage($, requestedPage);
    const {
      nextPageUrl,
      nextPageNum,
      hasPaginationControls,
    } = this.extractNextPageLink($, currentPage, currentSearchUrl, startUrl);

    const hasNext = this.hasNextPage($, { rangeEnd, total, nextPageUrl });
    const missingNextLink =
      total !== null &&
      rangeEnd !== null &&
      rangeEnd < total &&
      hasPaginationControls &&
      nextPageUrl === null;

    const hasListingStructure =
      cards.length > 0 ||
      $('[aria-label="Jobs search results"]').length > 0 ||
      $('.table-counts').length > 0 ||
      $('nav[aria-label="Pagination"]').length > 0 ||
      /no\s+(?:open\s+)?(?:jobs|positions|results)\s+found|displaying\s+0\b/i.test(
        this.normalize($('body').text()),
      );

    return {
      cards,
      hasNext,
      nextPageUrl,
      nextPageNum,
      currentPage,
      rangeStart,
      rangeEnd,
      total,
      hasListingStructure,
      hasPaginationControls,
      missingNextLink,
    };
  }

  private parsePaginationCounts($: cheerio.CheerioAPI): {
    rangeStart: number | null;
    rangeEnd: number | null;
    total: number | null;
  } {
    const candidates = [
      this.normalize($('.table-counts').first().text() || ''),
      this.normalize($('nav[aria-label="Pagination"]').first().text() || ''),
    ].filter(Boolean);

    for (const text of candidates) {
      const rangeMatch = text.match(
        /Displaying\s+(\d+)\s*[-–]\s*(\d+)\s*of\s*(\d+)/i,
      );
      if (rangeMatch) {
        const rangeStart = parseInt(rangeMatch[1], 10);
        const rangeEnd = parseInt(rangeMatch[2], 10);
        const total = parseInt(rangeMatch[3], 10);
        if (!Number.isNaN(rangeStart) && !Number.isNaN(rangeEnd) && !Number.isNaN(total)) {
          return { rangeStart, rangeEnd, total };
        }
      }
      const zeroMatch = text.match(/Displaying\s+0\s+of\s+0/i);
      if (zeroMatch) {
        return { rangeStart: 0, rangeEnd: 0, total: 0 };
      }
    }

    return { rangeStart: null, rangeEnd: null, total: null };
  }

  private resolveCurrentPage($: cheerio.CheerioAPI, fallback: number): number {
    const currentHref =
      $('nav[aria-label="Pagination"] a[aria-current="page"]').attr('href') ??
      $('a[aria-current="page"]').attr('href') ??
      '';
    if (currentHref) {
      const fromHref = this.currentPageFromUrl(currentHref);
      if (fromHref > 0) return fromHref;
    }
    const currentText = this.normalize(
      $('nav[aria-label="Pagination"] [aria-current="page"]').first().text() ||
        $('.pagination .active').first().text() ||
        '',
    );
    if (/^\d+$/.test(currentText)) {
      return parseInt(currentText, 10);
    }
    return fallback;
  }

  private extractNextPageLink(
    $: cheerio.CheerioAPI,
    currentPage: number,
    currentSearchUrl: string,
    startUrl: string,
  ): {
    nextPageUrl: string | null;
    nextPageNum: number | null;
    hasPaginationControls: boolean;
  } {
    const nav = $('nav[aria-label="Pagination"], .pagination');
    const links = nav.find('a[href]');
    const hasPaginationControls =
      links.length > 0 ||
      nav.find('li.page-item, span.disabled, [aria-current="page"], [aria-disabled="true"]').length > 0;

    let chosenUrl: string | null = null;
    let chosenPage: number | null = null;

    const considerHref = (rawHref: string | undefined, explicitNext: boolean): void => {
      const href = rawHref?.trim();
      if (!href || href.startsWith('#')) return;
      let resolved: URL;
      try {
        resolved = new URL(href, currentSearchUrl);
      } catch {
        return;
      }
      // Preserve query parameters (including repeated keys) from the board startUrl if not overridden.
      try {
        const base = new URL(startUrl);
        const existingKeys = new Set(resolved.searchParams.keys());
        base.searchParams.forEach((value, key) => {
          if (key !== 'page' && !existingKeys.has(key)) {
            resolved.searchParams.append(key, value);
          }
        });
      } catch {
        // ignore invalid startUrl
      }
      const urlStr = resolved.toString();
      if (!isAllowedRdwUrl(urlStr)) return;

      const pageFromHref = this.currentPageFromUrl(urlStr);
      const candidatePage =
        pageFromHref > currentPage
          ? pageFromHref
          : explicitNext
            ? currentPage + 1
            : 0;
      if (candidatePage <= currentPage) return;

      if (chosenPage === null || candidatePage < chosenPage || explicitNext) {
        chosenPage = candidatePage;
        chosenUrl = urlStr;
      }
    };

    links.each((_i, el) => {
      const a = $(el);
      if (
        a.attr('aria-disabled') === 'true' ||
        a.hasClass('disabled') ||
        a.parent().hasClass('disabled')
      ) {
        return;
      }
      const rel = (a.attr('rel') ?? '').toLowerCase();
      const ariaLabel = (a.attr('aria-label') ?? '').toLowerCase();
      const text = this.normalize(a.text()).toLowerCase();
      const isExplicitNext =
        rel.includes('next') ||
        ariaLabel.includes('next') ||
        /^next\b|^[›»]$/.test(text);
      if (isExplicitNext) {
        considerHref(a.attr('href'), true);
      }
    });

    if (!chosenUrl) {
      links.each((_i, el) => {
        const a = $(el);
        if (
          a.attr('aria-disabled') === 'true' ||
          a.hasClass('disabled') ||
          a.parent().hasClass('disabled')
        ) {
          return;
        }
        considerHref(a.attr('href'), false);
      });
    }

    return {
      nextPageUrl: chosenUrl,
      nextPageNum: chosenPage,
      hasPaginationControls,
    };
  }

  private hasNextPage(
    $: cheerio.CheerioAPI,
    precomputed?: {
      rangeEnd: number | null;
      total: number | null;
      nextPageUrl: string | null;
    },
  ): boolean {
    if (precomputed) {
      if (precomputed.rangeEnd !== null && precomputed.total !== null) {
        return precomputed.rangeEnd < precomputed.total;
      }
      return precomputed.nextPageUrl !== null;
    }

    const { rangeEnd, total } = this.parsePaginationCounts($);
    if (rangeEnd !== null && total !== null) {
      return rangeEnd < total;
    }

    const currentPage = this.resolveCurrentPage($, 1);
    const { nextPageUrl } = this.extractNextPageLink(
      $,
      currentPage,
      `${RDW_ORIGIN}${RDW_SEARCH_PATH}`,
      `${RDW_ORIGIN}${RDW_SEARCH_PATH}`,
    );
    return nextPageUrl !== null;
  }

  private currentPageFromUrl(href: string): number {
    const match = /page=(\d+)/.exec(href);
    return match ? parseInt(match[1], 10) : 1;
  }

  private toJobPost(card: RdwJobCard, detailHtml: string): JobPostDto {
    const ld = parseJobPostingLd(detailHtml)[0] ?? null;
    const title = this.normalize(ld?.title ?? card.title);
    const {
      cleanTitle,
      prefixJobType,
      workFromHomeType: prefixWorkFromHomeType,
    } = this.parseTitlePrefix(title);

    const employmentType = this.normalize(ld?.employmentType ?? '') || null;
    const jobType =
      prefixJobType ??
      (employmentType ? this.jobTypeFromEmploymentType(employmentType) : null);

    const { location, locations, isRemote, workFromHomeType } =
      this.buildLocation(ld, card, prefixWorkFromHomeType);

    const finalTitle = cleanTitle || title;
    const requisitionId = card.requisitionId || this.requisitionFromUrl(card.detailUrl);
    const clinchId = this.extractIdentifierValue(detailHtml);
    const id = requisitionId
      ? `rdw-${requisitionId}`
      : `rdw-${clinchId ?? this.slugFromUrl(card.detailUrl)}`;

    const rawDescription = this.normalize(ld?.description ?? card.summary ?? '');
    const description = rawDescription ? markdownConverter(rawDescription) : null;

    const datePosted = ld?.datePosted ? new Date(ld.datePosted) : null;

    return new JobPostDto({
      id,
      site: Site.RDW,
      title: finalTitle,
      companyName: RDW_COMPANY_NAME,
      companyUrl: RDW_CAREERS_URL,
      jobUrl: card.detailUrl,
      applyUrl: card.detailUrl,
      location,
      ...(locations.length > 0 ? { locations } : {}),
      description,
      isRemote,
      datePosted,
      department: card.department ?? undefined,
      employmentType: employmentType ?? undefined,
      workFromHomeType: workFromHomeType ?? undefined,
      atsId: requisitionId ?? undefined,
      ...(jobType ? { jobType: [jobType] } : {}),
      emails: [],
    });
  }

  private parseTitlePrefix(title: string): {
    cleanTitle: string;
    prefixJobType: JobType | null;
    workFromHomeType: string | null;
  } {
    const match = /^(Contractor|Contract|Temporary|Internship|Intern|Hybrid|Remote|On[- ]?Site)\s*[,–—-]?\s+/i.exec(
      title,
    );
    if (!match) {
      return { cleanTitle: title, prefixJobType: null, workFromHomeType: null };
    }

    const prefix = match[1].trim();
    const cleanTitle = title.slice(match[0].length).trim();
    const normalized = prefix.toLowerCase().replace(/[\s-]/g, '');

    let prefixJobType: JobType | null = null;
    let workFromHomeType: string | null = null;

    if (normalized === 'contract' || normalized === 'contractor') {
      prefixJobType = JobType.CONTRACT;
    } else if (normalized === 'temporary') {
      prefixJobType = JobType.TEMPORARY;
    } else if (normalized === 'intern' || normalized === 'internship') {
      prefixJobType = JobType.INTERNSHIP;
    } else if (normalized === 'hybrid') {
      workFromHomeType = 'Hybrid';
    } else if (normalized === 'remote') {
      workFromHomeType = 'Remote';
    } else if (normalized === 'onsite' || normalized === 'onsite') {
      workFromHomeType = 'On Site';
    }

    return { cleanTitle, prefixJobType, workFromHomeType };
  }

  private jobTypeFromEmploymentType(value: string): JobType | null {
    const normalized = value.replace(/[\s_]+/g, '').toLowerCase();
    return getJobTypeFromString(normalized);
  }

  private buildLocation(
    ld: JobPostingLd | null,
    card: RdwJobCard,
    prefixWorkFromHomeType: string | null,
  ): {
    location: LocationDto | null;
    locations: LocationDto[];
    isRemote: boolean;
    workFromHomeType: string | null;
  } {
    const cardWorkplaceText = (card.workplaceTypeText ?? '').toLowerCase();
    const cardWorkplaceValue = (card.workplaceTypeValue ?? '').toLowerCase();

    let workFromHomeType = prefixWorkFromHomeType;
    if (workFromHomeType === null) {
      if (
        cardWorkplaceValue === 'remote' ||
        /\bremote\b/i.test(cardWorkplaceText)
      ) {
        workFromHomeType = 'Remote';
      } else if (
        cardWorkplaceValue === 'hybrid' ||
        /\bhybrid\b/i.test(cardWorkplaceText)
      ) {
        workFromHomeType = 'Hybrid';
      } else if (
        cardWorkplaceValue === 'on_site' ||
        /\bon[- ]?site\b/i.test(cardWorkplaceText)
      ) {
        workFromHomeType = 'On Site';
      }
    }

    const isRemote =
      /\bremote\b/i.test(workFromHomeType ?? '') || (ld?.remote ?? false);

    // Spec 5121: map every JSON-LD `jobLocation` entry, not just the first.
    const ldLocations = ld?.locations ?? [];
    if (ldLocations.length > 0) {
      const locations: LocationDto[] = [];
      for (const loc of ldLocations) {
        const dto = this.locationFromLd(loc, isRemote);
        if (!dto) continue;
        locations.push(
          new LocationDto({
            ...dto,
            text: dto.text ?? loc.label ?? null,
            postalCode: dto.postalCode ?? loc.postalCode ?? null,
          }),
        );
      }
      return {
        location: locations[0] ?? null,
        locations,
        isRemote,
        workFromHomeType,
      };
    }

    if (card.locationText) {
      const parsed = parseLocationList([card.locationText]);
      const parsedWfh =
        workFromHomeType ?? (parsed.workFromHomeType || null);
      return {
        location: parsed.location,
        locations: parsed.locations,
        isRemote: parsed.remoteMentioned || isRemote,
        workFromHomeType: parsedWfh,
      };
    }

    return { location: null, locations: [], isRemote, workFromHomeType };
  }

  private locationFromLd(
    loc: NonNullable<JobPostingLd['locations']>[number],
    isRemote: boolean,
  ): LocationDto | null {
    const country = loc.country?.trim() ?? '';
    const region = loc.region?.trim() ?? '';
    const city = loc.city?.trim() ?? '';

    const isLdRemote =
      region.toLowerCase() === 'remote' ||
      (isRemote && !city && !region && !country);

    if (isLdRemote) {
      return new LocationDto({
        city: 'Remote',
        country: country.length === 2 ? country : 'US',
      });
    }

    const isUs =
      country === 'US' || country === 'USA' || country === 'United States';

    if (isUs) {
      if (city && region) {
        const parsed = parseLocationList([
          `${city}, ${region}, United States`,
        ]);
        if (parsed.location?.state) {
          return parsed.location;
        }
      }
      if (city) {
        return new LocationDto({ city, country: 'United States' });
      }
      if (region) {
        return new LocationDto({ state: region, country: 'United States' });
      }
      return new LocationDto({ country: 'United States' });
    }

    if (city) {
      return new LocationDto({ city, country: country || undefined });
    }
    if (country) {
      return new LocationDto({ country });
    }
    return null;
  }

  private extractIdentifierValue(detailHtml: string): string | null {
    for (const block of extractLdJsonBlocks(detailHtml)) {
      const posting = this.findJobPostingNode(block);
      if (!posting || typeof posting !== 'object') {
        continue;
      }
      const identifier = (posting as Record<string, unknown>).identifier;
      if (identifier && typeof identifier === 'object') {
        const value = (identifier as Record<string, unknown>).value;
        if (typeof value === 'string' && value) {
          return value;
        }
      }
      if (typeof identifier === 'string' && identifier) {
        return identifier;
      }
    }
    return null;
  }

  private findJobPostingNode(value: unknown): unknown {
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = this.findJobPostingNode(item);
        if (found) {
          return found;
        }
      }
      return null;
    }

    if (!value || typeof value !== 'object') {
      return null;
    }

    const node = value as Record<string, unknown>;
    const type = node['@type'];
    if (
      type === 'JobPosting' ||
      (Array.isArray(type) && type.includes('JobPosting'))
    ) {
      return node;
    }

    if (Array.isArray(node['@graph'])) {
      const found = this.findJobPostingNode(node['@graph']);
      if (found) {
        return found;
      }
    }

    if (Array.isArray(node.itemListElement)) {
      const found = this.findJobPostingNode(node.itemListElement);
      if (found) {
        return found;
      }
    }

    return null;
  }

  private requisitionFromUrl(url: string): string | null {
    const match = /\/jobs\/[^/]+-(\d+)$/.exec(url);
    return match?.[1] ?? null;
  }

  private resolveUrl(href: string, origin: string): string {
    href = href.trim();
    if (!href) {
      return '';
    }
    if (/^https?:\/\//i.test(href)) {
      return href;
    }
    if (href.startsWith('/')) {
      return `${origin}${href}`;
    }
    return `${origin}/${href}`;
  }

  private inferWorkplaceValue(text: string): string {
    const lower = text.toLowerCase();
    if (lower.includes('remote')) {
      return 'remote';
    }
    if (lower.includes('hybrid')) {
      return 'hybrid';
    }
    if (/\bon[- ]?site\b/i.test(text)) {
      return 'on_site';
    }
    return '';
  }

  private applyInput(
    jobs: JobPostDto[],
    input: ScraperInputDto,
  ): JobPostDto[] {
    let filtered = jobs;

    const searchTerm = this.normalize(input.searchTerm).toLowerCase();
    if (searchTerm) {
      filtered = filtered.filter((job) =>
        [job.title, job.description].some((value) =>
          this.normalize(value).toLowerCase().includes(searchTerm),
        ),
      );
    }

    const locationTerm = this.normalize(input.location).toLowerCase();
    if (locationTerm) {
      filtered = filtered.filter((job) =>
        this.normalize(job.location?.displayLocation())
          .toLowerCase()
          .includes(locationTerm),
      );
    }

    if (input.isRemote === true) {
      filtered = filtered.filter((job) => job.isRemote === true);
    }

    if (input.jobType) {
      filtered = filtered.filter((job) =>
        job.jobType?.includes(input.jobType as JobType),
      );
    }

    const offset = this.nonNegativeInt(input.offset, 0);
    const requested = this.nonNegativeInt(
      input.resultsWanted,
      RDW_DEFAULT_RESULTS,
    );
    return filtered.slice(offset, offset + requested);
  }

  private slugFromUrl(url: string): string {
    const path = url.replace(/^https?:\/\/[^/]+/, '').replace(/^\//, '');
    return (
      path.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '') || 'role'
    );
  }

  private normalize(value: unknown): string {
    return typeof value === 'string'
      ? value.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()
      : '';
  }

  private nonNegativeInt(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? Math.floor(value)
      : fallback;
  }

  private classifyRdwError(error: unknown): ScrapeDiagnostics {
    const diag = classifyScrapeError(error);
    if (
      diag.reason === 'unknown' &&
      error instanceof Error &&
      /timed_out|timeout/i.test(error.message)
    ) {
      return new ScrapeDiagnostics('timeout', diag.detail);
    }
    return diag;
  }

  private errorLabel(error: unknown): string {
    if (error instanceof RdwChallengeError) {
      return error.message;
    }
    if (!error || typeof error !== 'object') {
      return 'unknown error';
    }
    const status = (error as { response?: { status?: unknown } }).response
      ?.status;
    if (typeof status === 'number') {
      return `HTTP ${status}`;
    }
    const name = (error as { name?: unknown }).name;
    return typeof name === 'string' && name ? name : 'request error';
  }
}
