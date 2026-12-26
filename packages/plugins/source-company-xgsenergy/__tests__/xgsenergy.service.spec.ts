import { readFileSync } from 'fs';
import { join } from 'path';
import { ScraperInputDto, Site } from '@ever-jobs/models';

const careersHtml = readFileSync(join(__dirname, 'fixtures', 'careers.html'), 'utf8');

const getMock = jest.fn();
const getPageMock = jest.fn();
const navigateMock = jest.fn();
const getEffectiveCrawlPolicyMock = jest.fn();
const getEffectiveProxiesMock = jest.fn();
jest.mock('@ever-jobs/common', () => {
  const actual = jest.requireActual('@ever-jobs/common');
  return {
    ...actual,
    createHttpClient: jest.fn(() => ({ get: getMock })),
    getEffectiveCrawlPolicy: (...args: unknown[]) => getEffectiveCrawlPolicyMock(...args),
    getEffectiveProxies: (...args: unknown[]) => getEffectiveProxiesMock(...args),
    BrowserPool: {
      ...actual.BrowserPool,
      getPage: (...args: unknown[]) => getPageMock(...args),
      navigate: (...args: unknown[]) => navigateMock(...args),
    },
  };
});

import { XgsEnergyService } from '../src/xgsenergy.service';
import { XGSENERGY_ALLOWED_HOSTS } from '../src/xgsenergy.constants';

function live(): void {
  getMock.mockReset();
  getMock.mockResolvedValue({ data: careersHtml });
}

describe('XgsEnergyService', () => {
  let service: XgsEnergyService;

  beforeEach(() => {
    getMock.mockReset();
    getPageMock.mockReset();
    navigateMock.mockReset();
    getEffectiveCrawlPolicyMock.mockReset();
    getEffectiveCrawlPolicyMock.mockReturnValue({ proxyRotation: 'per-host' });
    getEffectiveProxiesMock.mockReset();
    getEffectiveProxiesMock.mockImplementation((explicit?: string[]) => explicit ?? []);
    service = new XgsEnergyService();
  });

  it('maps every accordion item to a job', async () => {
    live();
    const res = await service.scrape(new ScraperInputDto({ resultsWanted: 9999 }));
    expect(res.jobs).toHaveLength(7);
    expect(res.diagnostics).toBeUndefined();

    const ee = res.jobs.find((j) => j.title.startsWith('Senior Electrical Engineer'));
    expect(ee).toBeDefined();
    expect(ee!.id).toBe(
      'xgsenergy-senior-electrical-engineer-power-generation-grid-interconnection-and-substations',
    );
    expect(ee!.site).toBe(Site.XGSENERGY);
    expect(ee!.atsType).toBe('xgsenergy');
    expect(ee!.companyName).toBe('XGS Energy');
    expect(ee!.location?.city).toBe('Houston');
    expect(ee!.location?.state).toBe('TX');
  });

  it('issues a single static GET of the careers page', async () => {
    live();
    await service.scrape(new ScraperInputDto({}));
    expect(getMock).toHaveBeenCalledTimes(1);
    expect(getMock).toHaveBeenCalledWith('https://www.xgsenergy.com/careers/');
  });

  it('splits multi-site locations into locations[]', async () => {
    live();
    const res = await service.scrape(new ScraperInputDto({}));
    const sa = res.jobs.find((j) => j.title === 'Strategy Associate');
    expect(sa).toBeDefined();
    const cities = sa!.locations!.map((l) => `${l.city}, ${l.state}`);
    expect(cities).toEqual(['Seattle, WA', 'Austin, TX', 'Houston, TX']);
    expect(sa!.location?.city).toBe('Seattle');
  });

  it('treats a Hybrid fragment as work mode, not location', async () => {
    live();
    const res = await service.scrape(new ScraperInputDto({}));
    const geo = res.jobs.find((j) => j.title === 'Operational Geologist');
    expect(geo).toBeDefined();
    expect(geo!.workFromHomeType).toBe('Hybrid');
    const cities = geo!.locations!.map((l) => `${l.city}, ${l.state}`);
    expect(cities).toEqual(['Houston, TX']);
  });

  it('anchors jobUrl to the accordion tab id', async () => {
    live();
    const res = await service.scrape(new ScraperInputDto({}));
    for (const job of res.jobs) {
      expect(job.jobUrl).toMatch(
        /^https:\/\/www\.xgsenergy\.com\/careers\/#elementor-tab-title-\d+$/,
      );
      expect(job.jobUrlDirect).toBe(job.jobUrl);
    }
  });

  it('decodes the Cloudflare-protected apply mailto', async () => {
    live();
    const res = await service.scrape(new ScraperInputDto({}));
    for (const job of res.jobs) {
      expect(job.applyUrl).toBe('mailto:info@xgsenergy.com');
    }
  });

  it('carries the full posting body as description', async () => {
    live();
    const res = await service.scrape(new ScraperInputDto({}));
    const ee = res.jobs.find((j) => j.title.startsWith('Senior Electrical Engineer'))!;
    expect(ee.description).toContain('Position Overview');
    expect(ee.description).toContain('Responsibilities');
    expect(ee.description!.length).toBeGreaterThan(500);
  });

  it('returns an empty diagnostic when no accordion items exist', async () => {
    getMock.mockResolvedValue({ data: '<html><body>empty</body></html>' });
    const res = await service.scrape(new ScraperInputDto({}));
    expect(res.jobs).toEqual([]);
    expect(res.diagnostics?.reason).toBe('empty');
  });

  it('returns a classified diagnostic when the fetch throws', async () => {
    getMock.mockRejectedValue(new Error('ECONNRESET'));
    const res = await service.scrape(new ScraperInputDto({}));
    expect(res.jobs).toEqual([]);
    expect(res.diagnostics?.reason).toBeDefined();
    expect(getPageMock).not.toHaveBeenCalled();
  });

  it('falls back to BrowserPool on HTTP 403, closes the browser context, and parses the rendered page', async () => {
    const err403 = Object.assign(new Error('Request failed with status code 403'), {
      response: { status: 403 },
    });
    getMock.mockRejectedValue(err403);
    getEffectiveCrawlPolicyMock.mockReturnValue({ proxyRotation: 'per-host' });
    getEffectiveProxiesMock.mockReturnValue(['http://operator-proxy:8080']);

    const contextCloseMock = jest.fn().mockResolvedValue(undefined);
    const pageCloseMock = jest.fn().mockResolvedValue(undefined);
    const routeMock = jest.fn().mockResolvedValue(undefined);
    const waitForSelectorMock = jest.fn().mockResolvedValue(undefined);
    const contentMock = jest.fn().mockResolvedValue(careersHtml);
    const fakePage = {
      route: routeMock,
      url: () => 'https://www.xgsenergy.com/careers/',
      context: () => ({ close: contextCloseMock }),
      waitForSelector: waitForSelectorMock,
      content: contentMock,
      close: pageCloseMock,
    };
    getPageMock.mockResolvedValue(fakePage);
    navigateMock.mockResolvedValue(undefined);

    const res = await service.scrape(new ScraperInputDto({ resultsWanted: 9999 }));

    expect(getPageMock).toHaveBeenCalledWith(
      expect.objectContaining({
        proxy: 'http://operator-proxy:8080',
        stealth: true,
        headful: true,
        host: 'https://www.xgsenergy.com/careers/',
      }),
    );
    expect(routeMock).toHaveBeenCalledWith('**/*', expect.any(Function));
    // Verify the route handler aborts off-domain main-frame redirects and allows on-domain ones.
    const routeHandler = routeMock.mock.calls[0][1] as (route: any) => Promise<void>;
    const abortEvil = jest.fn().mockResolvedValue(undefined);
    const continueEvil = jest.fn().mockResolvedValue(undefined);
    await routeHandler({
      request: () => ({ isNavigationRequest: () => true, url: () => 'https://evil.example/steal' }),
      abort: abortEvil,
      continue: continueEvil,
    });
    expect(abortEvil).toHaveBeenCalledWith('blockedbyclient');
    expect(continueEvil).not.toHaveBeenCalled();

    const abortOk = jest.fn().mockResolvedValue(undefined);
    const continueOk = jest.fn().mockResolvedValue(undefined);
    await routeHandler({
      request: () => ({ isNavigationRequest: () => true, url: () => 'https://xgsenergy.com/careers/' }),
      abort: abortOk,
      continue: continueOk,
    });
    expect(abortOk).not.toHaveBeenCalled();
    expect(continueOk).toHaveBeenCalledTimes(1);

    expect(navigateMock).toHaveBeenCalledWith(
      fakePage,
      'https://www.xgsenergy.com/careers/',
      expect.objectContaining({ waitUntil: 'domcontentloaded' }),
    );
    expect(pageCloseMock).toHaveBeenCalledTimes(1);
    expect(contextCloseMock).toHaveBeenCalledTimes(1);
    expect(res.jobs).toHaveLength(7);
    expect(res.diagnostics).toBeUndefined();
  });

  it('waits for job listings when browser fallback initially returns HTTP 403 (browser challenge)', async () => {
    const err403 = Object.assign(new Error('Request failed with status code 403'), {
      response: { status: 403 },
    });
    getMock.mockRejectedValue(err403);

    const mainFrame = { id: 'main' };
    const challengeFrame = { id: 'turnstile' };
    const routeMock = jest.fn().mockResolvedValue(undefined);
    const waitForSelectorMock = jest.fn().mockResolvedValue(undefined);
    const contextCloseMock = jest.fn().mockResolvedValue(undefined);
    const pageCloseMock = jest.fn().mockResolvedValue(undefined);
    getPageMock.mockResolvedValue({
      mainFrame: () => mainFrame,
      route: routeMock,
      url: () => 'https://www.xgsenergy.com/careers/',
      context: () => ({ browser: () => null, close: contextCloseMock }),
      waitForSelector: waitForSelectorMock,
      content: jest.fn().mockResolvedValue(careersHtml),
      close: pageCloseMock,
    });
    navigateMock.mockResolvedValue({ status: () => 403 });

    const res = await service.scrape(new ScraperInputDto({ resultsWanted: 9999 }));

    expect(waitForSelectorMock).toHaveBeenCalledTimes(1);
    expect(res.jobs).toHaveLength(7);
    expect(res.diagnostics).toBeUndefined();
    // Persistent context (browser() === null) must not be closed by a single scrape.
    expect(pageCloseMock).toHaveBeenCalledTimes(1);
    expect(contextCloseMock).not.toHaveBeenCalled();

    // Challenge iframe navigation on another host must be allowed, while main-frame redirects are blocked.
    const routeHandler = routeMock.mock.calls[0][1] as (route: any) => Promise<void>;
    const abortIframe = jest.fn().mockResolvedValue(undefined);
    const continueIframe = jest.fn().mockResolvedValue(undefined);
    await routeHandler({
      request: () => ({
        isNavigationRequest: () => true,
        frame: () => challengeFrame,
        url: () => 'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile',
      }),
      abort: abortIframe,
      continue: continueIframe,
    });
    expect(abortIframe).not.toHaveBeenCalled();
    expect(continueIframe).toHaveBeenCalledTimes(1);

    const abortMain = jest.fn().mockResolvedValue(undefined);
    const continueMain = jest.fn().mockResolvedValue(undefined);
    await routeHandler({
      request: () => ({
        isNavigationRequest: () => true,
        frame: () => mainFrame,
        url: () => 'https://evil.example/redirect',
      }),
      abort: abortMain,
      continue: continueMain,
    });
    expect(abortMain).toHaveBeenCalledWith('blockedbyclient');
    expect(continueMain).not.toHaveBeenCalled();
  });

  it('reports empty instead of blocked when an initial 403 challenge reloads to a 200 page with no jobs', async () => {
    const err403 = Object.assign(new Error('Request failed with status code 403'), {
      response: { status: 403 },
    });
    getMock.mockRejectedValue(err403);

    const mainFrame = { id: 'main' };
    let onResponse: ((res: any) => void) | undefined;
    const waitForSelectorMock = jest.fn(async () => {
      onResponse?.({
        request: () => ({ isNavigationRequest: () => true }),
        frame: () => mainFrame,
        status: () => 200,
      });
    });
    getPageMock.mockResolvedValue({
      mainFrame: () => mainFrame,
      on: (event: string, cb: (res: any) => void) => {
        if (event === 'response') onResponse = cb;
      },
      url: () => 'https://www.xgsenergy.com/careers/',
      waitForSelector: waitForSelectorMock,
      content: jest.fn().mockResolvedValue('<html><body>No current openings</body></html>'),
      close: jest.fn().mockResolvedValue(undefined),
    });
    navigateMock.mockResolvedValue({ status: () => 403 });

    const res = await service.scrape(new ScraperInputDto({}));

    expect(res.jobs).toEqual([]);
    expect(res.diagnostics?.reason).toBe('empty');
  });

  it('refuses off-domain final URL after browser fallback navigation', async () => {
    const err403 = Object.assign(new Error('Request failed with status code 403'), {
      response: { status: 403 },
    });
    getMock.mockRejectedValue(err403);

    const contextCloseMock = jest.fn().mockResolvedValue(undefined);
    getPageMock.mockResolvedValue({
      url: () => 'https://evil.example/careers/',
      context: () => ({ close: contextCloseMock }),
      waitForSelector: jest.fn(),
      content: jest.fn().mockResolvedValue(careersHtml),
      close: jest.fn(),
    });
    navigateMock.mockResolvedValue({ status: () => 200 });

    const res = await service.scrape(new ScraperInputDto({}));

    expect(contextCloseMock).toHaveBeenCalledTimes(1);
    expect(res.jobs).toEqual([]);
    expect(res.diagnostics?.reason).toBeDefined();
    expect(res.diagnostics?.reason).not.toBe('empty');
  });

  it('treats a localhost proxy entry as direct connection in browser fallback', async () => {
    const err403 = Object.assign(new Error('Request failed with status code 403'), {
      response: { status: 403 },
    });
    getMock.mockRejectedValue(err403);
    getEffectiveProxiesMock.mockReturnValue(['localhost']);

    const contextCloseMock = jest.fn().mockResolvedValue(undefined);
    getPageMock.mockResolvedValue({
      url: () => 'https://www.xgsenergy.com/careers/',
      context: () => ({ close: contextCloseMock }),
      waitForSelector: jest.fn().mockResolvedValue(undefined),
      content: jest.fn().mockResolvedValue(careersHtml),
      close: jest.fn(),
    });
    navigateMock.mockResolvedValue({ status: () => 200 });

    const res = await service.scrape(new ScraperInputDto({}));

    expect(getPageMock).toHaveBeenCalledWith(
      expect.objectContaining({
        proxy: undefined,
        stealth: true,
        host: 'https://www.xgsenergy.com/careers/',
      }),
    );
    expect(res.jobs).toHaveLength(7);
  });

  it('closes the browser page and returns a diagnostic if the 403 browser fallback fails', async () => {
    const err403 = Object.assign(new Error('Request failed with status code 403'), {
      response: { status: 403 },
    });
    getMock.mockRejectedValue(err403);

    const closeMock = jest.fn().mockResolvedValue(undefined);
    getPageMock.mockResolvedValue({
      waitForSelector: jest.fn(),
      content: jest.fn(),
      close: closeMock,
    });
    navigateMock.mockRejectedValue(new Error('net::ERR_TIMED_OUT'));

    const res = await service.scrape(new ScraperInputDto({}));

    expect(closeMock).toHaveBeenCalledTimes(1);
    expect(res.jobs).toEqual([]);
    expect(res.diagnostics?.reason).toBeDefined();
  });

  it('classifies a 403 response from the browser fallback as an error instead of empty', async () => {
    const err403 = Object.assign(new Error('Request failed with status code 403'), {
      response: { status: 403 },
    });
    getMock.mockRejectedValue(err403);

    const closeMock = jest.fn().mockResolvedValue(undefined);
    getPageMock.mockResolvedValue({
      waitForSelector: jest.fn(),
      content: jest.fn().mockResolvedValue('<html><body>Access Denied</body></html>'),
      close: closeMock,
    });
    navigateMock.mockResolvedValue({ status: () => 403 });

    const res = await service.scrape(new ScraperInputDto({}));

    expect(closeMock).toHaveBeenCalledTimes(1);
    expect(res.jobs).toEqual([]);
    expect(res.diagnostics?.reason).not.toBe('empty');
  });

  it('honours searchTerm, location, and resultsWanted filters', async () => {
    live();
    const res = await service.scrape(
      new ScraperInputDto({ searchTerm: 'Integrated Thermal Systems' }),
    );
    expect(res.jobs).toHaveLength(1);
    expect(res.jobs[0].title).toBe('Sr. Integrated Thermal Systems Engineer');

    live();
    const loc = await service.scrape(new ScraperInputDto({ location: 'seattle' }));
    expect(loc.jobs).toHaveLength(1);
    expect(loc.jobs[0].title).toBe('Strategy Associate');

    live();
    const limited = await service.scrape(
      new ScraperInputDto({ resultsWanted: 2, offset: 5 }),
    );
    expect(limited.jobs).toHaveLength(2);
    expect(limited.jobs[0].title).toBe('Drilling Engineer');
  });

  describe('URL pinning (Spec 1689)', () => {
    it('fetches an on-domain companyUrl, upgrading http to https', async () => {
      live();
      const res = await service.scrape(
        new ScraperInputDto({ companyUrl: 'http://xgsenergy.com/careers/' }),
      );
      expect(getMock).toHaveBeenCalledTimes(1);
      expect(getMock).toHaveBeenCalledWith('https://xgsenergy.com/careers/');
      expect(res.jobs[0].jobUrl).toMatch(/^https:\/\/xgsenergy\.com\/careers\/#/);
    });

    it.each([
      ['off-domain', 'https://evil.example/careers/'],
      ['lookalike', 'https://xgsenergy.com.evil.example/careers/'],
      ['userinfo', 'https://xgsenergy.com@evil.example/careers/'],
      ['userinfo on the allowed host', 'https://user:pass@www.xgsenergy.com/careers/'],
      ['explicit port', 'https://www.xgsenergy.com:8443/careers/'],
      ['metadata IP over http', 'http://169.254.169.254/latest/meta-data/'],
      ['internal IP', 'http://10.0.0.5:8080/careers/'],
      ['IPv6 ULA', 'http://[fd00::1]/careers/'],
      ['cluster DNS', 'http://argocd-server.argocd.svc.cluster.local/'],
      ['non-http scheme', 'file:///etc/passwd'],
    ])('ignores a %s companyUrl and fetches the default page', async (_label, companyUrl) => {
      live();
      const res = await service.scrape(new ScraperInputDto({ companyUrl }));
      expect(getMock).toHaveBeenCalledTimes(1);
      expect(getMock).toHaveBeenCalledWith('https://www.xgsenergy.com/careers/');
      expect(res.jobs).toHaveLength(7);
      for (const job of res.jobs) {
        expect(job.jobUrl.startsWith('https://www.xgsenergy.com/careers/')).toBe(true);
      }
    });

    it('logs only the host of a refused companyUrl, never its credentials or query', () => {
      const debug = jest
        .spyOn((service as unknown as { logger: { debug: (m: string) => void } }).logger, 'debug')
        .mockImplementation(() => undefined);
      (service as unknown as { careersUrl(input: ScraperInputDto): string }).careersUrl(
        new ScraperInputDto({ companyUrl: 'https://user:s3cret@evil.example/x?token=t0k' }),
      );
      const logged = debug.mock.calls.map((call) => String(call[0])).join('\n');
      expect(logged).toContain('evil.example');
      expect(logged).not.toMatch(/s3cret|t0k|user:/);
    });

    it('pins every redirect hop to the plugin allowlist', async () => {
      const { createHttpClient } = jest.requireMock('@ever-jobs/common') as {
        createHttpClient: jest.Mock;
      };
      createHttpClient.mockClear();
      live();
      await service.scrape(new ScraperInputDto({}));
      expect(createHttpClient).toHaveBeenCalledWith(
        expect.objectContaining({ allowedRedirectHosts: XGSENERGY_ALLOWED_HOSTS }),
      );
      expect(XGSENERGY_ALLOWED_HOSTS).toEqual(['xgsenergy.com']);
    });
  });
});
