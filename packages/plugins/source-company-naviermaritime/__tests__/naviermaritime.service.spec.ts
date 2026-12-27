import { Test, TestingModule } from '@nestjs/testing';
import { ScraperInputDto, Site } from '@ever-jobs/models';
import { createHttpClient } from '@ever-jobs/common';
import { NavierMaritimeService } from '../src/naviermaritime.service';
import {
  NAVIERMARITIME_ALLOWED_HOSTS,
  NAVIERMARITIME_CAREERS_URL,
  NAVIERMARITIME_ORIGIN,
} from '../src/naviermaritime.constants';

jest.mock('@ever-jobs/common', () => {
  const actual = jest.requireActual('@ever-jobs/common');
  return {
    ...actual,
    createHttpClient: jest.fn(),
  };
});

const mockedCreateHttpClient = createHttpClient as jest.MockedFunction<typeof createHttpClient>;

const CAREERS_HTML = `<!DOCTYPE html>
<html>
<head><title>Navier | Careers</title></head>
<body>
  <section class="sec">
    <div class="wrap">
      <p class="eyebrow">Open roles</p>
      <div class="career-role">
        <p class="eyebrow career-role-title">Senior Naval Architect · Engineering · Alameda, California</p>
        <p class="lede career-role-lede">Design the hulls and foils of the 45 to 180 ft vessels, from first lines to sea trials. You will work with our lead naval architect and the flight control team, so hull, foils and software are designed together.</p>
        <a class="btn solid career-role-btn w-button" href="/contact?topic=Careers&amp;role=Senior%20Naval%20Architect">Apply →</a>
      </div>
      <div class="career-role">
        <p class="eyebrow career-role-title">Head of Production · Manufacturing · Alameda, California</p>
        <p class="lede career-role-lede">Take the platform from one hangar to volume. You will own the build line, suppliers, quality and cost, and set up production as the fleet grows.</p>
        <a class="btn solid career-role-btn w-button" href="/contact?topic=Careers&amp;role=Head%20of%20Production">Apply →</a>
      </div>
      <div class="career-role">
        <p class="eyebrow career-role-title">Senior Operations Leader · Operations · Alameda, California, with travel</p>
        <p class="lede career-role-lede">Run deliveries and fleet operations as <span class="navier-bold">Navier</span> <span>networks open around the world. You will bring vessels, crews, charging and maintenance together so every fleet runs on one standard.</span></p>
        <a class="btn solid career-role-btn w-button" href="/contact?topic=Careers&amp;role=Senior%20Operations%20Leader">Apply →</a>
      </div>
      <div class="career-role">
        <p class="eyebrow career-role-title">Business Development, Commercial · Commercial · Alameda, California, with travel</p>
        <p class="lede career-role-lede">Bring <span class="navier-bold">Navier</span> <span>networks to resorts, ports, cities and operators. You will find the routes, build the business case with the customer and see the first boats onto the water.</span></p>
        <a class="btn solid career-role-btn w-button" href="/contact?topic=Careers&amp;role=Business%20Development%2C%20Commercial">Apply →</a>
      </div>
      <div class="career-role">
        <p class="eyebrow career-role-title">Senior Director, Government Partnerships · Government · Washington, D.C. or Alameda, California</p>
        <p class="lede career-role-lede">Lead our work with government customers and the partners who integrate on our platform. You will build long relationships and turn demonstrations into programs.</p>
        <a class="btn solid career-role-btn w-button" href="/contact?topic=Careers&amp;role=Senior%20Director%2C%20Government%20Partnerships">Apply →</a>
      </div>
    </div>
  </section>
</body>
</html>`;

describe('NavierMaritimeService', () => {
  let service: NavierMaritimeService;
  let mockGet: jest.Mock;

  beforeEach(async () => {
    mockGet = jest.fn().mockResolvedValue({ data: CAREERS_HTML });
    mockedCreateHttpClient.mockReturnValue({ get: mockGet } as any);

    const module: TestingModule = await Test.createTestingModule({
      providers: [NavierMaritimeService],
    }).compile();

    service = module.get<NavierMaritimeService>(NavierMaritimeService);
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('scrapes all 5 roles with titles, departments, descriptions, locations, and apply URLs', async () => {
    const result = await service.scrape(new ScraperInputDto());

    expect(mockedCreateHttpClient).toHaveBeenCalledWith(
      expect.objectContaining({
        allowedRedirectHosts: NAVIERMARITIME_ALLOWED_HOSTS,
      }),
    );
    expect(mockGet).toHaveBeenCalledWith(NAVIERMARITIME_CAREERS_URL);
    expect(result.diagnostics).toBeUndefined();
    expect(result.jobs).toHaveLength(5);

    const first = result.jobs[0];
    expect(first.id).toBe('naviermaritime-senior-naval-architect');
    expect(first.atsId).toBe('senior-naval-architect');
    expect(first.site).toBe(Site.NAVIERMARITIME);
    expect(first.atsType).toBe('naviermaritime');
    expect(first.title).toBe('Senior Naval Architect');
    expect(first.department).toBe('Engineering');
    expect(first.companyName).toBe('Navier');
    expect(first.companyUrl).toBe(NAVIERMARITIME_ORIGIN);
    expect(first.jobUrl).toBe(
      'https://www.naviermaritime.com/contact?topic=Careers&role=Senior%20Naval%20Architect',
    );
    expect(first.applyUrl).toBe(first.jobUrl);
    expect(first.description).toContain('Design the hulls and foils');
    expect(first.location?.city).toBe('Alameda');
    expect(first.location?.state).toBe('CA');
  });

  it('strips ", with travel" suffixes when parsing locations', async () => {
    const result = await service.scrape(new ScraperInputDto());
    const ops = result.jobs.find((j) => j.title === 'Senior Operations Leader');
    expect(ops).toBeDefined();
    expect(ops?.department).toBe('Operations');
    expect(ops?.location?.city).toBe('Alameda');
    expect(ops?.location?.state).toBe('CA');
    expect(ops?.locations).toHaveLength(1);
  });

  it('splits "or"-separated multi-location strings into multiple LocationDto entries', async () => {
    const result = await service.scrape(new ScraperInputDto());
    const gov = result.jobs.find((j) => j.title === 'Senior Director, Government Partnerships');
    expect(gov).toBeDefined();
    expect(gov?.department).toBe('Government');
    expect(gov?.locations).toHaveLength(2);
    expect(gov?.locations?.[0].city).toBe('Washington');
    expect(gov?.locations?.[1].city).toBe('Alameda');
    expect(gov?.locations?.[1].state).toBe('CA');
  });

  it('allows companyUrl overrides on navierboat.com, upgrades http to https, and warns on non-canonical host/path', async () => {
    const res = await service.scrape(
      new ScraperInputDto({ companyUrl: 'http://navierboat.com/careers?ref=old' }),
    );
    expect(mockGet).toHaveBeenCalledWith('https://navierboat.com/careers?ref=old');
    expect(res.jobs.length).toBeGreaterThan(0);
    expect(res.diagnostics?.reason).toBe('ok');
    expect(res.diagnostics?.detail).toContain('navierboat.com/careers');
    expect(res.diagnostics?.detail).toContain(NAVIERMARITIME_CAREERS_URL);
    expect(res.diagnostics?.detail).not.toContain('ref=old');
  });

  it('resolves bare domain and homepage URLs on legacy navierboat.com to the canonical careers URL without warning', async () => {
    for (const companyUrl of ['navierboat.com', 'https://navierboat.com/', 'https://naviermaritime.com/']) {
      mockGet.mockClear();
      const res = await service.scrape(new ScraperInputDto({ companyUrl }));
      expect(mockGet).toHaveBeenCalledWith(NAVIERMARITIME_CAREERS_URL);
      expect(res.diagnostics).toBeUndefined();
    }
  });

  it.each([
    'https://evil.example/careers',
    'https://naviermaritime.com.evil.example/careers',
    'http://169.254.169.254/latest/meta-data/',
    'not a url',
  ])('rejects off-domain or invalid companyUrl (%s) with bad_input', async (badUrl) => {
    const res = await service.scrape(new ScraperInputDto({ companyUrl: badUrl }));
    expect(mockGet).not.toHaveBeenCalled();
    expect(res.jobs).toEqual([]);
    expect(res.diagnostics?.reason).toBe('bad_input');
  });

  it('falls back to careersUrl when an apply link points off-domain and deduplicates identical titles', async () => {
    mockGet.mockResolvedValue({
      data: `
        <div class="career-role">
          <p class="career-role-title">Marine Engineer · Engineering · Alameda, California</p>
          <p class="career-role-lede">First role.</p>
          <a class="career-role-btn" href="https://evil.example/phish">Apply</a>
        </div>
        <div class="career-role">
          <p class="career-role-title">Marine Engineer · Engineering · Alameda, California</p>
          <p class="career-role-lede">Second role.</p>
          <a class="career-role-btn" href="/contact?topic=Careers&amp;role=Marine%20Engineer">Apply</a>
        </div>
      `,
    });

    const result = await service.scrape(new ScraperInputDto());
    expect(result.jobs).toHaveLength(2);
    expect(result.jobs[0].id).toBe('naviermaritime-marine-engineer');
    expect(result.jobs[0].jobUrl).toBe(NAVIERMARITIME_CAREERS_URL);
    expect(result.jobs[1].id).toBe('naviermaritime-marine-engineer-2');
    expect(result.jobs[1].jobUrl).toBe(
      'https://www.naviermaritime.com/contact?topic=Careers&role=Marine%20Engineer',
    );
  });

  it('filters by searchTerm, location, offset, and resultsWanted', async () => {
    const bySearch = await service.scrape(new ScraperInputDto({ searchTerm: 'naval' }));
    expect(bySearch.jobs.map((j) => j.title)).toEqual(['Senior Naval Architect']);

    const byLoc = await service.scrape(new ScraperInputDto({ location: 'washington' }));
    expect(byLoc.jobs.map((j) => j.title)).toEqual(['Senior Director, Government Partnerships']);

    const byFullState = await service.scrape(new ScraperInputDto({ location: 'Alameda, California' }));
    expect(byFullState.jobs).toHaveLength(5);

    const byDcPunctuated = await service.scrape(new ScraperInputDto({ location: 'Washington, D.C.' }));
    expect(byDcPunctuated.jobs.map((j) => j.title)).toEqual([
      'Senior Director, Government Partnerships',
    ]);

    const byOregonCode = await service.scrape(new ScraperInputDto({ location: 'OR' }));
    expect(byOregonCode.jobs).toHaveLength(0);

    const byOregonName = await service.scrape(new ScraperInputDto({ location: 'Oregon' }));
    expect(byOregonName.jobs).toHaveLength(0);

    const byRemoteAlameda = await service.scrape(
      new ScraperInputDto({ location: 'Remote, Alameda, CA' }),
    );
    expect(byRemoteAlameda.jobs).toHaveLength(0);

    const paged = await service.scrape(new ScraperInputDto({ offset: 1, resultsWanted: 2 }));
    expect(paged.jobs.map((j) => j.title)).toEqual([
      'Head of Production',
      'Senior Operations Leader',
    ]);
  });

  it('returns empty diagnostics when the page has no career-role blocks', async () => {
    mockGet.mockResolvedValue({ data: '<html><body><p>No openings</p></body></html>' });

    const result = await service.scrape(new ScraperInputDto());
    expect(result.jobs).toEqual([]);
    expect(result.diagnostics?.reason).toBe('empty');
  });

  it('classifies HTTP and network failures into ScrapeDiagnostics', async () => {
    mockGet.mockRejectedValue(Object.assign(new Error('Request failed'), { response: { status: 403 } }));

    const result = await service.scrape(new ScraperInputDto());
    expect(result.jobs).toEqual([]);
    expect(result.diagnostics?.reason).toBe('blocked');
  });
});
