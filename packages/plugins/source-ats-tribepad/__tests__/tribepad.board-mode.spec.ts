import { Test, TestingModule } from '@nestjs/testing';
import { TribepadModule, TribepadService } from '@ever-jobs/source-ats-tribepad';
import { ScraperInputDto, Site, DescriptionFormat } from '@ever-jobs/models';

const mockGet = jest.fn();
const mockSetHeaders = jest.fn();

jest.mock('@ever-jobs/common', () => {
  const actual = jest.requireActual('@ever-jobs/common');
  return {
    ...actual,
    createHttpClient: jest.fn(() => ({ get: mockGet, setHeaders: mockSetHeaders })),
  };
});

const SEARCH_HTML = `<!DOCTYPE html><html><body>
  <div class="sitebuilder-job-results-item">
    <h2 class="sitebuilder-job-results-title">
      <a href="/members/modules/job/detail.php?record=7001">Site Reliability Engineer</a>
    </h2>
    <ul class="sitebuilder-job-results-meta"><li>London</li></ul>
  </div>
  <div class="sitebuilder-job-results-item">
    <h2 class="sitebuilder-job-results-title">
      <a href="/members/modules/job/detail.php?record=7002">Solutions Architect</a>
    </h2>
    <ul class="sitebuilder-job-results-meta"><li>Manchester</li></ul>
  </div>
</body></html>`;

describe('TribepadService descriptionDepth board mode', () => {
  let service: TribepadService;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [TribepadModule],
    }).compile();
    service = module.get<TribepadService>(TribepadService);
  });

  beforeEach(() => {
    mockGet.mockReset();
    mockSetHeaders.mockReset();
  });

  it('skips per-job detail requests in board mode and returns listing jobs without diagnostics', async () => {
    mockGet.mockImplementation((url: string) => {
      if (url.includes('detail.php')) {
        throw new Error(`Unexpected detail request in board mode: ${url}`);
      }
      return Promise.resolve({ data: SEARCH_HTML });
    });

    const res = await service.scrape(
      new ScraperInputDto({
        siteType: [Site.TRIBEPAD],
        companySlug: 'acme',
        descriptionFormat: DescriptionFormat.PLAIN,
        descriptionDepth: 'board',
      }),
    );

    expect(res.diagnostics).toBeUndefined();
    expect(res.jobs).toHaveLength(2);
    expect(res.jobs[0].id).toBeTruthy();
    expect(res.jobs[0].title).toBe('Site Reliability Engineer');
    expect(res.jobs[0].jobUrl).toContain('record=7001');
    expect(mockGet).toHaveBeenCalledTimes(1);
  });
});
