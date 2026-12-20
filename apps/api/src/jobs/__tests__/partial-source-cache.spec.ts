import 'reflect-metadata';
import { createCache } from 'cache-manager';
import Keyv from 'keyv';
import { CacheableMemory } from 'cacheable';
import {
  IScraper,
  JobPostDto,
  JobResponseDto,
  ScrapeDiagnostics,
  ScraperInputDto,
  Site,
} from '@ever-jobs/models';
import { PluginRegistry } from '@ever-jobs/plugin';
import { CacheService } from '../../cache/cache.service';
import { JobsController } from '../jobs.controller';
import { JobsService } from '../jobs.service';

function makeJob(site: Site, slug: string): JobPostDto {
  return new JobPostDto({
    id: `${site}-${slug}`,
    atsId: slug,
    site,
    title: `Role ${slug}`,
    companyName: 'Test Co',
    jobUrl: `https://example.test/careers/${slug}`,
  });
}

function createApiHarness(scrapers: Array<{ site: Site; scraper: IScraper }>) {
  const registry = new PluginRegistry();
  for (const { site, scraper } of scrapers) {
    registry.register(
      { site, name: `Plugin ${site}`, category: 'company' },
      scraper,
    );
  }

  const config = {
    get: (key: string, fallback?: unknown) => {
      if (key === 'cache.enabled') return true;
      if (key === 'cache.expirySec') return 3600;
      if (key === 'cache.redisUrl') return undefined;
      if (key === 'cache.maxJobs') return 5000;
      if (key === 'store.persistSearch') return false;
      if (key === 'retry') {
        return { defaultRetries: 0, defaultDelayMs: 0, defaultBackoff: 'linear', perSource: {} };
      }
      if (key === 'search.concurrency') return 4;
      if (key === 'search.deadlineMs') return 0;
      return fallback;
    },
  };

  const metrics = {
    cacheHitsTotal: { inc: jest.fn() },
    cacheMissesTotal: { inc: jest.fn() },
    scraperDuration: { startTimer: () => () => undefined },
    scraperRequestsTotal: { inc: jest.fn() },
  };

  const ttl = 3_600_000;
  const cacheManager = createCache({
    stores: [new Keyv({ store: new CacheableMemory({ ttl, lruSize: 64 }) })] as any,
    ttl,
  });
  const cacheService = new CacheService(config as any, metrics as any, cacheManager as any);
  const jobsService = new JobsService(registry, config as any, metrics as any);
  const aggregator = {
    aggregateRaw: jest.fn(async (raw: JobPostDto[]) => ({
      jobs: raw,
      rawCount: raw.length,
      outputCount: raw.length,
      deduped: false,
    })),
  };
  const controller = new JobsController(
    jobsService,
    aggregator as any,
    {} as any,
    cacheService,
    config as any,
  );
  jest.spyOn((controller as any).logger, 'log').mockImplementation(() => undefined);
  jest.spyOn((jobsService as any).logger, 'log').mockImplementation(() => undefined);

  return { controller, jobsService, cacheService };
}

describe('API diagnostics and cache — partial source retry & API-only source', () => {
  it('surfaces partial diagnostics without caching, then caches a successful retry', async () => {
    const scrape = jest
      .fn<Promise<JobResponseDto>, [ScraperInputDto]>()
      .mockResolvedValueOnce(
        new JobResponseDto(
          [makeJob(Site.FOUR_EARTH_TECH, 'role-1'), makeJob(Site.FOUR_EARTH_TECH, 'role-2')],
          new ScrapeDiagnostics('fetch_error', 'received 2 of 4 expected job(s): missing role-3, role-4'),
        ),
      )
      .mockResolvedValueOnce(
        new JobResponseDto([
          makeJob(Site.FOUR_EARTH_TECH, 'role-1'),
          makeJob(Site.FOUR_EARTH_TECH, 'role-2'),
          makeJob(Site.FOUR_EARTH_TECH, 'role-3'),
          makeJob(Site.FOUR_EARTH_TECH, 'role-4'),
        ]),
      );

    const { controller, jobsService } = createApiHarness([
      { site: Site.FOUR_EARTH_TECH, scraper: { scrape } },
    ]);

    const first = (await controller.searchJobs(
      new ScraperInputDto({ siteType: [Site.FOUR_EARTH_TECH], resultsWanted: 50 }),
      'json',
      undefined,
      undefined,
      undefined,
      'false',
      undefined,
      undefined,
      undefined,
      'true',
    )) as Record<string, any>;

    expect(scrape).toHaveBeenCalledTimes(1);
    expect(first.count).toBe(2);
    expect(first.cached).toBe(false);
    expect(first.per_source).toEqual([
      expect.objectContaining({
        site: Site.FOUR_EARTH_TECH,
        count: 2,
        reason: 'partial',
        detail: expect.stringContaining('received 2 of 4 expected'),
      }),
    ]);
    expect(first.per_source_summary).toEqual(
      expect.objectContaining({
        total: 1,
        actionable: 1,
        by_reason: { partial: 1 },
      }),
    );

    // Retry must not receive the partial result from cache.
    const retry = (await controller.searchJobs(
      new ScraperInputDto({ siteType: [Site.FOUR_EARTH_TECH], resultsWanted: 50 }),
      'json',
      undefined,
      undefined,
      undefined,
      'false',
      undefined,
      undefined,
      undefined,
      'all',
    )) as Record<string, any>;

    expect(scrape).toHaveBeenCalledTimes(2);
    expect(retry.count).toBe(4);
    expect(retry.cached).toBe(false);
    expect(retry.per_source).toEqual([
      expect.objectContaining({
        site: Site.FOUR_EARTH_TECH,
        count: 4,
        reason: 'ok',
      }),
    ]);
    expect(retry.per_source_summary).toEqual(
      expect.objectContaining({
        total: 1,
        actionable: 0,
        by_reason: { ok: 1 },
      }),
    );

    // Subsequent identical request hits the cache from the successful retry.
    const cachedHit = (await controller.searchJobs(
      new ScraperInputDto({ siteType: [Site.FOUR_EARTH_TECH], resultsWanted: 50 }),
      'json',
      undefined,
      undefined,
      undefined,
      'false',
    )) as Record<string, any>;

    expect(scrape).toHaveBeenCalledTimes(2);
    expect(cachedHit.count).toBe(4);
    expect(cachedHit.cached).toBe(true);

    // Verify SearchCompleteness directly from JobsService for a partial source.
    scrape.mockResolvedValueOnce(
      new JobResponseDto(
        [makeJob(Site.FOUR_EARTH_TECH, 'role-1')],
        new ScrapeDiagnostics('fetch_error', 'received 1 of 4 expected job(s)'),
      ),
    );
    const directPartial = await jobsService.searchJobsWithDiagnostics(
      new ScraperInputDto({ siteType: [Site.FOUR_EARTH_TECH], resultsWanted: 50 }),
    );
    expect(directPartial.completeness).toEqual(
      expect.objectContaining({
        complete: true,
        sourcesPartial: 1,
        sourcesFailed: 0,
        problemSources: [{ site: Site.FOUR_EARTH_TECH, reason: 'partial' }],
      }),
    );
  });

  it('accepts an API-only company source without any extra HTML verification request', async () => {
    const apiFetch = jest.fn(async () => [
      makeJob(Site.AMPFLAME, 'api-role-1'),
      makeJob(Site.AMPFLAME, 'api-role-2'),
    ]);
    const scraper: IScraper = {
      scrape: async () => new JobResponseDto(await apiFetch()),
    };

    const { jobsService } = createApiHarness([
      { site: Site.AMPFLAME, scraper },
    ]);

    const res = await jobsService.searchJobsWithDiagnostics(
      new ScraperInputDto({ siteType: [Site.AMPFLAME], resultsWanted: 50 }),
    );

    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(res.jobs).toHaveLength(2);
    expect(res.perSource).toEqual([
      expect.objectContaining({ site: Site.AMPFLAME, count: 2, reason: 'ok' }),
    ]);
    expect(res.completeness).toEqual(
      expect.objectContaining({
        complete: true,
        sourcesPartial: 0,
        problemSources: [],
      }),
    );
  });
});
