import 'reflect-metadata';
import {
  CompensationInterval,
  DescriptionFormat,
  ScraperInputDto,
  Site,
} from '@ever-jobs/models';

const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('@ever-jobs/common', () => {
  const actual = jest.requireActual('@ever-jobs/common');
  return {
    ...actual,
    createHttpClient: jest.fn(() => ({
      get: mockGet,
      post: mockPost,
      setHeaders: jest.fn(),
    })),
  };
});

import { PaycomService } from '../src/paycom.service';
import {
  PaycomJobPosting,
  PaycomJobPreview,
} from '../src/paycom.types';

const CLIENTKEY = '03A0C40668106F27C234F910C58A5717';
const JWT = 'header.payload.signature';
const BOARD_RE = new RegExp(`/portal/${CLIENTKEY}/career-page$`);
const COMPANY_NAME_RE = /\/api\/ats\/company-name$/;
const DETAIL_RE = /\/api\/ats\/job-postings\/([^/?]+)$/;

/** Board HTML carrying the page-embedded bearer the React app boots. */
function boardHtml(jwt: string | null = JWT): string {
  const cfg = jwt
    ? `{"configsFromHost":{"sessionJWT":"${jwt}","other":1}}`
    : `{"configsFromHost":{"other":1}}`;
  return `<!doctype html><html><head><script>window.__BOOT__=${cfg}</script></head><body>Loading…</body></html>`;
}

/** A schema.org JobPosting carried as a JSON string in googleJobJson. */
function googleJobJson(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: 'Production Technician',
    datePosted: '2026-06-20T00:00:00-05:00',
    url: `https://www.paycomonline.net/v4/ats/web.php/portal/${CLIENTKEY}/jobs/60339`,
    ...over,
  });
}

function preview(over: Partial<PaycomJobPreview> = {}): PaycomJobPreview {
  return {
    jobId: 60339,
    jobTitle: 'Production Technician',
    locations: 'Seymour, IN 47274',
    remoteType: '',
    ...over,
  };
}

function posting(over: Partial<PaycomJobPosting> = {}): PaycomJobPosting {
  return {
    jobId: 60339,
    jobTitle: 'Production Technician',
    location: 'Seymour, IN 47274',
    positionType: 'Full Time',
    jobCategory: 'Manufacturing',
    remoteType: '',
    salaryRange: '',
    description: '<p>Build the bikes.</p>',
    qualifications: '<ul><li>2 years experience</li></ul>',
    googleJobJson: googleJobJson(),
    ...over,
  };
}

/**
 * Route the mocked client: board page → token HTML; company-name → display name;
 * search → previews envelope; per-id detail → `{ jobPosting }` envelope.
 */
function mockApi(opts: {
  board?: string | null;
  companyName?: string | null;
  previews?: PaycomJobPreview[];
  detailById?: Record<string, PaycomJobPosting | Error>;
}) {
  const {
    board = boardHtml(),
    companyName = 'Guardian Bikes',
    previews = [preview()],
    detailById = { '60339': posting() },
  } = opts;

  mockGet.mockImplementation((url: string) => {
    if (BOARD_RE.test(url)) {
      return board == null
        ? Promise.reject(makeHttpError(404))
        : Promise.resolve({ data: board });
    }
    if (COMPANY_NAME_RE.test(url)) {
      return Promise.resolve({ data: { companyName } });
    }
    const detail = url.match(DETAIL_RE);
    if (detail) {
      const entry = detailById[decodeURIComponent(detail[1])];
      if (entry == null) return Promise.reject(makeHttpError(404));
      if (entry instanceof Error) return Promise.reject(entry);
      return Promise.resolve({ data: { jobPosting: entry } });
    }
    return Promise.reject(new Error(`unexpected GET ${url}`));
  });

  mockPost.mockImplementation((url: string) => {
    if (url.includes('/api/ats/job-posting-previews/search')) {
      return Promise.resolve({ data: { jobPostingPreviews: previews, jobPostingPreviewsCount: previews.length } });
    }
    return Promise.reject(new Error(`unexpected POST ${url}`));
  });
}

function makeHttpError(status: number): Error {
  const err = new Error(`HTTP ${status}`) as Error & { response?: { status: number } };
  err.response = { status };
  return err;
}

function input(overrides: Partial<ScraperInputDto> = {}): ScraperInputDto {
  return {
    companySlug: CLIENTKEY,
    siteType: [Site.PAYCOM],
    resultsWanted: 100,
    ...overrides,
  } as ScraperInputDto;
}

describe('PaycomService', () => {
  let service: PaycomService;

  beforeEach(() => {
    mockGet.mockReset();
    mockPost.mockReset();
    service = new PaycomService();
  });

  it('maps the real API envelope, token, company-name, body and date', async () => {
    mockApi({});

    const res = await service.scrape(input({ descriptionFormat: DescriptionFormat.PLAIN }));

    expect(res.jobs).toHaveLength(1);
    const job = res.jobs[0];
    expect(job.title).toBe('Production Technician');
    // company name comes from /api/ats/company-name, not the clientkey
    expect(job.companyName).toBe('Guardian Bikes');
    // description is description + qualifications concatenated
    expect(job.description).toContain('Build the bikes.');
    expect(job.description).toContain('2 years experience');
    expect(job.location?.city).toBe('Seymour');
    expect(job.location?.state).toBe('IN');
    expect(job.employmentType).toBe('Full Time');
    expect(job.department).toBe('Manufacturing');
    expect(job.isRemote).toBe(false);
    // datePosted lives only inside googleJobJson
    expect(job.datePosted).toBe('2026-06-20');
    expect(job.site).toBe(Site.PAYCOM);
    expect(job.atsType).toBe('paycom');
    expect(job.atsId).toBe('60339');
    expect(job.id).toBe('paycom-60339');
    expect(job.jobUrl).toContain('/jobs/60339');
    expect(job.applyUrl).toContain('/jobs/60339');
  });

  it('POSTs the search with the full filtersForQuery object', async () => {
    mockApi({});

    await service.scrape(input());

    expect(mockPost).toHaveBeenCalledWith(
      expect.stringContaining('/api/ats/job-posting-previews/search'),
      expect.objectContaining({
        skip: 0,
        take: expect.any(Number),
        filtersForQuery: expect.objectContaining({ workEnvironments: [], categories: [] }),
      }),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: `Bearer ${JWT}` }),
      }),
    );
  });

  it('reads structured compensation from the googleJobJson baseSalary', async () => {
    mockApi({
      detailById: {
        '60339': posting({
          googleJobJson: googleJobJson({
            baseSalary: {
              '@type': 'MonetaryAmount',
              currency: 'USD',
              value: { '@type': 'QuantitativeValue', minValue: 60000, maxValue: 80000, unitText: 'YEAR' },
            },
          }),
        }),
      },
    });

    const res = await service.scrape(input());

    expect(res.jobs[0].compensation).toMatchObject({
      minAmount: 60000,
      maxAmount: 80000,
      currency: 'USD',
      interval: CompensationInterval.YEARLY,
    });
    expect(res.jobs[0].salarySource).toBe('structured');
  });

  it('detects a remote role from the remoteType code', async () => {
    mockApi({
      previews: [preview({ remoteType: 'R' })],
      detailById: { '60339': posting({ remoteType: 'R', location: 'Remote' }) },
    });

    const res = await service.scrape(input());

    expect(res.jobs[0].isRemote).toBe(true);
    expect(res.jobs[0].workFromHomeType).toBe('Remote');
  });

  it('resolves the clientkey from a board companyUrl (portal path or query)', async () => {
    mockApi({});

    const fromPath = await service.scrape(
      input({
        companySlug: undefined,
        companyUrl: `https://www.paycomonline.net/v4/ats/web.php/portal/${CLIENTKEY}/career-page`,
      }),
    );
    expect(fromPath.jobs).toHaveLength(1);

    const fromQuery = await service.scrape(
      input({
        companySlug: undefined,
        companyUrl: `https://www.paycomonline.net/v4/ats/web.php/jobs?clientkey=${CLIENTKEY}`,
      }),
    );
    expect(fromQuery.jobs).toHaveLength(1);
  });

  it('returns empty when the board exposes no sessionJWT', async () => {
    mockApi({ board: boardHtml(null) });

    const res = await service.scrape(input());

    expect(res.jobs).toHaveLength(0);
    // never reaches the search API without a token
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('returns empty for an unknown tenant (board 404)', async () => {
    mockApi({ board: null });

    const res = await service.scrape(input());

    expect(res.jobs).toHaveLength(0);
  });

  it('returns empty when neither companySlug nor companyUrl is provided', async () => {
    mockApi({});

    const res = await service.scrape(input({ companySlug: undefined, companyUrl: undefined }));

    expect(res.jobs).toHaveLength(0);
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('still maps a job when its detail fetch fails (preview-only fallback)', async () => {
    mockApi({ detailById: { '60339': makeHttpError(404) } });

    const res = await service.scrape(input());

    expect(res.jobs).toHaveLength(1);
    expect(res.jobs[0].title).toBe('Production Technician');
    expect(res.jobs[0].companyName).toBe('Guardian Bikes');
    expect(res.jobs[0].description).toBeNull();
  });

  it('dedupes by jobId and respects resultsWanted', async () => {
    mockApi({
      previews: [preview({ jobId: 1 }), preview({ jobId: 1 }), preview({ jobId: 2 }), preview({ jobId: 3 })],
      detailById: {
        '1': posting({ jobId: 1 }),
        '2': posting({ jobId: 2 }),
        '3': posting({ jobId: 3 }),
      },
    });

    const res = await service.scrape(input({ resultsWanted: 2 }));

    expect(res.jobs.map((j) => j.atsId)).toEqual(['1', '2']);
  });

  it('uses the regional boardOrigin and API origin for a us-west companyUrl', async () => {
    const westBoardOrigin = 'https://phx.us-west.paycomonline.net';
    const westApiOrigin = 'https://portal-applicant-tracking.us-west.paycomonline.net';
    const westHtml =
      boardHtml() +
      `<script src="${westApiOrigin}/career-portal/sprawl.json"></script>`;

    mockGet.mockImplementation((url: string) => {
      if (url === `${westBoardOrigin}/v4/ats/web.php/portal/${CLIENTKEY}/career-page`) {
        return Promise.resolve({ data: westHtml });
      }
      if (url === `${westApiOrigin}/api/ats/company-name`) {
        return Promise.resolve({ data: { companyName: 'QUAISE ENERGY INC' } });
      }
      if (url === `${westApiOrigin}/api/ats/job-postings/60339`) {
        return Promise.resolve({
          data: { jobPosting: posting({ googleJobJson: undefined }) },
        });
      }
      return Promise.reject(new Error(`unexpected GET ${url}`));
    });
    mockPost.mockImplementation((url: string) => {
      if (url === `${westApiOrigin}/api/ats/job-posting-previews/search`) {
        return Promise.resolve({
          data: { jobPostingPreviews: [preview()], jobPostingPreviewsCount: 1 },
        });
      }
      return Promise.reject(new Error(`unexpected POST ${url}`));
    });

    const res = await service.scrape(
      input({
        companySlug: undefined,
        companyUrl: `${westBoardOrigin}/v4/ats/web.php/portal/${CLIENTKEY}/career-page`,
      }),
    );

    expect(res.jobs).toHaveLength(1);
    expect(res.jobs[0].companyName).toBe('QUAISE ENERGY INC');
    expect(res.jobs[0].jobUrl).toBe(
      `${westBoardOrigin}/v4/ats/web.php/portal/${CLIENTKEY}/jobs/60339`,
    );
    expect(res.jobs[0].applyUrl).toBe(res.jobs[0].jobUrl);
  });

  it('derives the regional API origin from the board hostname when HTML omits it', async () => {
    const westBoardOrigin = 'https://phx.us-west.paycomonline.net';
    const westApiOrigin = 'https://portal-applicant-tracking.us-west.paycomonline.net';

    mockGet.mockImplementation((url: string) => {
      if (url === `${westBoardOrigin}/v4/ats/web.php/portal/${CLIENTKEY}/career-page`) {
        return Promise.resolve({ data: boardHtml() });
      }
      if (url === `${westApiOrigin}/api/ats/company-name`) {
        return Promise.resolve({ data: { companyName: 'West Co' } });
      }
      if (url === `${westApiOrigin}/api/ats/job-postings/60339`) {
        return Promise.resolve({ data: { jobPosting: posting() } });
      }
      return Promise.reject(new Error(`unexpected GET ${url}`));
    });
    mockPost.mockImplementation((url: string) => {
      if (url === `${westApiOrigin}/api/ats/job-posting-previews/search`) {
        return Promise.resolve({
          data: { jobPostingPreviews: [preview()], jobPostingPreviewsCount: 1 },
        });
      }
      return Promise.reject(new Error(`unexpected POST ${url}`));
    });

    const res = await service.scrape(
      input({
        companySlug: undefined,
        companyUrl: `${westBoardOrigin}/v4/ats/web.php/portal/${CLIENTKEY}/career-page`,
      }),
    );

    expect(res.jobs).toHaveLength(1);
    expect(res.jobs[0].companyName).toBe('West Co');
  });

  it('falls back to regional board origin when bare companySlug gets the www unavailable stub', async () => {
    const westBoardOrigin = 'https://phx.us-west.paycomonline.net';
    const westApiOrigin = 'https://portal-applicant-tracking.us-west.paycomonline.net';

    mockGet.mockImplementation((url: string) => {
      if (url === `https://www.paycomonline.net/v4/ats/web.php/portal/${CLIENTKEY}/career-page`) {
        return Promise.resolve({
          data: '<div style="text-align: center;">Job board does not exist or is unavailable at this time.</div>',
        });
      }
      if (url === `${westBoardOrigin}/v4/ats/web.php/portal/${CLIENTKEY}/career-page`) {
        return Promise.resolve({
          data: `${boardHtml()}<script src="${westApiOrigin}/career-portal/sprawl.json"></script>`,
        });
      }
      if (url === `${westApiOrigin}/api/ats/company-name`) {
        return Promise.resolve({ data: { companyName: 'QUAISE ENERGY INC' } });
      }
      if (url === `${westApiOrigin}/api/ats/job-postings/60339`) {
        return Promise.resolve({ data: { jobPosting: posting() } });
      }
      return Promise.reject(new Error(`unexpected GET ${url}`));
    });
    mockPost.mockImplementation((url: string) => {
      if (url === `${westApiOrigin}/api/ats/job-posting-previews/search`) {
        return Promise.resolve({
          data: { jobPostingPreviews: [preview()], jobPostingPreviewsCount: 1 },
        });
      }
      return Promise.reject(new Error(`unexpected POST ${url}`));
    });

    const res = await service.scrape(input({ companySlug: CLIENTKEY, companyUrl: undefined }));

    expect(res.jobs).toHaveLength(1);
    expect(res.jobs[0].companyName).toBe('QUAISE ENERGY INC');
  });

  it('ignores lookalike or credentialed hosts when resolving boardOrigin', async () => {
    mockApi({});

    const res = await service.scrape(
      input({
        companySlug: CLIENTKEY,
        companyUrl: `https://evilpaycomonline.net/v4/ats/web.php/portal/${CLIENTKEY}/career-page`,
      }),
    );

    expect(res.jobs).toHaveLength(1);
    expect(mockGet).toHaveBeenCalledWith(
      `https://www.paycomonline.net/v4/ats/web.php/portal/${CLIENTKEY}/career-page`,
      expect.anything(),
    );
  });

  it('reports not_found when all Paycom board hosts return the unavailable stub', async () => {
    mockGet.mockResolvedValue({
      data: 'Job board does not exist or is unavailable at this time.',
    });

    const res = await service.scrape(input({ companySlug: CLIENTKEY, companyUrl: undefined }));

    expect(res.jobs).toEqual([]);
    expect(res.diagnostics?.reason).toBe('not_found');
  });

  it('reports blocked when the Paycom board returns HTTP 403', async () => {
    mockGet.mockRejectedValue(
      Object.assign(new Error('Forbidden'), { response: { status: 403 } }),
    );

    const res = await service.scrape(input({ companySlug: CLIENTKEY, companyUrl: undefined }));

    expect(res.jobs).toEqual([]);
    expect(res.diagnostics?.reason).toBe('blocked');
  });

  it('skips per-job detail requests when descriptionDepth is board (Spec 5177)', async () => {
    const boardHtml = `<html><script>configsFromHost={"sessionJWT":"tok123"};</script></html>`;
    mockGet.mockImplementation(async (url: string) => {
      if (url.includes('/career-page')) return { data: boardHtml };
      if (url.includes('/company-name')) return { data: { companyName: 'Acme Corp' } };
      throw new Error(`unexpected detail GET: ${url}`);
    });
    mockPost.mockResolvedValue({
      data: {
        jobPostingPreviews: [preview()],
        jobPostingPreviewsCount: 1,
      },
    });

    const res = await service.scrape(
      input({ companySlug: CLIENTKEY, companyUrl: undefined, descriptionDepth: 'board' }),
    );

    expect(res.jobs).toHaveLength(1);
    expect(res.jobs[0].atsId).toBe('60339');
    expect(res.jobs[0].title).toBeTruthy();
    expect(res.jobs[0].jobUrl).toBeTruthy();
    expect(res.diagnostics).toBeUndefined();
  });
});
