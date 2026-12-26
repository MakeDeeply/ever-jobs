import { Test, TestingModule } from '@nestjs/testing';
import { HireserveModule, HireserveService } from '@ever-jobs/source-ats-hireserve';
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
  <div class="vacancy-card">
    <a href="/vacancy/senior-platform-engineer-407240.html">Senior Platform Engineer</a>
    <span>Location: London</span>
    <span>Work Type: Full-time</span>
  </div>
  <div class="vacancy-card">
    <a href="/vacancy/data-scientist-407241.html">Data Scientist</a>
    <span>Location: Bristol</span>
  </div>
</body></html>`;

describe('HireserveService descriptionDepth board mode', () => {
  let service: HireserveService;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [HireserveModule],
    }).compile();
    service = module.get<HireserveService>(HireserveService);
  });

  beforeEach(() => {
    mockGet.mockReset();
    mockSetHeaders.mockReset();
  });

  it('skips per-job detail requests in board mode and returns listing jobs without false partial diagnostics', async () => {
    mockGet.mockImplementation((url: string) => {
      if (url.includes('/vacancy/') || url.includes('show_job')) {
        throw new Error(`Unexpected detail request in board mode: ${url}`);
      }
      return Promise.resolve({ data: LISTING_HTML });
    });

    const res = await service.scrape(
      new ScraperInputDto({
        siteType: [Site.HIRESERVE],
        companyUrl:
          'https://acme.hireserve-projects.com/wd/plsql/wd_portal.list?p_web_site_id=1234',
        descriptionFormat: DescriptionFormat.PLAIN,
        descriptionDepth: 'board',
      }),
    );

    expect(res.diagnostics).toBeUndefined();
    expect(res.jobs).toHaveLength(2);
    expect(res.jobs[0].id).toBeTruthy();
    expect(res.jobs[0].title).toBe('Senior Platform Engineer');
    expect(res.jobs[0].jobUrl).toContain('/vacancy/senior-platform-engineer-407240.html');
    expect(
      mockGet.mock.calls.some(
        ([url]: [string]) => url.includes('/vacancy/') || url.includes('show_job'),
      ),
    ).toBe(false);
  });
});
