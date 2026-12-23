import { readFileSync } from 'fs';
import { join } from 'path';
import { JobType, ScraperInputDto, Site } from '@ever-jobs/models';

const hiringHtml = readFileSync(join(__dirname, 'fixtures', 'hiring.html'), 'utf8');
const mainJs = readFileSync(join(__dirname, 'fixtures', 'main.js'), 'utf8');
const hiringChunk = readFileSync(join(__dirname, 'fixtures', 'hiring-chunk.js'), 'utf8');
const unrelatedChunk = readFileSync(
  join(__dirname, 'fixtures', 'unrelated-chunk.js'),
  'utf8',
);

const getMock = jest.fn();
jest.mock('@ever-jobs/common', () => {
  const actual = jest.requireActual('@ever-jobs/common');
  return {
    ...actual,
    createHttpClient: jest.fn(() => ({ get: getMock })),
  };
});

import { LabsActorService } from '../src/labs-actor.service';
import { LABS_ACTOR_ALLOWED_HOSTS } from '../src/labs-actor.constants';
import { expectLinearGrowth } from '../../../plugin/__tests__/linear-growth';

function respondWith(...pages: unknown[]): void {
  getMock.mockReset();
  for (const page of pages) getMock.mockResolvedValueOnce({ data: page });
}

describe('LabsActorService', () => {
  let service: LabsActorService;

  beforeEach(() => {
    getMock.mockReset();
    service = new LabsActorService();
  });

  it('maps every role from the embedded jobs array', async () => {
    respondWith(hiringHtml, mainJs, unrelatedChunk, hiringChunk);
    const res = await service.scrape(new ScraperInputDto({ resultsWanted: 9999 }));
    expect(res.jobs).toHaveLength(4);
    expect(res.diagnostics).toBeUndefined();

    const hw = res.jobs.find((j) => j.atsId === 'hardware');
    expect(hw).toBeDefined();
    expect(hw!.id).toBe('labs_actor-hardware');
    expect(hw!.title).toBe('Hardware Engineer');
    expect(hw!.site).toBe(Site.LABS_ACTOR);
    expect(hw!.atsType).toBe('labs_actor');
    expect(hw!.companyName).toBe('Actor');
    expect(hw!.department).toBe('Hardware');
    expect(hw!.location?.city).toBe('Mountain View');
    expect(hw!.location?.state).toBe('CA');
    expect(hw!.employmentType).toBe('Full-time · On-site');
    expect(hw!.jobType).toEqual([JobType.FULL_TIME]);
  });

  it('scans chunk-map chunks until one carries the jobs array', async () => {
    respondWith(hiringHtml, mainJs, unrelatedChunk, hiringChunk);
    const res = await service.scrape(new ScraperInputDto({}));
    expect(res.jobs).toHaveLength(4);
    expect(getMock).toHaveBeenNthCalledWith(1, 'https://labs.actor/hiring');
    expect(getMock).toHaveBeenNthCalledWith(
      2,
      'https://labs.actor/static/js/main.0d3242ba.js',
    );
    expect(getMock).toHaveBeenNthCalledWith(
      3,
      'https://labs.actor/static/js/323.b9794b38.chunk.js',
    );
    expect(getMock).toHaveBeenNthCalledWith(
      4,
      'https://labs.actor/static/js/848.435a36aa.chunk.js',
    );
    expect(getMock).toHaveBeenCalledTimes(4);
  });

  it('composes description from summary, responsibilities, and requirements', async () => {
    respondWith(hiringHtml, mainJs, unrelatedChunk, hiringChunk);
    const res = await service.scrape(new ScraperInputDto({}));
    const ml = res.jobs.find((j) => j.atsId === 'ml')!;
    expect(ml.description).toContain('What you will do:');
    expect(ml.description).toContain('What we are looking for:');
    expect(ml.description).toContain('- ');
  });

  it('routes applyUrl to the team mailbox as a mailto', async () => {
    respondWith(hiringHtml, mainJs, unrelatedChunk, hiringChunk);
    const res = await service.scrape(new ScraperInputDto({}));

    const hw = res.jobs.find((j) => j.atsId === 'hardware')!;
    expect(hw.applyUrl).toBe(
      `mailto:lane@labs.actor?subject=${encodeURIComponent('Hardware Engineer — application')}`,
    );
    const gtm = res.jobs.find((j) => j.atsId === 'gtm')!;
    expect(gtm.applyUrl).toContain('mailto:lane@labs.actor');

    const ml = res.jobs.find((j) => j.atsId === 'ml')!;
    expect(ml.applyUrl).toContain('mailto:shashi@labs.actor');
    const deployed = res.jobs.find((j) => j.atsId === 'deployed')!;
    expect(deployed.applyUrl).toContain('mailto:shashi@labs.actor');
  });

  it('points jobUrl at the careers page (roles expand inline)', async () => {
    respondWith(hiringHtml, mainJs, unrelatedChunk, hiringChunk);
    const res = await service.scrape(new ScraperInputDto({}));
    for (const job of res.jobs) {
      expect(job.jobUrl).toBe('https://labs.actor/hiring');
      expect(job.jobUrlDirect).toBe('https://labs.actor/hiring');
    }
  });

  it('returns a fetch_error diagnostic when no chunk carries the jobs array', async () => {
    respondWith(hiringHtml, mainJs, unrelatedChunk, unrelatedChunk, unrelatedChunk);
    const res = await service.scrape(new ScraperInputDto({}));
    expect(res.jobs).toEqual([]);
    expect(res.diagnostics?.reason).toBe('fetch_error');
  });

  it('returns a fetch_error diagnostic when the shell has no main bundle', async () => {
    respondWith('<html><body>no scripts</body></html>');
    const res = await service.scrape(new ScraperInputDto({}));
    expect(res.jobs).toEqual([]);
    expect(res.diagnostics?.reason).toBe('fetch_error');
  });

  it('returns a classified diagnostic when a fetch throws', async () => {
    getMock.mockRejectedValue(new Error('ECONNRESET'));
    const res = await service.scrape(new ScraperInputDto({}));
    expect(res.jobs).toEqual([]);
    expect(res.diagnostics?.reason).toBeDefined();
  });

  it('honours searchTerm, location, and resultsWanted filters', async () => {
    respondWith(hiringHtml, mainJs, unrelatedChunk, hiringChunk);
    const res = await service.scrape(
      new ScraperInputDto({ searchTerm: 'Machine Learning' }),
    );
    expect(res.jobs).toHaveLength(1);
    expect(res.jobs[0].atsId).toBe('ml');

    respondWith(hiringHtml, mainJs, unrelatedChunk, hiringChunk);
    const loc = await service.scrape(
      new ScraperInputDto({ location: 'mountain view' }),
    );
    expect(loc.jobs).toHaveLength(4);

    respondWith(hiringHtml, mainJs, unrelatedChunk, hiringChunk);
    const limited = await service.scrape(
      new ScraperInputDto({ resultsWanted: 2, offset: 1 }),
    );
    expect(limited.jobs).toHaveLength(2);
    expect(limited.jobs[0].atsId).toBe('hardware');
  });

  describe('companyUrl pin-or-ignore (Spec 1689)', () => {
    it('fetches an on-domain companyUrl and keeps it as jobUrl', async () => {
      respondWith(hiringHtml, mainJs, unrelatedChunk, hiringChunk);
      const res = await service.scrape(
        new ScraperInputDto({ companyUrl: 'https://www.labs.actor/hiring?ref=1' }),
      );
      expect(getMock).toHaveBeenNthCalledWith(1, 'https://www.labs.actor/hiring?ref=1');
      expect(res.jobs[0].jobUrl).toBe('https://www.labs.actor/hiring?ref=1');
    });

    it.each([
      ['off-domain', 'https://evil.example/hiring'],
      ['lookalike', 'https://labs.actor.evil.example/hiring'],
      ['userinfo smuggling', 'https://labs.actor:pw@evil.example/'],
      ['internal IP', 'http://127.0.0.1:3001/api/jobs'],
      ['hex loopback', 'http://0x7f.0.0.1/'],
    ])('ignores a %s companyUrl and fetches the default board', async (_label, companyUrl) => {
      respondWith(hiringHtml, mainJs, unrelatedChunk, hiringChunk);
      const res = await service.scrape(new ScraperInputDto({ companyUrl }));
      expect(getMock).toHaveBeenNthCalledWith(1, 'https://labs.actor/hiring');
      for (const call of getMock.mock.calls) {
        expect(new URL(call[0] as string).hostname).toBe('labs.actor');
      }
      expect(res.jobs).toHaveLength(4);
    });
  });

  describe('ReDoS hardening (Spec 1689)', () => {
    type Internals = {
      scalarField(objText: string, key: string): string | null;
      chunkUrls(mainJs: string): string[];
      locationBeforeDot(location: string): string;
    };
    const internals = () => service as unknown as Internals;

    // Growth checks, not millisecond budgets (T-3019).
    it('scalarField stays linear on a run of backslashes before a line break', () => {
      const text = (size: number) => `{title:"${'\\'.repeat(size)}\n"}`;
      // 64 backslashes pinned the fork's regex (exponential)
      expect(internals().scalarField(text(64), 'title')).toBeNull();
      expectLinearGrowth(text, (objText) => internals().scalarField(objText, 'title'), { n: 2000 });
    });

    it('scalarField still unescapes both quote styles', () => {
      expect(internals().scalarField(`{title:"a \\"b\\" \\u00e9",x:1}`, 'title')).toBe('a "b" é');
      expect(internals().scalarField(`{title:'it\\'s'}`, 'title')).toBe("it's");
    });

    it('the chunk-map regex stays linear on comma-less pairs that never close', () => {
      const mainJs = (pairs: string) => `n.u=e=>"static/js/"+e+"."+{${pairs}}[e]+".nope.js"`;
      // 40 pairs: the fork's `\s*,?\s*` split each whitespace run k+1 ways (exponential)
      const forty = Array.from({ length: 40 }, (_, i) => `${i}:"abc${i}"    `).join('');
      expect(internals().chunkUrls(mainJs(forty))).toEqual([]);
      // a longer whitespace run: the fork's separator was quadratic in its length
      const longRun = (size: number) => mainJs(`0:"abc0"${' '.repeat(size)}`);
      expectLinearGrowth(longRun, (js) => internals().chunkUrls(js), { n: 2000 });
    });

    it('the chunk-map regex still reads comma and whitespace separated maps', () => {
      const mainJs = `n.u=e=>"static/js/"+e+"."+{115:"bae9c619", 848:"435a36aa" ,9:"ff"  10:"0a"}[e]+".chunk.js"`;
      expect(internals().chunkUrls(mainJs)).toEqual([
        'https://labs.actor/static/js/115.bae9c619.chunk.js',
        'https://labs.actor/static/js/848.435a36aa.chunk.js',
        'https://labs.actor/static/js/9.ff.chunk.js',
        'https://labs.actor/static/js/10.0a.chunk.js',
      ]);
    });

    it('locationBeforeDot matches the old replace(/\\s*·.*$/, "") and is linear', () => {
      const old = (s: string) => s.replace(/\s*·.*$/, '');
      for (const s of [
        'Mountain View, CA · On-site',
        'Mountain View, CA',
        'A  ·  B · C',
        'A\n· B',
        'A · B\nC · D',
        'A · B\nC',
        '·',
        '',
      ]) {
        expect(internals().locationBeforeDot(s)).toBe(old(s));
      }
      const long = (size: number) => `A${' '.repeat(size)}B`;
      expect(internals().locationBeforeDot(long(100_000))).toBe(long(100_000));
      // the old regex was quadratic on the whitespace run
      expectLinearGrowth(long, (s) => internals().locationBeforeDot(s), { n: 2000 });
    });

    it('scrapes past a pathological entry end-to-end', async () => {
      const chunk = `var J=[{id:"a",title:"${'\\'.repeat(64)}\n"},{id:"b",title:"Real Role",team:"ML",location:"Mountain View, CA · On-site"}];`;
      const main = `n.u=e=>"static/js/"+e+"."+{7:"abcdef01"}[e]+".chunk.js"`;
      respondWith(hiringHtml, main, chunk);
      const res = await service.scrape(new ScraperInputDto({}));
      expect(res.jobs.map((j) => j.title)).toEqual(['Real Role']);
      expect(res.jobs[0].location?.city).toBe('Mountain View');
    });

    it('treats a jobs literal over the size cap as malformed', async () => {
      const chunk = `var J=[{id:"a",title:"${'x'.repeat(1_000_001)}"}];`;
      const main = `n.u=e=>"static/js/"+e+"."+{7:"abcdef01"}[e]+".chunk.js"`;
      respondWith(hiringHtml, main, chunk);
      const res = await service.scrape(new ScraperInputDto({}));
      expect(res.jobs).toEqual([]);
      expect(res.diagnostics?.reason).toBe('fetch_error');
    });
  });

  describe('split-map hiring chunk and dual-format support (Spec 5151 Phase 2)', () => {
    const splitMapRoleMeta =
      `const o=JSON.parse('{"gtm":{"slug":"go-to-market-data-partnerships","title":"Go-to-Market & Data Partnerships"},"hardware":{"slug":"hardware-engineer","title":"Hardware Engineer"},"technician":{"slug":"engineering-technician","title":"Engineering Technician"},"ml":{"slug":"machine-learning-engineer-policies","title":"Machine Learning Engineer, Policies"},"deployed":{"slug":"deployed-software-engineer","title":"Deployed Software Engineer"},"intern":{"slug":"summer-intern","title":"Intern (Summer)"},"general":{"slug":"general","title":"General application"}}');`;

    const splitMapRoles = `const u=[` +
      `{id:"gtm",team:"Growth",location:"Mountain View, CA",type:"Full-time \\xb7 On-site",summary:"Own GTM.",responsibilities:["Build pipeline."],requirementsHeading:"Requirements",requirements:["GTM experience."]},` +
      `{id:"hardware",team:"Hardware",location:"Mountain View, CA",type:"Full-time \\xb7 On-site",summary:"Design sensing.",responsibilities:["Own electrical design."],requirementsHeading:"Requirements",requirements:["Embedded protocols."]},` +
      `{id:"technician",team:"Hardware",location:"Mountain View, CA",type:"Full-time \\xb7 On-site",summary:"Build and test devices.",responsibilities:["Assemble units."],requirementsHeading:"What you bring",requirements:["Clean soldering."],niceToHave:["3D printing.","Simple CAD."]},` +
      `{id:"ml",team:"Autonomy",location:"Mountain View, CA",type:"Full-time \\xb7 On-site",summary:"Train policies.",responsibilities:["Train models."],requirementsHeading:"Requirements",requirements:["3+ years ML."]},` +
      `{id:"deployed",team:"Field",location:"Mountain View, CA \\xb7 Travel",type:"Full-time \\xb7 Field",summary:"Lead deployments.",responsibilities:["Configure machines."],requirementsHeading:"Requirements",requirements:["C++ or Python."]},` +
      `{id:"intern",team:"Engineering",location:"Mountain View, CA",type:"Internship \\xb7 On-site",summary:"Summer internship.",responsibilities:["Own a real project."],requirementsHeading:"Requirements",requirements:["Available on-site."]}]` +
      `.map(e=>({...e,...o[e.id]}));`;

    const splitMapChunkWithForm =
      `"use strict";${splitMapRoleMeta}${splitMapRoles}` +
      `function m(){fetch("/api/career-application",{method:"POST"});return jsx("section",{id:"apply"});}`;

    const splitMapChunkWithMailto = `"use strict";${splitMapRoleMeta}${splitMapRoles}`;

    it('extracts all 6 named roles from the split-map chunk, excludes general, and maps per-role URLs and #apply', async () => {
      respondWith(hiringHtml, mainJs, unrelatedChunk, splitMapChunkWithForm);
      const res = await service.scrape(new ScraperInputDto({ resultsWanted: 100 }));
      expect(res.diagnostics).toBeUndefined();
      expect(res.jobs).toHaveLength(6);
      expect(res.jobs.map((j) => j.title)).toEqual([
        'Go-to-Market & Data Partnerships',
        'Hardware Engineer',
        'Engineering Technician',
        'Machine Learning Engineer, Policies',
        'Deployed Software Engineer',
        'Intern (Summer)',
      ]);
      expect(res.jobs.find((j) => j.atsId === 'general')).toBeUndefined();

      const tech = res.jobs.find((j) => j.atsId === 'technician')!;
      expect(tech.id).toBe('labs_actor-technician');
      expect(tech.jobUrl).toBe('https://labs.actor/hiring/engineering-technician');
      expect(tech.jobUrlDirect).toBe('https://labs.actor/hiring/engineering-technician');
      expect(tech.applyUrl).toBe('https://labs.actor/hiring/engineering-technician#apply');
      expect(tech.description).toContain('What you will do:\n- Assemble units.');
      expect(tech.description).toContain('What you bring:\n- Clean soldering.');
      expect(tech.description).toContain('Nice to have:\n- 3D printing.\n- Simple CAD.');

      const deployed = res.jobs.find((j) => j.atsId === 'deployed')!;
      expect(deployed.location?.city).toBe('Mountain View');
      expect(deployed.location?.state).toBe('CA');
      expect(deployed.jobType).toEqual([JobType.FULL_TIME]);
      expect(deployed.employmentType).toBe('Full-time · Field');

      const intern = res.jobs.find((j) => j.atsId === 'intern')!;
      expect(intern.jobUrl).toBe('https://labs.actor/hiring/summer-intern');
      expect(intern.applyUrl).toBe('https://labs.actor/hiring/summer-intern#apply');
      expect(intern.jobType).toEqual([JobType.INTERNSHIP]);
      expect(intern.employmentType).toBe('Internship · On-site');
    });

    it('falls back to team-routed mailto applyUrl when a split-map chunk has no #apply form', async () => {
      respondWith(hiringHtml, mainJs, unrelatedChunk, splitMapChunkWithMailto);
      const res = await service.scrape(new ScraperInputDto({ resultsWanted: 100 }));
      expect(res.jobs).toHaveLength(6);

      const gtm = res.jobs.find((j) => j.atsId === 'gtm')!;
      expect(gtm.jobUrl).toBe('https://labs.actor/hiring/go-to-market-data-partnerships');
      expect(gtm.applyUrl).toBe(
        `mailto:lane@labs.actor?subject=${encodeURIComponent('Go-to-Market & Data Partnerships — application')}`,
      );

      const ml = res.jobs.find((j) => j.atsId === 'ml')!;
      expect(ml.applyUrl).toBe(
        `mailto:shashi@labs.actor?subject=${encodeURIComponent('Machine Learning Engineer, Policies — application')}`,
      );
    });

    it('preserves on-domain companyUrl origin when building per-role /hiring/<slug> URLs', async () => {
      respondWith(hiringHtml, mainJs, unrelatedChunk, splitMapChunkWithForm);
      const res = await service.scrape(
        new ScraperInputDto({ companyUrl: 'https://www.labs.actor/hiring?ref=1' }),
      );
      expect(res.jobs[0].jobUrl).toBe(
        'https://www.labs.actor/hiring/go-to-market-data-partnerships',
      );
      expect(res.jobs[0].applyUrl).toBe(
        'https://www.labs.actor/hiring/go-to-market-data-partnerships#apply',
      );
    });

    it('returns empty when a recognized hiring chunk explicitly has zero roles or filters match nothing', async () => {
      const emptyHiringChunk = `"use strict";${splitMapRoleMeta}const u=[].map(e=>({...e,...o[e.id]}));fetch("/api/career-application");`;
      respondWith(hiringHtml, mainJs, emptyHiringChunk, unrelatedChunk, unrelatedChunk);
      const emptyBoard = await service.scrape(new ScraperInputDto({}));
      expect(emptyBoard.jobs).toEqual([]);
      expect(emptyBoard.diagnostics?.reason).toBe('empty');

      // An unrelated empty array initializer (e.g. state=[]) in a refactored chunk must not mask a parse failure as empty
      const brokenHiringChunk = `"use strict";${splitMapRoleMeta}const errors=[];fetch("/api/career-application");`;
      respondWith(hiringHtml, mainJs, brokenHiringChunk, unrelatedChunk, unrelatedChunk);
      const broken = await service.scrape(new ScraperInputDto({}));
      expect(broken.jobs).toEqual([]);
      expect(broken.diagnostics?.reason).toBe('fetch_error');

      respondWith(hiringHtml, mainJs, unrelatedChunk, splitMapChunkWithForm);
      const filtered = await service.scrape(
        new ScraperInputDto({ searchTerm: 'nonexistent-role-xyz' }),
      );
      expect(filtered.jobs).toEqual([]);
      expect(filtered.diagnostics?.reason).toBe('empty');
    });

    it('returns fetch_error when the main bundle has no webpack chunk map', async () => {
      respondWith(hiringHtml, '"use strict";console.log("no chunks");');
      const res = await service.scrape(new ScraperInputDto({}));
      expect(res.jobs).toEqual([]);
      expect(res.diagnostics?.reason).toBe('fetch_error');
    });

    it('keeps scanning later chunks when an earlier candidate array is malformed', async () => {
      const malformedChunk = 'var X=[{id:"bad",team:"oops"';
      respondWith(hiringHtml, mainJs, malformedChunk, splitMapChunkWithForm);
      const res = await service.scrape(new ScraperInputDto({ resultsWanted: 100 }));
      expect(res.diagnostics).toBeUndefined();
      expect(res.jobs).toHaveLength(6);
    });

    it('replaces an existing careersUrl fragment when building #apply for a slugless role', async () => {
      const sluglessFormChunk =
        `"use strict";const J=[{id:"ml",title:"ML Engineer",team:"Autonomy",location:"Mountain View, CA",type:"Full-time",summary:"Train.",responsibilities:[],requirements:[]}];` +
        `fetch("/api/career-application");`;
      respondWith(hiringHtml, mainJs, sluglessFormChunk);
      const res = await service.scrape(
        new ScraperInputDto({ companyUrl: 'https://labs.actor/hiring#openings' }),
      );
      expect(res.jobs).toHaveLength(1);
      expect(res.jobs[0].applyUrl).toBe('https://labs.actor/hiring#apply');
    });
  });
});

describe('LabsActorService companyUrl hygiene (Spec 1689)', () => {
  afterEach(() => getMock.mockReset());

  it('logs only the host of a refused companyUrl, never its credentials or query', () => {
    const svc = new LabsActorService();
    const debug = jest
      .spyOn((svc as unknown as { logger: { debug: (m: string) => void } }).logger, 'debug')
      .mockImplementation(() => undefined);
    (svc as unknown as { careersUrl(input: ScraperInputDto): string }).careersUrl(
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
    getMock.mockRejectedValue(new Error('ECONNREFUSED'));
    await new LabsActorService().scrape(new ScraperInputDto({})).catch(() => undefined);
    expect(createHttpClient).toHaveBeenCalledWith(
      expect.objectContaining({ allowedRedirectHosts: LABS_ACTOR_ALLOWED_HOSTS }),
    );
  });
});
