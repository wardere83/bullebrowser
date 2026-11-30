import { describe, expect, it } from 'vitest';
import type { StrategyPlaybook } from '@bullebrowser/agent-core';
import { BRIEF_FULL_LIMIT, BRIEF_LEVELS, BRIEF_WORD_BUDGET, briefHtml, briefWords, buildBrief, clipText, collectPlaybooks, deadlineTime, rankPlaybooks } from './strategy-brief.js';

const NOW = Date.UTC(2026, 10, 28);

const playbook = (overrides: Partial<StrategyPlaybook>): StrategyPlaybook => ({
  headline: 'A program worth pursuing',
  winThemes: ['Lead with measured outcomes'],
  actions: [{ step: 'Register on the funder portal', owner: 'you' }],
  ...overrides,
});

const run = (startedAt: number, playbooks: StrategyPlaybook[]) => ({
  startedAt,
  steps: playbooks.map((p, index) => ({ kind: 'strategy', playbook: p, ts: startedAt + index })),
});

describe('strategy brief', () => {
  it('keeps one playbook per opportunity, the latest version of each', () => {
    const first = playbook({ opportunity: 'Youth Workforce Grant', headline: 'Old take' });
    const updated = playbook({ opportunity: 'youth workforce grant', headline: 'New take' });
    const other = playbook({ opportunity: 'Main Street Fund', headline: 'Small business angle', funder: 'Agency' });
    const collected = collectPlaybooks([run(2, [updated]), run(1, [first, other])]);
    expect(collected.map((p) => p.headline)).toEqual(['New take', 'Small business angle']);
  });

  it('reads deadlines written as ISO dates, words or numbers', () => {
    expect(deadlineTime(playbook({ deadlines: ['Due 2027-01-15'] }))).toBe(Date.UTC(2027, 0, 15));
    expect(deadlineTime(playbook({ deadlines: ['Applications close March 3, 2027'] }))).toBe(Date.UTC(2027, 2, 3));
    expect(deadlineTime(playbook({ deadlines: ['Rolling'] }))).toBeNull();
  });

  it('ranks search relevance first, nearest deadline next, and passed deadlines last', () => {
    const ranked = rankPlaybooks([
      playbook({ opportunity: 'Low relevance', searchRelevance: 'low', deadlines: ['2027-01-01'] }),
      playbook({ opportunity: 'Strong later', searchRelevance: 'high', deadlines: ['2027-06-01'] }),
      playbook({ opportunity: 'Strong sooner', searchRelevance: 'high', deadlines: ['2027-02-01'] }),
      playbook({ opportunity: 'Strong passed', searchRelevance: 'high', deadlines: ['2026-01-01'] }),
    ], NOW);
    expect(ranked.map((p) => p.opportunity)).toEqual(['Strong sooner', 'Strong later', 'Low relevance', 'Strong passed']);
  });

  it('builds a short brief: full detail for the best few, one line for the rest', () => {
    const many = Array.from({ length: BRIEF_FULL_LIMIT + 2 }, (_, i) =>
      playbook({ opportunity: `Program ${i + 1}`, searchRelevance: 'moderate', requirements: ['Two years of audited financials'] }));
    const brief = buildBrief(many, NOW);
    expect(brief.opportunities).toHaveLength(BRIEF_FULL_LIMIT);
    expect(brief.alsoConsidered).toHaveLength(2);
    expect(brief.summary.join(' ')).toMatch(/Review Program 1 first based on search relevance/);
  });

  it('cuts long points at a word', () => {
    expect(clipText('Short point.', 40)).toBe('Short point.');
    const cut = clipText('Build a coalition of employers, training providers and community colleges across the region', 40);
    expect(cut.length).toBeLessThanOrEqual(40);
    expect(cut.endsWith('…')).toBe(true);
    expect(cut).not.toMatch(/\s…$/);
  });

  it('keeps a long-winded strategy within the two page word budget', () => {
    const long = (topic: string) =>
      `${topic} with a detailed plan that names every partner, every measurable outcome, every reporting date and the budget line that pays for it, so reviewers can score it quickly`;
    const verbose = Array.from({ length: 7 }, (_, i) =>
      playbook({
        opportunity: `Program ${i + 1}`,
        searchRelevance: 'high',
        outlook: 'strong',
        headline: long('Win it'),
        fit: long('It fits'),
        requirements: [long('Need one'), long('Need two'), long('Need three'), long('Need four')],
        winThemes: [long('Theme one'), long('Theme two'), long('Theme three'), long('Theme four')],
        actions: [1, 2, 3, 4].map((n) => ({ step: long(`Step ${n}`), owner: 'you', when: 'this week' })),
        risks: [long('Risk one'), long('Risk two'), long('Risk three')],
        nextMove: long('Call the program officer'),
        deadlines: ['2027-02-01'],
      }));
    const roomy = buildBrief(verbose, NOW, { level: 0 });
    expect(briefWords(roomy)).toBeGreaterThan(BRIEF_WORD_BUDGET);
    const brief = buildBrief(verbose, NOW);
    expect(brief.level).toBeGreaterThan(0);
    expect(brief.opportunities.length + brief.alsoConsidered.length).toBe(7);
    expect(briefWords(brief)).toBeLessThan(briefWords(roomy));
    const shortest = buildBrief(verbose, NOW, { level: BRIEF_LEVELS.length - 1 });
    expect(briefWords(shortest)).toBeLessThanOrEqual(BRIEF_WORD_BUDGET);
  });

  it('leaves a typical strategy at full detail', () => {
    const brief = buildBrief([playbook({ opportunity: 'Main Street Fund', requirements: ['Two years of audited financials'] })], NOW);
    expect(brief.level).toBe(0);
  });

  it('renders a self-contained page with what a successful proposal needs', () => {
    const html = briefHtml(buildBrief([playbook({
      opportunity: 'Youth Workforce <Grant>',
      funder: 'State Labor Department',
      requirements: ['A letter of support from a local employer'],
    })], NOW));
    expect(html).toContain("default-src 'none'");
    expect(html).toContain('What a successful proposal needs');
    expect(html).toContain('A letter of support from a local employer');
    expect(html).toContain('Youth Workforce &lt;Grant&gt;');
    expect(html).not.toMatch(/<script/i);
  });
  it('shows source-backed qualifications without a company profile and keeps them apart from proposal requirements', () => {
    const requirement = 'Nonprofits with 501(c)(3) status or applicants using an eligible fiscal sponsor';
    const sourceUrl = 'https://agency.gov/notice?cycle=1&edition=2';
    const brief = buildBrief([playbook({
      opportunity: 'Youth workforce',
      searchRelevance: 'high',
      applicantQualifications: [{ requirement, sourceUrl }],
      requirements: ['A work plan and budget'],
      nextMove: 'Apply now',
    })], NOW);
    expect(brief.opportunities[0]).toMatchObject({
      relevance: 'High', qualifications: [{ requirement, sourceUrl }], requirements: ['A work plan and budget.'],
    });
    expect(brief.summary.join(' ')).toContain('does not establish that any applicant qualifies');
    const html = briefHtml(brief);
    expect(html).toContain('Who the funder says can apply');
    expect(html).toContain(requirement);
    expect(html).toContain('href="https://agency.gov/notice?cycle=1&amp;edition=2"');
    expect(html).toContain('A work plan and budget.');
    expect(html).toContain('Check the official notice for eligible entities and any exceptions.');
    expect(html).toContain('Verify the submission deadline and any required preliminary steps.');
    expect(html).not.toMatch(/Apply now|Register on the funder portal/);
  });

  it('does not infer eligibility or recommend action for unknown, negative, low relevance or expired results', () => {
    const unreviewable = [
      playbook({ opportunity: 'Unknown', nextMove: 'Apply now' }),
      playbook({ opportunity: 'Negative', searchRelevance: 'high', outlook: 'not a fit', nextMove: 'Apply now' }),
      playbook({ opportunity: 'Long shot', searchRelevance: 'moderate', outlook: 'long shot' }),
      playbook({ opportunity: 'Low relevance', searchRelevance: 'low' }),
      playbook({ opportunity: 'Closed', searchRelevance: 'high', deadlines: ['2026-01-01'] }),
    ];
    for (const cases of [unreviewable, [unreviewable[1]!]]) {
      const brief = buildBrief(cases, NOW);
      expect(brief.summary.join(' ')).toContain('No opportunity is recommended for pursuit');
      expect(brief.priorities).toEqual([]);
      expect(briefHtml(brief)).not.toMatch(/Apply now|Pursue .* first/);
      expect(briefHtml(brief)).toContain('Not verified in the official sources reviewed.');
    }

    const mixed = buildBrief([...unreviewable, playbook({ opportunity: 'Relevant', searchRelevance: 'moderate' })], NOW);
    expect(mixed.summary.join(' ')).toContain('Review Relevant first based on search relevance');
    expect(mixed.priorities).toEqual(['Verify applicant qualifications and the current deadline for Relevant.']);
  });

  it('keeps source provenance in a compressed brief and rejects unsafe legacy URLs', () => {
    const entries = ['First', 'Second', 'Third'].map((name) => playbook({
      opportunity: name,
      applicantQualifications: [
        { requirement: 'Unsafe', sourceUrl: 'javascript:alert(1)' },
        { requirement: 'Only public agencies may apply', sourceUrl: 'https://agency.gov/' + name },
        { requirement: 'Located in the eligible region', sourceUrl: 'https://agency.gov/region' },
      ],
    }));
    const html = briefHtml(buildBrief(entries, NOW, { level: BRIEF_LEVELS.length - 1 }));
    expect(html).toContain('https://agency.gov/Third');
    expect(html).not.toContain('javascript:');
    expect(html.match(/https:\/\/agency.gov\/region/g)).toHaveLength(3);
  });

  it('redacts qualification link credentials from printable output', () => {
    const brief = buildBrief([playbook({
      moreApplicantQualifications: true,
      applicantQualifications: [
        { requirement: 'Public agencies', sourceUrl: 'https://agency.gov/notice?id=42&X-Amz-Signature=SIGNEDSECRET&token=PRIVATEVALUE#SENSITIVE-FRAGMENT' },
      ],
    })], NOW);
    const html = briefHtml(brief);
    expect(html).toContain('id=42');
    expect(html).toContain('See the official notice for remaining rules and exceptions.');
    expect(html).toContain('X-Amz-Signature=%5Bredacted%5D');
    expect(html).toContain('token=%5Bredacted%5D');
    expect(html).not.toMatch(/SIGNEDSECRET|PRIVATEVALUE|SENSITIVE-FRAGMENT/);
  });

  it('does not treat opening, questions or webinar dates as the application deadline', () => {
    const listing = playbook({
      opportunity: 'Active program',
      searchRelevance: 'high',
      deadlines: ['Applications open 2026-10-01', 'Questions due 2026-10-20', 'Applications close 2027-02-01'],
    });
    expect(deadlineTime(listing)).toBe(Date.UTC(2027, 1, 1));
    expect(deadlineTime(playbook({ deadlines: ['LOI due October 1, 2026; full applications due December 1, 2026'] }))).toBe(Date.UTC(2026, 11, 1));
    expect(buildBrief([listing], NOW).summary.join(' ')).toContain('Review Active program');
    expect(deadlineTime(playbook({ deadlines: ['Webinar 2026-10-01'] }))).toBeNull();
  });

  it('keeps the first reviewable opportunity in the detailed list even when stronger search matches are blocked', () => {
    const blocked = Array.from({ length: 6 }, (_, i) => playbook({ opportunity: `Blocked ${i}`, searchRelevance: 'high', outlook: 'not a fit' }));
    const good = playbook({ opportunity: 'Review this', searchRelevance: 'moderate' });
    const brief = buildBrief([...blocked, good], NOW, { level: BRIEF_LEVELS.length - 1 });
    expect(brief.opportunities.map((item) => item.name)).toEqual(['Review this']);
    expect(brief.summary.join(' ')).toContain('Review Review this first');
  });

  it('keeps future application rounds reviewable after earlier rounds close', () => {
    const listing = playbook({ opportunity: 'Multi-round listing', searchRelevance: 'high',
      deadlines: ['Round 1 closes 2026-10-01', 'Round 2 closes 2027-02-01', 'Round 3 closes 2027-06-01'] });
    expect(deadlineTime(listing, NOW)).toBe(Date.UTC(2027, 1, 1));
    expect(buildBrief([listing], NOW).summary.join(' ')).toContain('Review Multi-round listing');
    expect(buildBrief([listing], Date.UTC(2027, 6, 1)).priorities).toEqual([]);
  });

  it('leaves explicitly general strategy playbooks outside the funding Scratchpad', () => {
    const generic = playbook({ headline: 'Partner strategy', scope: 'general' });
    const funding = playbook({ headline: 'Grant with missing rules', scope: 'funding' });
    const legacyPartner = playbook({ headline: 'Small business partner outreach', opportunity: 'Potential partner' });
    expect(collectPlaybooks([run(1, [generic, legacyPartner, funding])])).toEqual([funding]);
  });

});
