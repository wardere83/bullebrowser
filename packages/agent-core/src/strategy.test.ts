import { describe, expect, it, vi } from 'vitest';
import { normalizeStrategy, strategySourcePage, strategyTool } from './strategy.js';

describe('strategy playbook', () => {
  it('keeps a well formed playbook and drops what it cannot show', () => {
    const playbook = normalizeStrategy({
      headline: 'Lead with your rural reach',
      outlook: 'promising',
      winThemes: ['Show three years of outcomes', ''],
      actions: [{ step: 'Email the program officer', when: 'this week' }, { nope: true }],
      sources: ['https://agency.gov/nofo', 'javascript:alert(1)'],
    });
    expect(playbook).toMatchObject({
      headline: 'Lead with your rural reach',
      outlook: 'promising',
      winThemes: ['Show three years of outcomes'],
      actions: [{ step: 'Email the program officer', when: 'this week' }],
      sources: ['https://agency.gov/nofo'],
    });
  });

  it('requires a source per qualification and preserves an explicit exception without guessing the applicant', () => {
    const rule = { requirement: '501(c)(3) nonprofits or applicants with an eligible fiscal sponsor', sourceUrl: 'https://agency.gov/nofo#eligibility' };
    const playbook = normalizeStrategy({
      headline: 'Youth program', searchRelevance: 'high',
      applicantQualifications: [rule, rule, { requirement: 'Unverified rule' },
        { requirement: 'Unverified rule', sourceUrl: 'javascript:alert(1)' },
        { requirement: 'x'.repeat(401), sourceUrl: 'https://agency.gov/long' }],
    });
    expect(playbook.applicantQualifications).toEqual([rule]);
    expect(playbook.searchRelevance).toBe('high');
    expect(playbook.fit).toBeUndefined();
    expect(playbook.outlook).toBeUndefined();
  });

  it('only publishes qualification rows from sources actually read this run', async () => {
    const onStep = vi.fn();
    const source = 'https://agency.gov/notice';
    const tool = strategyTool(onStep, (url) => strategySourcePage(url) === source);
    const documented = { requirement: 'Open to public agencies', sourceUrl: source + '#eligibility' };
    const response = await tool.execute({
      scope: 'funding', headline: 'Workforce program', winThemes: [], actions: [], applicantQualifications: [
        ...Array.from({ length: 8 }, (_, i) => ({ requirement: `Unverified rule ${i}`, sourceUrl: 'https://agency.gov/other-notice' })),
        documented,
      ],
    });
    expect(response).toMatchObject({ note: expect.stringContaining('source page was not read') });
    expect(onStep).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ applicantQualifications: [documented] }),
    }));
  });

  it('flags a ninth sourced qualification and keeps distinct hash-routed notices separate', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ requirement: `Rule ${i}`, sourceUrl: 'https://agency.gov/#/notices/1' }));
    const playbook = normalizeStrategy({ headline: 'Funding', applicantQualifications: rows });
    expect(playbook.applicantQualifications).toHaveLength(8);
    expect(playbook.moreApplicantQualifications).toBe(true);
    expect(strategySourcePage('https://agency.gov/#/notices/1')).not.toBe(strategySourcePage('https://agency.gov/#/notices/2'));
    expect(strategySourcePage('https://agency.gov/notice#eligibility')).toBe('https://agency.gov/notice');
    expect(strategySourcePage('https://agency.gov/notice?id=1&signature=KEY')).not.toBe(strategySourcePage('https://agency.gov/notice?id=1&signature=%5BREDACTED%5D'));
    expect(strategySourcePage('https://agency.gov/notice?id=2&signature=KEY')).not.toBe(strategySourcePage('https://agency.gov/notice?id=1&signature=KEY'));
  });

  it('requires scope for new playbooks', async () => {
    const onStep = vi.fn(), tool = strategyTool(onStep);
    await expect(tool.execute({ headline: 'No scope', winThemes: [], actions: [] })).rejects.toThrow('scope');
    expect(onStep).not.toHaveBeenCalled();
  });

  it('needs a headline', () => {
    expect(() => normalizeStrategy({ winThemes: ['x'], actions: [] })).toThrow();
  });

  it('shows the playbook as a step and costs the task nothing', async () => {
    const onStep = vi.fn();
    const tool = strategyTool(onStep);
    await expect(tool.execute({ scope: 'general', headline: 'Go', winThemes: ['a'], actions: [{ step: 'b' }] })).resolves.toMatchObject({ shown: true });
    expect(onStep).toHaveBeenCalledWith(expect.objectContaining({ type: 'strategy', detail: 'Go' }));
  });
});
