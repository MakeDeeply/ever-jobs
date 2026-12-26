import { Test, TestingModule } from '@nestjs/testing';
import { TaleezModule, TaleezService } from '@ever-jobs/source-ats-taleez';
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

const BOARD_HTML = `<!DOCTYPE html><html><body>
  <a href="https://taleez.com/apply/staff-security-engineer-paris">Apply</a>
  <a href="https://taleez.com/apply/frontend-developer-lyon">Apply</a>
</body></html>`;

describe('TaleezService descriptionDepth board mode', () => {
  let service: TaleezService;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [TaleezModule],
    }).compile();
    service = module.get<TaleezService>(TaleezService);
  });

  beforeEach(() => {
    mockGet.mockReset();
    mockSetHeaders.mockReset();
  });

  it('skips detail page fetches in board mode and derives valid fallback titles from role slugs', async () => {
    mockGet.mockImplementation((url: string) => {
      if (url.includes('/apply/')) {
        throw new Error(`Unexpected detail request in board mode: ${url}`);
      }
      return Promise.resolve({ data: BOARD_HTML });
    });

    const res = await service.scrape(
      new ScraperInputDto({
        siteType: [Site.TALEEZ],
        companySlug: 'acme',
        descriptionFormat: DescriptionFormat.PLAIN,
        descriptionDepth: 'board',
      }),
    );

    expect(res.diagnostics).toBeUndefined();
    expect(res.jobs).toHaveLength(2);
    expect(res.jobs[0].id).toBeTruthy();
    expect(res.jobs[0].title).toBeTruthy();
    expect(res.jobs[0].jobUrl).toBe('https://taleez.com/apply/staff-security-engineer-paris');
    expect(
      mockGet.mock.calls.some(([url]: [string]) => url.includes('/apply/')),
    ).toBe(false);
  });

  it('still verifies a direct /apply/{slug} URL in board mode so expired links do not become jobs', async () => {
    mockGet.mockRejectedValueOnce({ response: { status: 404 }, message: 'Not Found' });

    const res = await service.scrape(
      new ScraperInputDto({
        siteType: [Site.TALEEZ],
        companyUrl: 'https://taleez.com/apply/expired-role-slug',
        descriptionFormat: DescriptionFormat.PLAIN,
        descriptionDepth: 'board',
      }),
    );

    expect(res.jobs).toHaveLength(0);
    expect(mockGet).toHaveBeenCalledWith(
      'https://taleez.com/apply/expired-role-slug',
      expect.any(Object),
    );
  });
});
