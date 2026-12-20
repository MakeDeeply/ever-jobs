import { Test, TestingModule } from '@nestjs/testing';
import * as fs from 'fs';
import * as path from 'path';
import {
  BrowserPool,
  createRawCaptureSink,
  runWithRawCapture,
} from '@ever-jobs/common';
import { JobType, ScraperInputDto, Site } from '@ever-jobs/models';
import { RDW_RETRY_PROGRESS_TTL_MS } from '../src/rdw.constants';
import { RdwService } from '../src/rdw.service';

describe('RdwService', () => {
  let service: RdwService;

  const fixturesDir = path.join(__dirname, 'fixtures');
  const searchHtml = fs.readFileSync(
    path.join(fixturesDir, 'search.html'),
    'utf-8',
  );
  const detail1Html = fs.readFileSync(
    path.join(fixturesDir, 'detail1.html'),
    'utf-8',
  );
  const detail2Html = fs.readFileSync(
    path.join(fixturesDir, 'detail2.html'),
    'utf-8',
  );

  function makeFetchHtmlMock() {
    return jest.fn(async (url: string) => {
      if (url.includes('/jobs/search')) return searchHtml;
      if (url.includes('temporary-instructional-designer')) return detail1Html;
      if (url.includes('contract-assembly-technician')) return detail2Html;
      return '<html></html>';
    });
  }

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [RdwService],
    }).compile();
    service = module.get<RdwService>(RdwService);

    jest.spyOn(BrowserPool, 'getPage').mockResolvedValue({
      goto: jest.fn().mockResolvedValue(undefined),
      content: jest.fn().mockResolvedValue(''),
      close: jest.fn().mockResolvedValue(undefined),
    } as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('scrapes all jobs from search and detail pages', async () => {
    (service as any).fetchHtml = makeFetchHtmlMock();

    const result = await service.scrape(
      new ScraperInputDto({ companyDomain: ['rdw.com'] }),
    );

    expect(result.jobs).toHaveLength(2);

    const [first, second] = result.jobs;

    expect(first.id).toBe('rdw-3168');
    expect(first.site).toBe(Site.RDW);
    expect(first.title).toBe('Instructional Designer');
    expect(first.companyName).toBe('Redwire Corporation');
    expect(first.jobType).toEqual([JobType.TEMPORARY]);
    expect(first.isRemote).toBe(true);
    expect(first.workFromHomeType).toBe('Remote');
    expect(first.location?.city).toBe('Remote');
    expect(first.location?.country).toBe('US');
    expect(first.department).toBe('Human Resources');
    expect(first.atsId).toBe('3168');

    expect(second.id).toBe('rdw-3132');
    expect(second.title).toBe('Assembly Technician, level 4');
    expect(second.jobType).toEqual([JobType.CONTRACT]);
    expect(second.isRemote).toBe(false);
    expect(second.workFromHomeType).toBe('On Site');
    expect(second.location?.city).toBe('Marlborough');
    expect(second.location?.state).toBe('MA');
    expect(second.location?.country).toBe('United States');
    expect(second.department).toBe('Operations');
  });

  it('filters by searchTerm and location', async () => {
    (service as any).fetchHtml = makeFetchHtmlMock();

    const termResult = await service.scrape(
      new ScraperInputDto({
        companyDomain: ['rdw.com'],
        searchTerm: 'hardware',
      }),
    );
    expect(termResult.jobs).toHaveLength(1);
    expect(termResult.jobs[0].id).toBe('rdw-3132');

    const locationResult = await service.scrape(
      new ScraperInputDto({
        companyDomain: ['rdw.com'],
        location: 'Marlborough',
      }),
    );
    expect(locationResult.jobs).toHaveLength(1);
    expect(locationResult.jobs[0].id).toBe('rdw-3132');
  });

  // Spec 5121 — every JSON-LD jobLocation becomes a locations[] entry.
  it('emits per-site locations[] when the detail page lists multiple jobLocations', async () => {
    const multi = detail2Html.replace(
      '"addressCountry": "US"\n          }\n        }\n      ]',
      `"addressCountry": "US"
          }
        },
        {
          "@type": "Place",
          "address": {
            "@type": "PostalAddress",
            "addressLocality": "Jacksonville",
            "addressRegion": "Florida",
            "addressCountry": "US"
          }
        }
      ]`,
    );
    expect(multi).not.toBe(detail2Html);
    (service as any).fetchHtml = jest.fn(async (url: string) => {
      if (url.includes('/jobs/search')) return searchHtml;
      if (url.includes('contract-assembly-technician')) return multi;
      if (url.includes('temporary-instructional-designer')) return detail1Html;
      return '<html></html>';
    });

    const result = await service.scrape(
      new ScraperInputDto({ companyDomain: ['rdw.com'] }),
    );

    const second = result.jobs.find((j) => j.id === 'rdw-3132');
    expect(second?.locations).toMatchObject([
      {
        city: 'Marlborough',
        state: 'MA',
        country: 'United States',
        postalCode: '01752',
      },
      { city: 'Jacksonville', state: 'FL', country: 'United States' },
    ]);
  });

  it('returns an empty list for an empty search page', async () => {
    (service as any).fetchHtml = jest.fn(
      async () =>
        '<html><body><div aria-label="Jobs search results"></div></body></html>',
    );
    const result = await service.scrape(
      new ScraperInputDto({ companyDomain: ['rdw.com'] }),
    );
    expect(result.jobs).toHaveLength(0);
    expect(result.diagnostics?.reason).toBe('empty');
  });

  describe('pagination, AWS WAF recovery, and retry progress', () => {
    const TOTAL_JOBS = 96;
    const PER_PAGE = 10;

    function buildCardHtml(index: number): string {
      const reqId = String(4000 + index);
      const title =
        index === 15
          ? `Propulsion Systems Engineer ${index}`
          : `Spacecraft Engineer ${index}`;
      return `
        <article class="col-12 job-search-results-card-col">
          <h3 class="card-title job-search-results-card-title">
            <a href="/jobs/role-${index}-${reqId}">${title}</a>
          </h3>
          <div class="job-component-requisition-identifier"><span>${reqId}</span></div>
          <div class="job-component-workplace-type"><span data-value="on_site">On Site</span></div>
          <div class="job-component-location"><span>Jacksonville, Florida, United States</span></div>
          <div class="job-component-department"><span>Engineering</span></div>
          <p class="job-search-results-summary">Build orbital hardware ${index}.</p>
        </article>`;
    }

    function buildDetailHtml(index: number): string {
      const title =
        index === 15
          ? `Propulsion Systems Engineer ${index}`
          : `Spacecraft Engineer ${index}`;
      return `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'JobPosting',
        title,
        description: `<p>Detailed description for ${title}.</p>`,
        datePosted: '2026-12-19',
        employmentType: 'FULL_TIME',
        jobLocation: [
          {
            '@type': 'Place',
            address: {
              '@type': 'PostalAddress',
              addressLocality: 'Jacksonville',
              addressRegion: 'Florida',
              addressCountry: 'US',
            },
          },
        ],
      })}</script></head><body><main>${title}</main></body></html>`;
    }

    function buildBoardPage(
      pageNum: number,
      total = TOTAL_JOBS,
      options?: { omitCounts?: boolean; querySuffix?: string },
    ): string {
      const start = (pageNum - 1) * PER_PAGE + 1;
      const end = Math.min(pageNum * PER_PAGE, total);
      const cards: string[] = [];
      for (let i = start; i <= end; i++) {
        cards.push(buildCardHtml(i));
      }
      const query = options?.querySuffix ? `&${options.querySuffix}` : '';
      const hasNext = end < total;
      const nextLink = hasNext
        ? `<a rel="next" href="/jobs/search?page=${pageNum + 1}${query}">Next</a>`
        : '';
      const counts = options?.omitCounts
        ? ''
        : `<div class="table-counts">Displaying <b>${start} - ${end}</b> of <b>${total}</b> in total</div>`;
      return `<!doctype html><html><body>
        ${counts}
        <div aria-label="Jobs search results">${cards.join('')}</div>
        <nav aria-label="Pagination">
          <a aria-current="page" href="/jobs/search?page=${pageNum}${query}">${pageNum}</a>
          ${nextLink}
        </nav></body></html>`;
    }

    function installBoardMock(options?: {
      challengePage?: number;
      timeoutDetailIndex?: number;
      total?: number;
      omitCounts?: boolean;
      querySuffix?: string;
    }) {
      const counts = new Map<string, number>();
      const total = options?.total ?? TOTAL_JOBS;
      let currentUrl = '';

      const fakePage = {
        goto: jest.fn(),
        content: jest.fn(async () => {
          if (currentUrl.includes('/jobs/search')) {
            const m = /[?&]page=(\d+)/.exec(currentUrl);
            const pageNum = m ? parseInt(m[1], 10) : 1;
            if (options?.challengePage === pageNum) {
              return '<html><head><script src="https://x.awswaf.com/challenge.js"></script></head><body><div id="challenge-container"></div></body></html>';
            }
            return buildBoardPage(pageNum, total, {
              omitCounts: options?.omitCounts,
              querySuffix: options?.querySuffix,
            });
          }
          const dm = /\/jobs\/role-(\d+)-/.exec(currentUrl);
          const idx = dm ? parseInt(dm[1], 10) : 1;
          return buildDetailHtml(idx);
        }),
        close: jest.fn().mockResolvedValue(undefined),
      };

      jest.spyOn(BrowserPool, 'getPage').mockResolvedValue(fakePage as any);
      jest.spyOn(BrowserPool, 'navigate').mockImplementation(async (_p, url) => {
        currentUrl = url;
        counts.set(url, (counts.get(url) ?? 0) + 1);
        if (url.includes('/jobs/search')) {
          const m = /[?&]page=(\d+)/.exec(url);
          const pageNum = m ? parseInt(m[1], 10) : 1;
          if (options?.challengePage === pageNum) {
            return {
              status: () => 202,
              headers: () => ({ 'x-amzn-waf-action': 'challenge' }),
            } as any;
          }
        }
        if (
          options?.timeoutDetailIndex !== undefined &&
          url.includes(`/jobs/role-${options.timeoutDetailIndex}-`)
        ) {
          throw new Error('net::ERR_CONNECTION_TIMED_OUT');
        }
        return {
          status: () => 200,
          headers: () => ({ 'content-type': 'text/html' }),
        } as any;
      });

      return { counts };
    }

    it('returns 10 jobs with a page-2 AWS WAF diagnostic and resumes pages 2..10 without re-fetching page 1 or its details', async () => {
      // Run 1: page 1 succeeds (10 of 96), page 2 hits HTTP 202 AWS WAF challenge.
      const run1 = installBoardMock({ challengePage: 2 });
      const first = await service.scrape(
        new ScraperInputDto({ companyDomain: ['rdw.com'], resultsWanted: 100 }),
      );

      expect(first.jobs).toHaveLength(10);
      expect(first.diagnostics?.reason).toBe('blocked');
      expect(first.diagnostics?.detail).toContain('search page 2');
      expect(first.diagnostics?.detail).toContain('HTTP 202 AWS WAF challenge');
      expect(first.diagnostics?.detail).toContain('received 10 of 96 expected');
      expect(run1.counts.get('https://careers.rdw.com/jobs/search')).toBe(1);

      // Mutate a job returned by the partial run (e.g. downstream salary post-processing)
      // and verify retry progress stays isolated.
      first.jobs[0].compensation = {
        minAmount: 100000,
        maxAmount: 120000,
        currency: 'USD',
      } as any;

      // Run 2: challenge clears; pages 2..10 succeed and return all 96 unique jobs.
      const run2 = installBoardMock();
      const second = await service.scrape(
        new ScraperInputDto({ companyDomain: ['rdw.com'], resultsWanted: 100 }),
      );

      expect(second.diagnostics).toBeUndefined();
      expect(second.jobs).toHaveLength(96);
      expect(second.jobs[0].compensation).toBeUndefined();
      expect(new Set(second.jobs.map((j) => j.id)).size).toBe(96);
      // Page 1 and its 10 details were NOT re-fetched on resume.
      expect(run2.counts.get('https://careers.rdw.com/jobs/search')).toBeUndefined();
      for (let i = 1; i <= 10; i++) {
        expect(
          run2.counts.get(`https://careers.rdw.com/jobs/role-${i}-${4000 + i}`),
        ).toBeUndefined();
      }
      // Pages 2..10 were each fetched once.
      for (let p = 2; p <= 10; p++) {
        expect(
          run2.counts.get(`https://careers.rdw.com/jobs/search?page=${p}`),
        ).toBe(1);
      }

      // Run 3: progress was discarded upon completion, so a later scrape fetches page 1 fresh.
      const run3 = installBoardMock({ total: 6 });
      const third = await service.scrape(
        new ScraperInputDto({ companyDomain: ['rdw.com'], resultsWanted: 100 }),
      );
      expect(third.jobs).toHaveLength(6);
      expect(run3.counts.get('https://careers.rdw.com/jobs/search')).toBe(1);
    });

    it('discards retry progress after TTL expiry and re-fetches page 1', async () => {
      const baseNow = 1_800_000_000_000;
      const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(baseNow);

      installBoardMock({ challengePage: 2 });
      const first = await service.scrape(
        new ScraperInputDto({ companyDomain: ['rdw.com'], resultsWanted: 100 }),
      );
      expect(first.jobs).toHaveLength(10);

      // Advance past TTL.
      nowSpy.mockReturnValue(baseNow + RDW_RETRY_PROGRESS_TTL_MS + 1);
      const run2 = installBoardMock();
      const second = await service.scrape(
        new ScraperInputDto({ companyDomain: ['rdw.com'], resultsWanted: 100 }),
      );
      expect(second.jobs).toHaveLength(96);
      expect(run2.counts.get('https://careers.rdw.com/jobs/search')).toBe(1);
    });

    it('does not reuse retry progress when the query changes', async () => {
      installBoardMock({ challengePage: 2 });
      await service.scrape(
        new ScraperInputDto({ companyDomain: ['rdw.com'], resultsWanted: 100 }),
      );

      const run2 = installBoardMock();
      const filtered = await service.scrape(
        new ScraperInputDto({
          companyDomain: ['rdw.com'],
          searchTerm: 'propulsion',
          resultsWanted: 100,
        }),
      );
      expect(run2.counts.get('https://careers.rdw.com/jobs/search')).toBe(1);
      expect(filtered.jobs).toHaveLength(1);
      expect(filtered.jobs[0].title).toContain('Propulsion Systems Engineer 15');
    });

    it('ignores retry progress on forced refresh (include_raw capture context)', async () => {
      installBoardMock({ challengePage: 2 });
      await service.scrape(
        new ScraperInputDto({ companyDomain: ['rdw.com'], resultsWanted: 100 }),
      );

      const run2 = installBoardMock();
      const refreshed = await runWithRawCapture(createRawCaptureSink(), () =>
        service.scrape(
          new ScraperInputDto({ companyDomain: ['rdw.com'], resultsWanted: 100 }),
        ),
      );
      expect(refreshed.jobs).toHaveLength(96);
      expect(run2.counts.get('https://careers.rdw.com/jobs/search')).toBe(1);
    });

    it('accepts a valid final page with 6 jobs even without a total count', async () => {
      installBoardMock({ total: 16, omitCounts: true });
      const result = await service.scrape(
        new ScraperInputDto({ companyDomain: ['rdw.com'], resultsWanted: 100 }),
      );
      expect(result.jobs).toHaveLength(16);
      expect(result.diagnostics).toBeUndefined();
    });

    it('reports a detail timeout and retries only the failed detail', async () => {
      installBoardMock({ total: 6, timeoutDetailIndex: 3 });
      const first = await service.scrape(
        new ScraperInputDto({ companyDomain: ['rdw.com'], resultsWanted: 100 }),
      );
      expect(first.jobs).toHaveLength(5);
      expect(first.diagnostics?.reason).toBe('timeout');
      expect(first.diagnostics?.detail).toContain('1 of 6 detail requests failed');

      const run2 = installBoardMock({ total: 6 });
      const second = await service.scrape(
        new ScraperInputDto({ companyDomain: ['rdw.com'], resultsWanted: 100 }),
      );
      expect(second.jobs).toHaveLength(6);
      expect(second.diagnostics).toBeUndefined();
      // Only detail 3 should have been fetched on retry.
      expect(Array.from(run2.counts.keys())).toEqual([
        'https://careers.rdw.com/jobs/role-3-4003',
      ]);
    });

    it('honors an intentional resultsWanted subset without fetching remaining pages', async () => {
      const run = installBoardMock();
      const result = await service.scrape(
        new ScraperInputDto({ companyDomain: ['rdw.com'], resultsWanted: 10 }),
      );
      expect(result.jobs).toHaveLength(10);
      expect(result.diagnostics).toBeUndefined();
      expect(run.counts.get('https://careers.rdw.com/jobs/search')).toBe(1);
      expect(run.counts.get('https://careers.rdw.com/jobs/search?page=2')).toBeUndefined();
    });

    it('finds a filtered match on a later page even when resultsWanted is 1', async () => {
      const run = installBoardMock({ total: 20 });
      const result = await service.scrape(
        new ScraperInputDto({
          companyDomain: ['rdw.com'],
          resultsWanted: 1,
          searchTerm: 'propulsion',
        }),
      );
      expect(result.jobs).toHaveLength(1);
      expect(result.jobs[0].title).toBe('Propulsion Systems Engineer 15');
      expect(result.diagnostics).toBeUndefined();
      expect(run.counts.get('https://careers.rdw.com/jobs/search?page=2')).toBe(1);
    });
  });
});
