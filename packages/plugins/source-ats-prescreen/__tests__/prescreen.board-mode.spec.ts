import { Test, TestingModule } from '@nestjs/testing';
import { PrescreenModule, PrescreenService } from '@ever-jobs/source-ats-prescreen';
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

const LISTING_HTML = `<!DOCTYPE html><html><body>
  <div id="jobList">
    <div class="job-item">
      <a class="job-title" href="/job/abc123token">Backend Engineer</a>
      <span class="job-location">Vienna, Austria</span>
    </div>
    <div class="job-item">
      <a class="job-title" href="/job/def456token">Product Designer</a>
      <span class="job-location">Berlin, Germany</span>
    </div>
  </div>
</body></html>`;

describe('PrescreenService descriptionDepth board mode', () => {
  let service: PrescreenService;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [PrescreenModule],
    }).compile();
    service = module.get<PrescreenService>(PrescreenService);
  });

  beforeEach(() => {
    mockGet.mockReset();
    mockSetHeaders.mockReset();
  });

  it('skips detail and full-ad requests in board mode and returns listing jobs without diagnostics', async () => {
    mockGet.mockImplementation((url: string) => {
      if (url.includes('/job/')) {
        throw new Error(`Unexpected detail request in board mode: ${url}`);
      }
      return Promise.resolve({ data: LISTING_HTML });
    });

    const res = await service.scrape(
      new ScraperInputDto({
        siteType: [Site.PRESCREEN],
        companySlug: 'acme',
        descriptionFormat: DescriptionFormat.PLAIN,
        descriptionDepth: 'board',
      }),
    );

    expect(res.diagnostics).toBeUndefined();
    expect(res.jobs).toHaveLength(2);
    expect(res.jobs[0].id).toBeTruthy();
    expect(res.jobs[0].title).toBe('Backend Engineer');
    expect(res.jobs[0].jobUrl).toContain('/job/abc123token');
    expect(mockGet).toHaveBeenCalledTimes(1);
  });
});
