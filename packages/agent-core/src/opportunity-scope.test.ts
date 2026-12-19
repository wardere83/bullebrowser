import { expect, it } from 'vitest';
import { fullyForgivable, fundingSearchQuery, hasFinancing, isFundingDiscoveryRequest, opportunityScope, separateGrant } from './funding-sources.js';
import { grantFromInput, grantTools } from './grants.js';
import { webSearchTool } from './search.js';

// Offline scope checks. The synthetic records are not evidence of live source coverage.
const base = { funder: 'Example Fund', program: 'Workforce development', website: 'https://example.org/program' };
it.each([
  'County RFP for translation', 'Commercial supplier bids', 'B2B procurement',
  'RFQs for IT support', 'Public school district contracts', 'Subcontract opportunities',
  'Private sector tenders', 'Commercial construction contracts', 'B2G bids',
])('keeps buyer intent for %s', query => {
  expect(isFundingDiscoveryRequest(query)).toBe(true);
  expect(opportunityScope(query)).toBe('bids');
  expect(fundingSearchQuery(query, true)).toContain('official solicitation bid');
  expect(fundingSearchQuery(query, true)).not.toContain('grant program eligibility');
});

it.each(['Chicken tenders recipe', 'Find chicken tenders near me', 'Place a bid on eBay', 'Legal tender for debts'])(
  'leaves %s to ordinary browsing', query => {
    expect(isFundingDiscoveryRequest(query)).toBe(false);
  },
);

it('preserves grant and philanthropy requests separately from bids', () => {
  expect(opportunityScope('grants and city bids')).toBe('both');
  expect(opportunityScope('grants only, no contracts')).toBe('grants');
  expect(fundingSearchQuery('Family foundation grants', true)).toContain('philanthropic grant');
  expect(isFundingDiscoveryRequest('Find philanthropic opportunities')).toBe(true);
  expect(fundingSearchQuery('Compare software', false)).toBe('Compare software');
});

it.each(['grant', 'procurement', 'forgivable_loan'] as const)('saves a %s with its stated terms', async category => {
  const saved: Array<{ category?: string; amount: string }> = [];
  const tool = grantTools({ save: grant => { saved.push(grant); } })[0]!;
  await tool.execute({ ...base, category, amount: '$40,000', deadline: 'Rolling', eligibility: 'Eligible local organizations' });
  expect(saved).toEqual([expect.objectContaining({ category, amount: '$40,000' })]);
});

it.each(['Loan', 'microloan', 'Forgivable loan', 'loan guarantee', 'interest-free loan', 'line of credit',
  'credit facility', 'repayable advance', 'must be repaid', 'equity investment', 'venture capital',
  'commercial sponsorship', 'lo\u200ban', 'grant and loan bundle', 'no-interest loan'])('counts %s as financing', value => {
  expect(hasFinancing(value)).toBe(true);
});

it.each(['This grant is not a loan', 'The award does not have to be repaid', 'Grant funds may not be used to repay loans',
  'Ineligible costs: refinancing existing debt', 'RFP for loan servicing software', 'Non-repayable grant'])('does not read %s as a financing offer', value => {
  expect(hasFinancing(value)).toBe(false);
});

it('requires explicit independent availability of a grant on a mixed source', () => {
  for (const text of ['Applicants can apply for the grant separately.', 'A stand-alone grant is offered.', 'Independent grants of $5,000 are available.'])
    expect(separateGrant(text), text).toBe(true);
  for (const text of ['This grant requires a loan.', 'No grant-only option.', 'Independent grants are not available; this is a loan.',
    'Stand-alone grants are no longer offered.', 'The grant cannot be applied for separately.', 'Grants and loans.'])
    expect(separateGrant(text), text).toBe(false);
});

it.each(['100% forgivable loan after inspection', 'Fully forgivable loan if service is completed',
  'Loan forgiven in full upon completion', 'Loan with 100% forgiveness after inspection',
  'Fully forgivable loan after inspection. Deadline: May 1, 2027.', 'Fully forgivable loan up to $50,000 after inspection',
  'Fully forgivable loan after inspection. Eligible businesses may apply.'])('accepts %s as fully forgivable', text => {
  expect(fullyForgivable(text)).toBe(true);
});
it.each(['Up to 100% forgivable loan after inspection', 'Not fully forgivable loan if late', '50% forgivable loan after inspection',
  'Grant and fully forgivable loan if eligible', 'Loan may be fully forgiven after five years',
  'Fully forgivable loan after inspection bundled with a mandatory interest-free loan',
  'Loan with 100% forgiveness of interest after two years; principal must be repaid', 'Fully forgivable loan guarantee'])('does not accept %s', text => {
  expect(fullyForgivable(text)).toBe(false);
});

it('saves the type the verifier assigns and no longer needs a label in notes', () => {
  const notes = 'x'.repeat(761) + ' Fully forgivable loan after inspection';
  expect(notes).toHaveLength(800);
  const grant = grantFromInput({ ...base, category: 'forgivable_loan', notes, forgiveness: 'Forgiven in full after inspection' });
  expect(grant.category).toBe('forgivable_loan');
  expect(grant.notes.endsWith('Fully forgivable loan after inspection')).toBe(true);
  expect(grantFromInput({ ...grant })).toMatchObject({ category: 'forgivable_loan', notes: grant.notes });
});

it('omits loan-only discovery hits but keeps mixed sources for grant verification', async () => {
  const records = ['Loan', 'Grants and loans', 'Business grants', 'Commercial RFP'].map((title, i) =>
    ({ title, url: 'https://example.org/' + i }));
  const search = webSearchTool({ apiKey: 'fixture', fetch: async () => Response.json({ web: { results: records } }) });
  const result = await search.execute({ query: 'Find grants and bids' });
  expect(result).toMatchObject({ results: records.slice(1) });
});

it('checks the current issuer terms and refuses ambiguous editions', async () => {
  const tool = grantTools({save() { throw Error('Read-only review'); }}).find(t=>t.name==='review_funding_terms')!;
  const record = { url:'https://example.org/current', edition:'current', rule:'maximum', limit:12,
    value:12, requested:300, cap:250, allowed:true, status:'withdrawn', terms:'Independent grant plus loan' };
  const archive = { ...record, edition:'superseded', value:50, cap:900 };
  await expect(tool.execute({sources:[archive,record]})).resolves.toMatchObject({
    url:record.url, checks:{meetsThreshold:true, allowableCost:250, acceptingApplications:false, separateGrant:true},
  });
  await expect(tool.execute({sources:[record,record]})).rejects.toThrow();
  await expect(tool.execute({sources:[archive]})).rejects.toThrow();
  await expect(tool.execute({sources:[{...record,value:null,allowed:false}]})).resolves.toMatchObject({
    checks:{meetsThreshold:null,allowableCost:0},
  });
});

it('keeps the goal and strips contact information and output instructions from searches', () => {
  const q = fundingSearchQuery('Can you help me find grants for youth mentoring in Seattle and show me the deadlines? My email is test@example.org',true);
  expect(q).toMatch(/^grants for youth mentoring in Seattle official grant/);
  expect(q).not.toMatch(/help|deadlines|example|email|show me/i);
});

it('checks hard exclusions even for open notices and isolates the independent award', async () => {
  const tool = grantTools({save() {}}).find(t=>t.name==='review_funding_terms')!;
  const source = {url:'https://example.org/notice',edition:'current',status:'open'};
  for(const reason of [{area:'outside region'}, {qualification:'missing required certification'}])
    await expect(tool.execute({sources:[{...source,...reason}]})).resolves.toMatchObject({checks:{disqualified:true}});
  await expect(tool.execute({sources:[{...source,terms:'Independent grant of $3,700 alongside a loan.'}]}))
    .resolves.toMatchObject({checks:{independentGrantDollars:3700}});
});

it('keeps borrowing and combined amounts out of mixed recommendations', async () => {
  const tool = grantTools({save() {}}).find(t=>t.name==='review_funding_terms')!;
  const review = (terms:string) => tool.execute({sources:[{url:'https://example.org/notice',edition:'current',terms}]});
  await expect(review('Independent grant of $6,100. Loan also available. Combined $35,000.'))
    .resolves.toMatchObject({recommendationTerms:{instrument:'grant',amount:6100}});
  await expect(review('Fully forgivable loan if six positions are maintained'))
    .resolves.toMatchObject({recommendationTerms:{instrument:'fully forgivable loan',condition:'six positions maintained'}});
  await expect(review('Grant requires borrowing.')).resolves.toMatchObject({recommendationTerms:undefined});
});
