import { Injectable, Logger } from '@nestjs/common';
import { SourcePlugin } from '@ever-jobs/plugin';
import {
  classifyScrapeError,
  IScraper,
  JobPostDto,
  JobResponseDto,
  ScraperInputDto,
  ScrapeDiagnostics,
  ScrapeReason,
  Site,
} from '@ever-jobs/models';
import {
  createHttpClient,
  describeUrlForLog,
  extractJobType,
  parseLocationText,
  pinUrlToHosts,
} from '@ever-jobs/common';
import {
  FOUR_EARTH_TECH_ALLOWED_HOSTS,
  FOUR_EARTH_TECH_ANCHOR_HREF_RE,
  FOUR_EARTH_TECH_CAREERS_URL,
  FOUR_EARTH_TECH_COMPANY_NAME,
  FOUR_EARTH_TECH_DEFAULT_TIMEOUT_SECONDS,
  FOUR_EARTH_TECH_DETAIL_PATH_RE,
  FOUR_EARTH_TECH_EMPTY_DATA_MODULE_RE,
  FOUR_EARTH_TECH_EMPTY_JOBS_ARRAY_RE,
  FOUR_EARTH_TECH_JOBS_ARRAY_RE,
  FOUR_EARTH_TECH_LINK_TAG_RE,
  FOUR_EARTH_TECH_MAX_LITERAL_CHARS,
  FOUR_EARTH_TECH_MODULE_FILENAME_RE,
  FOUR_EARTH_TECH_ORIGIN,
  FOUR_EARTH_TECH_SCRIPT_SRC_RE,
  FOUR_EARTH_TECH_SIDE_EFFECT_IMPORT_RE,
  FOUR_EARTH_TECH_STATIC_FROM_RE,
} from './four-earth-tech.constants';
import { FourEarthJobEntry, FourEarthJobSection } from './four-earth-tech.types';

type ParsedJobsArray =
  | { kind: 'found'; entries: FourEarthJobEntry[]; invalidCount: number }
  | { kind: 'empty_array' }
  | { kind: 'malformed'; detail: string }
  | { kind: 'absent' };

interface FourEarthCrawlResult {
  jobs: JobPostDto[];
  issues: string[];
  failureReason?: ScrapeReason;
  expectedCount?: number;
}

@SourcePlugin({
  site: Site.FOUR_EARTH_TECH,
  name: FOUR_EARTH_TECH_COMPANY_NAME,
  category: 'company',
  companyDomains: ['4earth.tech'],
})
@Injectable()
export class FourEarthTechService implements IScraper {
  private readonly logger = new Logger(FourEarthTechService.name);

  async scrape(input: ScraperInputDto): Promise<JobResponseDto> {
    try {
      const crawl = await this.fetchJobs(input);
      const out = this.applyInput(crawl.jobs, input);
      const diagnostics = this.crawlDiagnostics(crawl, out);
      this.logger.log(`4Earth: scraped ${out.length} jobs`);
      return new JobResponseDto(out, diagnostics);
    } catch (error: unknown) {
      const diagnostics = classifyScrapeError(error);
      this.logger.error(`4Earth scrape failed [${diagnostics.reason}]: ${diagnostics.detail}`);
      return new JobResponseDto([], diagnostics);
    }
  }

  private crawlDiagnostics(
    crawl: FourEarthCrawlResult,
    out: JobPostDto[],
  ): ScrapeDiagnostics | undefined {
    if (crawl.issues.length > 0) {
      const expected =
        crawl.expectedCount !== undefined ? ` of ${crawl.expectedCount} expected` : '';
      const detail = `received ${crawl.jobs.length}${expected} job(s): ${crawl.issues.join('; ')}`;
      return new ScrapeDiagnostics(crawl.failureReason ?? 'fetch_error', detail);
    }

    if (crawl.jobs.length === 0) {
      return new ScrapeDiagnostics('empty', 'no open roles listed in 4Earth careers module');
    }

    if (out.length === 0) {
      return new ScrapeDiagnostics('empty', 'no postings matched filters');
    }

    return undefined;
  }

  private async fetchJobs(input: ScraperInputDto): Promise<FourEarthCrawlResult> {
    const client = createHttpClient({
      proxies: input.proxies,
      caCert: input.caCert,
      requestTimeout: input.requestTimeout ?? FOUR_EARTH_TECH_DEFAULT_TIMEOUT_SECONDS,
      // Spec 1689 — re-pin every redirect hop, not just the first URL
      allowedRedirectHosts: FOUR_EARTH_TECH_ALLOWED_HOSTS,
    });

    const careersUrl = this.careersUrl(input);
    const shellRes = await client.get<string>(careersUrl);
    const shellHtml = String(shellRes.data ?? '');

    const detailLinks = this.extractDetailLinks(shellHtml, careersUrl);
    const { urls: initialModules, refused: initialRefused } = this.extractCareersModuleUrls(
      shellHtml,
      careersUrl,
    );

    const issues: string[] = [];
    for (const refused of initialRefused) {
      issues.push(`refused external careers module (${refused})`);
    }

    const expectedCount = detailLinks.size > 0 ? detailLinks.size : undefined;

    if (initialModules.length === 0) {
      issues.push(`no Careers-*.js module referenced on ${describeUrlForLog(careersUrl)}`);
      return { jobs: [], issues, failureReason: 'fetch_error', expectedCount };
    }

    const queue: string[] = [...initialModules];
    const queued = new Set<string>(initialModules);
    const visited = new Set<string>();
    const entriesById = new Map<string, { entry: FourEarthJobEntry; job: JobPostDto; sig: string }>();

    let foundJobsArray = false;
    let sawEmptyArray = false;
    let failureReason: ScrapeReason | undefined;

    const jobsAccountedFor = (): boolean => {
      if (!foundJobsArray) return false;
      if (detailLinks.size > 0) {
        for (const slug of detailLinks.keys()) {
          if (!entriesById.has(slug)) return false;
        }
        return true;
      }
      return entriesById.size > 0;
    };

    while (queue.length > 0) {
      if (jobsAccountedFor()) break;

      const moduleUrl = queue.shift()!;
      if (visited.has(moduleUrl)) continue;
      visited.add(moduleUrl);

      const moduleLabel = this.moduleLabel(moduleUrl);
      let src: string;
      try {
        const moduleRes = await client.get<string>(moduleUrl);
        src = String(moduleRes.data ?? '');
      } catch (error: unknown) {
        const diag = classifyScrapeError(error);
        const moduleReason: ScrapeReason = diag.reason === 'bad_input' ? 'fetch_error' : diag.reason;
        failureReason ??= moduleReason;
        issues.push(`${moduleLabel} fetch failed (${moduleReason})`);
        continue;
      }

      const parsed = this.parseJobsArrayDetailed(src);
      if (parsed.kind === 'found') {
        foundJobsArray = true;
        if (parsed.invalidCount > 0) {
          issues.push(`${moduleLabel} had ${parsed.invalidCount} malformed job record(s)`);
        }
        for (const entry of parsed.entries) {
          const detailUrl = detailLinks.get(entry.id) ?? careersUrl;
          const job = this.toJobPost(entry, detailUrl);
          if (!job) continue;
          const sig = this.entrySignature(entry);
          const existing = entriesById.get(entry.id);
          if (existing) {
            if (existing.sig !== sig) {
              issues.push(`conflicting records for id "${entry.id}"`);
            }
            continue;
          }
          entriesById.set(entry.id, { entry, job, sig });
        }
      } else if (parsed.kind === 'malformed') {
        issues.push(`${moduleLabel}: ${parsed.detail}`);
      } else if (parsed.kind === 'empty_array') {
        sawEmptyArray = true;
      }

      if (jobsAccountedFor()) break;

      const { urls: imported, refused: refusedImports } = this.extractStaticCareersImports(
        src,
        moduleUrl,
      );
      for (const refused of refusedImports) {
        issues.push(`${moduleLabel} refused external import (${refused})`);
      }
      for (const nextUrl of imported) {
        if (!visited.has(nextUrl) && !queued.has(nextUrl)) {
          queued.add(nextUrl);
          queue.push(nextUrl);
        }
      }
    }

    if (detailLinks.size > 0) {
      const missingIds: string[] = [];
      for (const slug of detailLinks.keys()) {
        if (!entriesById.has(slug)) missingIds.push(slug);
      }
      if (missingIds.length > 0) {
        issues.push(
          `missing ${missingIds.length} linked job(s): ${missingIds.join(', ')}`,
        );
      }
    }

    if (!foundJobsArray && !sawEmptyArray && issues.length === 0) {
      issues.push(`no jobs array found in ${visited.size} Careers module(s)`);
    }

    const jobs = Array.from(entriesById.values(), (v) => v.job);
    return { jobs, issues, failureReason, expectedCount };
  }

  /**
   * The careers page to fetch: the caller's `companyUrl` when it is on
   * 4earth.tech (or a subdomain), otherwise this plugin's board.
   *
   * Pin-or-ignore (Spec 1689), as `source-company-rdw` does: a company plugin
   * scrapes one company, so an off-domain, internal or malformed `companyUrl`
   * is a mistake or an attempt to aim our HTTP client elsewhere. Neither
   * deserves a failed scrape — ignore it and say so. `http:` is upgraded.
   */
  private careersUrl(input: ScraperInputDto): string {
    const requested = this.normalize(input.companyUrl);
    if (!requested) return FOUR_EARTH_TECH_CAREERS_URL;
    const pinned = pinUrlToHosts(requested, FOUR_EARTH_TECH_ALLOWED_HOSTS, { upgradeHttp: true });
    if (!pinned) {
      this.logger.debug(
        `4Earth: ignoring companyUrl on host \`${describeUrlForLog(requested)}\` - not an https URL on ${FOUR_EARTH_TECH_ALLOWED_HOSTS.join(', ')}`,
      );
      return FOUR_EARTH_TECH_CAREERS_URL;
    }
    return pinned;
  }

  /** Distinct `/careers/<slug>` public detail links referenced by the careers HTML. */
  private extractDetailLinks(shellHtml: string, baseUrl: string): Map<string, string> {
    const links = new Map<string, string>();
    const re = new RegExp(FOUR_EARTH_TECH_ANCHOR_HREF_RE.source, 'gi');
    let m: RegExpExecArray | null;
    while ((m = re.exec(shellHtml)) !== null) {
      const rawHref = m[1].trim();
      if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('mailto:')) continue;
      let resolved: string;
      try {
        resolved = new URL(rawHref, baseUrl).toString();
      } catch {
        continue;
      }
      const pinned = pinUrlToHosts(resolved, FOUR_EARTH_TECH_ALLOWED_HOSTS, { upgradeHttp: true });
      if (!pinned) continue;
      const parsedUrl = new URL(pinned);
      const pathMatch = FOUR_EARTH_TECH_DETAIL_PATH_RE.exec(parsedUrl.pathname);
      if (!pathMatch) continue;
      const slug = pathMatch[1];
      if (!links.has(slug)) {
        links.set(slug, `${parsedUrl.origin}/careers/${slug}`);
      }
    }
    return links;
  }

  /** All eligible `Careers-*.js` script and modulepreload URLs referenced by the careers shell. */
  private extractCareersModuleUrls(
    shellHtml: string,
    baseUrl: string,
  ): { urls: string[]; refused: string[] } {
    const candidates: string[] = [];

    const scriptRe = new RegExp(FOUR_EARTH_TECH_SCRIPT_SRC_RE.source, 'gi');
    let sm: RegExpExecArray | null;
    while ((sm = scriptRe.exec(shellHtml)) !== null) {
      candidates.push(sm[1].trim());
    }

    const linkRe = new RegExp(FOUR_EARTH_TECH_LINK_TAG_RE.source, 'gi');
    let lm: RegExpExecArray | null;
    while ((lm = linkRe.exec(shellHtml)) !== null) {
      const tag = lm[0];
      const relMatch = /\brel\s*=\s*["']([^"']+)["']/i.exec(tag);
      const rel = relMatch?.[1].toLowerCase() ?? '';
      if (!rel.includes('modulepreload') && !rel.includes('preload')) continue;
      const hrefMatch = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag);
      if (hrefMatch) candidates.push(hrefMatch[1].trim());
    }

    return this.resolveCareersModules(candidates, baseUrl);
  }

  /** Direct static imports of other `Careers-*.js` modules from a fetched JS module. */
  private extractStaticCareersImports(
    src: string,
    importingUrl: string,
  ): { urls: string[]; refused: string[] } {
    const specifiers: string[] = [];

    const fromRe = new RegExp(FOUR_EARTH_TECH_STATIC_FROM_RE.source, 'g');
    let fm: RegExpExecArray | null;
    while ((fm = fromRe.exec(src)) !== null) {
      specifiers.push(fm[1].trim());
    }

    const sideEffectRe = new RegExp(FOUR_EARTH_TECH_SIDE_EFFECT_IMPORT_RE.source, 'g');
    let em: RegExpExecArray | null;
    while ((em = sideEffectRe.exec(src)) !== null) {
      specifiers.push(em[1].trim());
    }

    return this.resolveCareersModules(specifiers, importingUrl);
  }

  /** Resolve candidate URLs/specifiers to pinned `Careers-*.js` URLs; flag refused external ones. */
  private resolveCareersModules(
    rawCandidates: string[],
    baseUrl: string,
  ): { urls: string[]; refused: string[] } {
    const urls: string[] = [];
    const seen = new Set<string>();
    const refused: string[] = [];
    const seenRefused = new Set<string>();

    for (const raw of rawCandidates) {
      if (!raw) continue;
      let resolvedUrl: URL;
      try {
        resolvedUrl = new URL(raw, baseUrl);
      } catch {
        continue;
      }
      const filename = resolvedUrl.pathname.split('/').pop() ?? '';
      if (!FOUR_EARTH_TECH_MODULE_FILENAME_RE.test(filename)) continue;

      const pinned = pinUrlToHosts(resolvedUrl.toString(), FOUR_EARTH_TECH_ALLOWED_HOSTS, {
        upgradeHttp: true,
      });
      if (!pinned) {
        const desc = describeUrlForLog(resolvedUrl.toString());
        this.logger.debug(`4Earth: refusing external careers module on host \`${desc}\``);
        if (!seenRefused.has(desc)) {
          seenRefused.add(desc);
          refused.push(desc);
        }
        continue;
      }
      if (!seen.has(pinned)) {
        seen.add(pinned);
        urls.push(pinned);
      }
    }

    return { urls, refused };
  }

  private moduleLabel(url: string): string {
    try {
      const name = new URL(url).pathname.split('/').pop();
      if (name) return name;
    } catch {
      // fall through
    }
    return describeUrlForLog(url);
  }

  private entrySignature(entry: FourEarthJobEntry): string {
    return JSON.stringify([
      entry.title,
      entry.location,
      entry.type,
      this.composeDescription(entry),
    ]);
  }

  /**
   * The chunk's jobs array is a minified JS literal bound to a name that
   * changes per build — anchored on `=[{id:"` and sliced by balanced
   * brackets, never evaluated.
   */
  private parseJobsArray(src: string): FourEarthJobEntry[] {
    const parsed = this.parseJobsArrayDetailed(src);
    return parsed.kind === 'found' ? parsed.entries : [];
  }

  private parseJobsArrayDetailed(src: string): ParsedJobsArray {
    const m = FOUR_EARTH_TECH_JOBS_ARRAY_RE.exec(src);
    if (!m) {
      return this.isExplicitEmptyJobsArray(src) ? { kind: 'empty_array' } : { kind: 'absent' };
    }
    const openIdx = src.indexOf('[', m.index);
    const arrayText = this.balancedSlice(src, openIdx);
    if (!arrayText) {
      return {
        kind: 'malformed',
        detail: 'jobs array literal is unbalanced or exceeds size limit',
      };
    }
    const segments = this.splitTopLevel(arrayText.slice(1, -1));
    const entries: FourEarthJobEntry[] = [];
    let invalidCount = 0;
    for (const seg of segments) {
      if (!seg.startsWith('{')) {
        invalidCount++;
        continue;
      }
      const entry = this.parseEntry(seg);
      if (entry) {
        entries.push(entry);
      } else {
        invalidCount++;
      }
    }
    if (entries.length === 0 && invalidCount > 0) {
      return {
        kind: 'malformed',
        detail: `jobs array contained ${invalidCount} invalid record(s) and 0 usable entries`,
      };
    }
    return { kind: 'found', entries, invalidCount };
  }

  private isExplicitEmptyJobsArray(src: string): boolean {
    if (FOUR_EARTH_TECH_EMPTY_JOBS_ARRAY_RE.test(src)) return true;
    if (FOUR_EARTH_TECH_EMPTY_DATA_MODULE_RE.test(src)) return true;
    const declRe = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\[\s*\]/g;
    let match: RegExpExecArray | null;
    while ((match = declRe.exec(src)) !== null) {
      const ident = match[1];
      const exportAsJobs = new RegExp(`\\bexport\\s*\\{[^}]*\\b${ident}\\s+as\\s+jobs\\b`);
      if (exportAsJobs.test(src)) return true;
    }
    return false;
  }

  private parseEntry(objText: string): FourEarthJobEntry | null {
    const id = this.scalarField(objText, 'id');
    const title = this.scalarField(objText, 'title');
    if (!id || !title) return null;
    return {
      id,
      title,
      location: this.scalarField(objText, 'location') ?? '',
      type: this.scalarField(objText, 'type') ?? '',
      mission: this.scalarField(objText, 'mission') ?? '',
      roleIntro: this.scalarField(objText, 'roleIntro') ?? '',
      roleSummary: this.scalarField(objText, 'roleSummary') ?? '',
      rolePoints: this.arrayField(objText, 'rolePoints').map((seg) => this.stripQuotes(seg)),
      sections: this.arrayField(objText, 'sections')
        .filter((seg) => seg.startsWith('{'))
        .map((seg) => this.parseSection(seg)),
      whySection: this.scalarField(objText, 'whySection') ?? '',
    };
  }

  private parseSection(objText: string): FourEarthJobSection {
    return {
      heading: this.scalarField(objText, 'heading') ?? '',
      items: this.arrayField(objText, 'items').map((seg) => {
        if (seg.startsWith('{')) {
          return {
            label: this.scalarField(seg, 'label') ?? undefined,
            text: this.scalarField(seg, 'text') ?? '',
          };
        }
        return { text: this.stripQuotes(seg) };
      }),
    };
  }

  /**
   * Slice from the opening bracket at `openIdx` through its match,
   * skipping over string literals (single/double quotes + escapes).
   * Returns the bracket-inclusive text, or null when unbalanced or longer
   * than {@link FOUR_EARTH_TECH_MAX_LITERAL_CHARS} (Spec 1689 size cap).
   */
  private balancedSlice(src: string, openIdx: number): string | null {
    let depth = 0;
    let quote: string | null = null;
    const end = Math.min(src.length, openIdx + FOUR_EARTH_TECH_MAX_LITERAL_CHARS);
    for (let i = openIdx; i < end; i++) {
      const ch = src[i];
      if (quote) {
        if (ch === '\\') i++;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '[' || ch === '{') {
        depth++;
      } else if (ch === ']' || ch === '}') {
        depth--;
        if (depth === 0) return src.slice(openIdx, i + 1);
      }
    }
    return null;
  }

  /** Split `a,b,c` at top-level commas, respecting strings and brackets. */
  private splitTopLevel(text: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let quote: string | null = null;
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quote) {
        if (ch === '\\') i++;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '[' || ch === '{') depth++;
      else if (ch === ']' || ch === '}') depth--;
      else if (ch === ',' && depth === 0) {
        out.push(text.slice(start, i).trim());
        start = i + 1;
      }
    }
    const tail = text.slice(start).trim();
    if (tail) out.push(tail);
    return out;
  }

  /**
   * `key: "…"` or `key: '…'` inside an object literal; unescaped value or null.
   *
   * The two body alternatives are disjoint (Spec 1689): an escape starts with
   * a backslash, a plain character never is one. The fork's
   * `(?:\\.|(?:(?!\1).))*` let a backslash match either branch, so a run of
   * backslashes before a line break backtracked exponentially (64 of them
   * would pin the event loop for hours). A plain character still excludes
   * line terminators, exactly as `.` did.
   */
  private scalarField(objText: string, key: string): string | null {
    const re = new RegExp(
      `\\b${key}\\s*:\\s*(["'])((?:\\\\.|(?!\\1)[^\\\\\\n\\r\\u2028\\u2029])*)\\1`,
    );
    const m = re.exec(objText);
    return m ? this.unescapeJs(m[2]) : null;
  }

  /** `key: […]` inside an object literal; top-level segments of the array. */
  private arrayField(objText: string, key: string): string[] {
    const re = new RegExp(`\\b${key}\\s*:\\s*\\[`);
    const m = re.exec(objText);
    if (!m) return [];
    const openIdx = objText.indexOf('[', m.index);
    const sliced = this.balancedSlice(objText, openIdx);
    if (!sliced) return [];
    return this.splitTopLevel(sliced.slice(1, -1));
  }

  /** Strip a surrounding quote pair and unescape the interior. */
  private stripQuotes(seg: string): string {
    const s = seg.trim();
    const q = s[0];
    if ((q === '"' || q === "'") && s[s.length - 1] === q) {
      return this.unescapeJs(s.slice(1, -1));
    }
    return s;
  }

  /** Decode the escapes a bundler emits inside JS string literals. */
  private unescapeJs(raw: string): string {
    return raw.replace(/\\(u[0-9a-fA-F]{4}|.)/gs, (_m, esc: string) => {
      if (esc.startsWith('u')) return String.fromCharCode(parseInt(esc.slice(1), 16));
      switch (esc) {
        case 'n': return '\n';
        case 't': return '\t';
        case 'r': return '\r';
        case 'b': return '\b';
        case 'f': return '\f';
        default: return esc; // \" \' \\ \/ etc.
      }
    });
  }

  private toJobPost(entry: FourEarthJobEntry, careersUrl: string): JobPostDto | null {
    const parsed = entry.location ? parseLocationText(entry.location) : null;
    const location = parsed?.location ?? null;
    const jobType = entry.type ? extractJobType(entry.type.replace(/-/g, ' ')) : null;
    const description = this.composeDescription(entry);

    return new JobPostDto({
      id: `4earth_tech-${entry.id}`,
      atsId: entry.id,
      site: Site.FOUR_EARTH_TECH,
      atsType: '4earth_tech',
      title: entry.title,
      companyName: FOUR_EARTH_TECH_COMPANY_NAME,
      companyUrl: FOUR_EARTH_TECH_ORIGIN,
      jobUrl: careersUrl,
      jobUrlDirect: careersUrl,
      applyUrl: careersUrl,
      location,
      ...(location ? { locations: [location] } : {}),
      ...(description ? { description } : {}),
      jobType: jobType ?? null,
      ...(entry.type ? { employmentType: entry.type } : {}),
    });
  }

  private composeDescription(entry: FourEarthJobEntry): string {
    const parts: string[] = [];
    if (entry.mission) parts.push(entry.mission);
    if (entry.roleIntro) parts.push(entry.roleIntro);
    if (entry.roleSummary) parts.push(entry.roleSummary);
    if (entry.rolePoints.length) {
      parts.push(entry.rolePoints.map((p) => `- ${p}`).join('\n'));
    }
    for (const section of entry.sections) {
      const lines = section.items.map((item) =>
        item.label ? `- ${item.label}: ${item.text}` : `- ${item.text}`,
      );
      parts.push([section.heading ? `${section.heading}:` : '', ...lines].join('\n').trim());
    }
    if (entry.whySection) parts.push(entry.whySection);
    return parts.filter(Boolean).join('\n\n');
  }

  private applyInput(jobs: JobPostDto[], input: ScraperInputDto): JobPostDto[] {
    let filtered = jobs;

    const searchTerm = this.normalize(input.searchTerm).toLowerCase();
    if (searchTerm) {
      filtered = filtered.filter((job) =>
        [job.title, job.description].some((value) =>
          this.normalize(value).toLowerCase().includes(searchTerm),
        ),
      );
    }

    const locationTerm = this.normalize(input.location).toLowerCase();
    if (locationTerm) {
      filtered = filtered.filter((job) =>
        this.normalize(job.location?.displayLocation())
          .toLowerCase()
          .includes(locationTerm),
      );
    }

    const offset = this.nonNegativeInt(input.offset, 0);
    const requested = this.nonNegativeInt(input.resultsWanted, 100);
    return filtered.slice(offset, offset + requested);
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
