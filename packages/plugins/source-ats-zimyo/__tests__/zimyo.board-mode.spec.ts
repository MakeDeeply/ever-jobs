import { Test, TestingModule } from '@nestjs/testing';
import { ZimyoModule, ZimyoService } from '@ever-jobs/source-ats-zimyo';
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

describe('ZimyoService descriptionDepth board mode', () => {
  let service: ZimyoService;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [ZimyoModule],
    }).compile();
    service = module.get<ZimyoService>(ZimyoService);
  });

  beforeEach(() => {
    mockGet.mockReset();
    mockSetHeaders.mockReset();
  });

  it('skips widget/jobDetails requests in board mode and returns listing jobs without diagnostics', async () => {
    mockGet.mockImplementation((url: string) => {
      if (url.includes('jobDetails')) {
        throw new Error(`Unexpected detail request in board mode: ${url}`);
      }
      if (url.includes('orgDetails')) {
        return Promise.resolve({
          data: { error: false, data: [{ ORG_NAME: 'Acme India' }] },
        });
      }
      return Promise.resolve({
        data: {
          error: false,
          data: {
            totalCount: 2,
            page: 1,
            result: [
              {
                JOB_ID: 501,
                JOB_TITLE: 'Senior QA Engineer',
                LOCATION_NAME: 'Bengaluru',
                EMPLOYEMENT: 'Full-Time',
                CREATED_ON: '2026-12-01',
              },
              {
                JOB_ID: 502,
                JOB_TITLE: 'DevOps Engineer',
                LOCATION_NAME: 'Remote',
                EMPLOYEMENT: 'Full-Time',
                CREATED_ON: '2026-12-02',
              },
            ],
          },
        },
      });
    });

    const res = await service.scrape(
      new ScraperInputDto({
        siteType: [Site.ZIMYO],
        companySlug: '42',
        descriptionFormat: DescriptionFormat.PLAIN,
        descriptionDepth: 'board',
      }),
    );

    expect(res.diagnostics).toBeUndefined();
    expect(res.jobs).toHaveLength(2);
    expect(res.jobs[0].id).toBeTruthy();
    expect(res.jobs[0].title).toBe('Senior QA Engineer');
    expect(res.jobs[0].jobUrl).toBeTruthy();
    expect(
      mockGet.mock.calls.some(([url]: [string]) => url.includes('jobDetails')),
    ).toBe(false);
  });
});
