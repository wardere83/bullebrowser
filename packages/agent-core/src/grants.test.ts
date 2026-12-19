import { describe, expect, it } from 'vitest';
import {
  grantFromInput,
  grantTools,
  sourceEvidenceMatches,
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
    const sourceEvidence = 'Youth Opportunity Fund is a grant. King County 501(c)(3) nonprofits serving youth ages 12–24. Grant award: $25,000 – $75,000. Deadline: March 15, 2027.';
    const tool = grantTools({
      save: (grant) => void saved.push(grant),
      verifyEvidence: (url, excerpt) => url === 'https://www.seattlefoundation.org/youth' && sourceEvidenceMatches(sourceEvidence, excerpt),
    })[0]!;
    expect(tool.name).toBe(SAVE_GRANT_TOOL);
    expect(tool.destructive).toBeFalsy();
    await expect(tool.execute({
      ...base,
      website: 'https://www.seattlefoundation.org/youth',
      sourceUrl: 'https://www.seattlefoundation.org/youth',
      sourceEvidence,
    })).resolves.toMatchObject({
      saved: true,
      funder: 'Seattle Foundation',
    });
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      eligibility: 'King County 501(c)(3) nonprofits serving youth ages 12–24.',
      amount: '$25,000 – $75,000',
      deadline: 'March 15, 2027',
    });
  });
  it.each([
    'Youth Opportunity Fund is a grant and a forgivable loan.',
    'Youth Opportunity Fund is a grant with a zero-interest loan.',
    'Youth Opportunity Fund offers a grant and credit.',
    'Youth Opportunity Fund offers a grant and equity financing.',
    'Youth Opportunity Fund offers a grant with private financing.',
    'Youth Opportunity Fund offers a grant and loan, and applicants must borrow to qualify.',
    'Youth Opportunity Fund is a grant and loan program with no independently available grant.',
  ])('does not save prohibited or ambiguous financing evidence: %s', async (sourceEvidence) => {
    const tool = grantTools({ save: () => {}, verifyEvidence: () => true })[0]!;
    await expect(tool.execute({
      funder: 'Seattle Foundation',
      program: 'Youth Opportunity Fund',
      website: 'https://www.seattlefoundation.org/youth',
      sourceUrl: 'https://www.seattlefoundation.org/youth',
      sourceEvidence,
    })).rejects.toThrow(/independently identifies this grant/);
  });
  it('requires an exact excerpt from the read official source and saves only supported grant fields', async () => {
    const sourceEvidence = 'Youth Opportunity Fund is a grant. Grant award: $25,000. Total program funding: $1,000,000.';
    const tool = grantTools({
      save: () => {},
      verifyEvidence: (_url, excerpt) => sourceEvidenceMatches(sourceEvidence, excerpt),
    })[0]!;
    const input = {
      funder: 'Seattle Foundation',
      program: 'Youth Opportunity Fund',
      website: 'https://www.seattlefoundation.org/youth',
      sourceUrl: 'https://www.seattlefoundation.org/youth',
      sourceEvidence,
      amount: '$1,000,000',
      eligibility: 'Seattle nonprofits.',
      deadline: 'June 1, 2027',
      howToApply: 'Apply online.',
    };
    await expect(tool.execute(input)).resolves.toMatchObject({ saved: true });
    const saved = grantFromInput(input, new Date('2026-12-04T00:00:00Z'));
    expect(saved.amount).toBe(NOT_STATED);
    expect(saved.eligibility).toBe(NOT_STATED);
    expect(saved.deadline).toBe(NOT_STATED);
    expect(saved.howToApply).toBe(NOT_STATED);
  });
  it('allows a mixed program only when an official excerpt identifies its separate grant lane', async () => {
    const sourceEvidence = 'Youth Opportunity Fund offers grant funding separately from its loan program.';
    let saved: GrantOpportunity | undefined;
    const tool = grantTools({ save: (grant) => { saved = grant; }, verifyEvidence: () => true })[0]!;
    await expect(tool.execute({
      funder: 'Seattle Foundation',
      program: 'Youth Opportunity Fund',
      website: 'https://www.seattlefoundation.org/youth',
      sourceUrl: 'https://www.seattlefoundation.org/youth',
      sourceEvidence,
    })).resolves.toMatchObject({ saved: true });
    expect(saved?.amount).toBe(NOT_STATED);
  });
  it('does not trust an excerpt that was not read or an aggregator URL', async () => {
    const tool = grantTools({ save: () => {}, verifyEvidence: () => false })[0]!;
    await expect(tool.execute({
      funder: 'Seattle Foundation',
      program: 'Youth Opportunity Fund',
      website: 'https://www.seattlefoundation.org/youth',
      sourceUrl: 'https://www.seattlefoundation.org/youth',
      sourceEvidence: 'Youth Opportunity Fund is a grant available to nonprofits.',
    })).rejects.toThrow(/Read official evidence/);
    await expect(tool.execute({
      funder: 'Seattle Foundation',
      program: 'Youth Opportunity Fund',
      website: 'https://grantwatch.com/youth',
      sourceUrl: 'https://grantwatch.com/youth',
      sourceEvidence: 'Youth Opportunity Fund is a grant available to nonprofits.',
    })).rejects.toThrow(/official funder/);
  });
});
