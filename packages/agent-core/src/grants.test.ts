import { describe, expect, it } from 'vitest';
import {
  grantFromInput,
  grantTools,
  mergeGrants,
  NOT_STATED,
  SAVE_GRANT_TOOL,
  type GrantOpportunity,
} from './grants.js';

const base = {
  funder: 'Seattle Foundation',
  program: 'Youth Opportunity Fund',
  website: 'https://www.seattlefoundation.org/youth#apply',
  eligibility: 'King County 501(c)(3) nonprofits serving youth ages 12–24.',
  amount: '$25,000 – $75,000',
  deadline: 'March 15, 2027',
};

describe('grants', () => {
  it('keeps the stated details and marks missing ones as not stated', () => {
    const grant = grantFromInput(base, new Date('2026-12-04T00:00:00Z'));
    expect(grant).toMatchObject({
      funder: 'Seattle Foundation',
      program: 'Youth Opportunity Fund',
      website: 'https://www.seattlefoundation.org/youth',
      sourceUrl: 'https://www.seattlefoundation.org/youth',
      amount: '$25,000 – $75,000',
      howToApply: NOT_STATED,
      contact: NOT_STATED,
      foundAt: '2026-12-04T00:00:00.000Z',
    });
  });
  it('refuses non-HTTPS, credentialed and missing addresses', () => {
    expect(() => grantFromInput({ ...base, website: 'http://example.org' })).toThrow(/https/);
    expect(() => grantFromInput({ ...base, website: 'https://user:pw@example.org' })).toThrow(
      /https/,
    );
    expect(() => grantFromInput({ ...base, website: 'javascript:alert(1)' })).toThrow();
    expect(() => grantFromInput({ ...base, funder: '  ' })).toThrow(/funder/);
  });
  it('collapses whitespace and caps field length', () => {
    const grant = grantFromInput({ ...base, eligibility: `a\n\n  b ${'x'.repeat(5000)}` });
    expect(grant.eligibility.startsWith('a b ')).toBe(true);
    expect(grant.eligibility.length).toBe(1200);
  });
  it('replaces a re-saved program instead of listing it twice', () => {
    const first = grantFromInput(base);
    const again = grantFromInput({
      ...base,
      website: 'https://seattlefoundation.org/youth/',
      deadline: 'Rolling',
    });
    const other = grantFromInput({ ...base, program: 'Arts Fund' });
    const list = mergeGrants(mergeGrants(mergeGrants([], first), other), again);
    expect(list.map((grant: GrantOpportunity) => grant.program)).toEqual([
      'Youth Opportunity Fund',
      'Arts Fund',
    ]);
    expect(list[0]?.deadline).toBe('Rolling');
  });
  it('saves through the host and returns a short confirmation', async () => {
    const saved: GrantOpportunity[] = [];
    const tool = grantTools({ save: (grant) => void saved.push(grant) })[0]!;
    expect(tool.name).toBe(SAVE_GRANT_TOOL);
    expect(tool.destructive).toBeFalsy();
    await expect(tool.execute(base)).resolves.toMatchObject({
      saved: true,
      funder: 'Seattle Foundation',
    });
    expect(saved).toHaveLength(1);
  });
});
