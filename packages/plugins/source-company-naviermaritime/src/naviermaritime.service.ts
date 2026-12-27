import { Injectable, Logger } from '@nestjs/common';
import { SourcePlugin } from '@ever-jobs/plugin';
import {
  classifyScrapeError,
  IScraper,
  JobPostDto,
  JobResponseDto,
  LocationDto,
  ScraperInputDto,
  ScrapeDiagnostics,
  Site,
} from '@ever-jobs/models';
import {
  applyCareersUrlWarning,
  createHttpClient,
  parseLocationText,
  pinUrlToHosts,
  resolveCareersUrl,
} from '@ever-jobs/common';
import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';
import {
  NAVIERMARITIME_ALLOWED_HOSTS,
  NAVIERMARITIME_APPLY_BTN_SELECTOR,
  NAVIERMARITIME_CAREERS_URL,
  NAVIERMARITIME_COMPANY_NAME,
  NAVIERMARITIME_DEFAULT_TIMEOUT_SECONDS,
  NAVIERMARITIME_LEDE_SELECTOR,
  NAVIERMARITIME_LOCATION_OR_SPLIT_RE,
  NAVIERMARITIME_ORIGIN,
  NAVIERMARITIME_ROLE_SELECTOR,
  NAVIERMARITIME_SEGMENT_SPLIT_RE,
  NAVIERMARITIME_TITLE_SELECTOR,
  NAVIERMARITIME_TRAVEL_SUFFIX_RE,
} from './naviermaritime.constants';

@SourcePlugin({
  site: Site.NAVIERMARITIME,
  name: NAVIERMARITIME_COMPANY_NAME,
  category: 'company',
  companyDomains: ['naviermaritime.com', 'navierboat.com'],
})
@Injectable()
export class NavierMaritimeService implements IScraper {
  private readonly logger = new Logger(NavierMaritimeService.name);

  async scrape(input: ScraperInputDto): Promise<JobResponseDto> {
    const resolved = resolveCareersUrl(input.companyUrl, NAVIERMARITIME_CAREERS_URL, NAVIERMARITIME_ALLOWED_HOSTS);
    if (!resolved.ok) {
      this.logger.warn(`Navier: ${resolved.diagnostics.detail}`);
      return new JobResponseDto([], resolved.diagnostics);
    }
    if (resolved.warning) {
      this.logger.warn(`Navier: ${resolved.warning}`);
    }
    return applyCareersUrlWarning(
      await this.scrapeResolved(input, resolved.url),
      resolved.warning,
    );
  }

  private async scrapeResolved(
    input: ScraperInputDto,
    careersUrl: string,
  ): Promise<JobResponseDto> {
    try {
      const roles = await this.fetchJobs(input, careersUrl);
      if (roles.length === 0) {
        return new JobResponseDto(
          [],
          new ScrapeDiagnostics('empty', 'no career roles on the Navier careers page'),
        );
      }
      const out = this.applyInput(roles, input);
      this.logger.log(`Navier: scraped ${out.length} jobs`);
      return new JobResponseDto(out);
    } catch (error: unknown) {
      const diagnostics = classifyScrapeError(error);
      this.logger.error(`Navier scrape failed [${diagnostics.reason}]: ${diagnostics.detail}`);
      return new JobResponseDto([], diagnostics);
    }
  }

  private async fetchJobs(
    input: ScraperInputDto, careersUrl: string
  ): Promise<Array<{ job: JobPostDto; rawLocation: string }>> {
    const timeoutSeconds = input.requestTimeout ?? NAVIERMARITIME_DEFAULT_TIMEOUT_SECONDS;
    const client = createHttpClient({
      proxies: input.proxies,
      caCert: input.caCert,
      requestTimeout: timeoutSeconds,
      allowedRedirectHosts: NAVIERMARITIME_ALLOWED_HOSTS,
    });

    const res = await client.get<string>(careersUrl);
    const html = String(res.data ?? '');
    return this.parseRoles(cheerio.load(html), careersUrl);
  }


  private parseRoles(
    $: cheerio.CheerioAPI,
    careersUrl: string,
  ): Array<{ job: JobPostDto; rawLocation: string }> {
    const roles: Array<{ job: JobPostDto; rawLocation: string }> = [];
    const seenSlugs = new Map<string, number>();

    $(NAVIERMARITIME_ROLE_SELECTOR).each((_, el) => {
      const role = this.parseRole($, $(el), careersUrl, seenSlugs);
      if (role) roles.push(role);
    });

    return roles;
  }

  private parseRole(
    $: cheerio.CheerioAPI,
    item: cheerio.Cheerio<AnyNode>,
    careersUrl: string,
    seenSlugs: Map<string, number>,
  ): { job: JobPostDto; rawLocation: string } | null {
    const headerText = this.normalize(item.find(NAVIERMARITIME_TITLE_SELECTOR).first().text());
    const segments = headerText
      .split(NAVIERMARITIME_SEGMENT_SPLIT_RE)
      .map((s) => this.normalize(s))
      .filter(Boolean);

    const rawHref = this.normalize(item.find(NAVIERMARITIME_APPLY_BTN_SELECTOR).first().attr('href'));
    const jobUrl = this.resolveApplyUrl(rawHref, careersUrl);

    const title = segments[0] || this.roleParamFromUrl(jobUrl);
    if (!title) return null;

    const department = segments.length >= 3 ? segments[1] : undefined;
    const rawLocation = segments.length >= 2 ? segments[segments.length - 1] : '';
    const locations = this.parseLocations(rawLocation);
    const location = locations[0] ?? null;

    const description = this.normalize(item.find(NAVIERMARITIME_LEDE_SELECTOR).first().text());

    const baseSlug = this.slug(title);
    const count = (seenSlugs.get(baseSlug) ?? 0) + 1;
    seenSlugs.set(baseSlug, count);
    const uniqueSlug = count === 1 ? baseSlug : `${baseSlug}-${count}`;

    const job = new JobPostDto({
      id: `naviermaritime-${uniqueSlug}`,
      atsId: uniqueSlug,
      site: Site.NAVIERMARITIME,
      atsType: 'naviermaritime',
      title,
      companyName: NAVIERMARITIME_COMPANY_NAME,
      companyUrl: NAVIERMARITIME_ORIGIN,
      jobUrl,
      jobUrlDirect: jobUrl,
      applyUrl: jobUrl,
      location,
      ...(locations.length ? { locations } : {}),
      ...(department ? { department } : {}),
      ...(description ? { description } : {}),
    });

    return { job, rawLocation };
  }

  private resolveApplyUrl(rawHref: string, careersUrl: string): string {
    if (!rawHref) return careersUrl;
    try {
      const resolved = new URL(rawHref, NAVIERMARITIME_ORIGIN).toString();
      return (
        pinUrlToHosts(resolved, NAVIERMARITIME_ALLOWED_HOSTS, { upgradeHttp: true }) ??
        careersUrl
      );
    } catch {
      return careersUrl;
    }
  }

  private roleParamFromUrl(url: string): string {
    try {
      return this.normalize(new URL(url).searchParams.get('role'));
    } catch {
      return '';
    }
  }

  private parseLocations(raw: string): LocationDto[] {
    if (!raw) return [];
    const locations: LocationDto[] = [];
    const seen = new Set<string>();

    for (const part of raw.split(NAVIERMARITIME_LOCATION_OR_SPLIT_RE)) {
      const cleaned = this.normalize(part.replace(NAVIERMARITIME_TRAVEL_SUFFIX_RE, ''));
      if (!cleaned) continue;
      const parsed = parseLocationText(cleaned);
      const loc = parsed?.location;
      if (!loc) continue;
      const key = loc.displayLocation() || cleaned;
      if (seen.has(key)) continue;
      seen.add(key);
      locations.push(loc);
    }

    return locations;
  }

  private slug(title: string): string {
    return (
      this.normalize(title)
        .toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'role'
    );
  }

  private applyInput(
    roles: Array<{ job: JobPostDto; rawLocation: string }>,
    input: ScraperInputDto,
  ): JobPostDto[] {
    let filtered = roles;

    const searchTerm = this.normalize(input.searchTerm).toLowerCase();
    if (searchTerm) {
      filtered = filtered.filter(({ job }) =>
        [job.title, job.department, job.description].some((value) =>
          this.normalize(value).toLowerCase().includes(searchTerm),
        ),
      );
    }

    const locationTerm = this.normalize(input.location).toLowerCase();
    if (locationTerm) {
      const shortTokenRe =
        locationTerm.length <= 3
          ? new RegExp(
              `(?:^|[^a-z0-9])${locationTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z0-9])`,
            )
          : null;
      filtered = filtered.filter(({ job, rawLocation }) => {
        const rawParts = rawLocation
          .split(NAVIERMARITIME_LOCATION_OR_SPLIT_RE)
          .map((part) => this.normalize(part.replace(NAVIERMARITIME_TRAVEL_SUFFIX_RE, '')))
          .filter(Boolean);
        const candidates = [
          ...rawParts,
          ...(job.locations?.length ? job.locations : job.location ? [job.location] : []).map(
            (loc) => loc.displayLocation(),
          ),
        ].map((v) => this.normalize(v).toLowerCase());
        return candidates.some((candidate) =>
          shortTokenRe ? shortTokenRe.test(candidate) : candidate.includes(locationTerm),
        );
      });
    }

    const offset = this.nonNegativeInt(input.offset, 0);
    const requested = this.nonNegativeInt(input.resultsWanted, 100);
    return filtered.slice(offset, offset + requested).map(({ job }) => job);
  }

  private nonNegativeInt(value: unknown, fallback: number): number {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
  }

  private normalize(value: unknown): string {
    if (typeof value !== 'string') return '';
    return value.split(String.fromCharCode(160)).join(' ').replace(/\s+/g, ' ').trim();
  }
}
