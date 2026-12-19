import { expect, it } from 'vitest';
import { fundingSearchQuery, hasFinancing, isFundingDiscoveryRequest, opportunityScope } from './funding-sources.js';
import { grantFromInput, grantTools, NOT_STATED } from './grants.js';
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
  expect(fundingSearchQuery(query, true)).toContain('procurement solicitation');
  expect(fundingSearchQuery(query, true)).not.toContain('grant program eligibility');
});

it('preserves grant and philanthropy requests separately from bids', () => {
  expect(opportunityScope('grants and city bids')).toBe('both');
  expect(opportunityScope('grants only, no contracts')).toBe('grants');
  expect(fundingSearchQuery('Family foundation grants', true)).toContain('philanthropic grant');
  expect(isFundingDiscoveryRequest('Find philanthropic opportunities')).toBe(true);
  expect(fundingSearchQuery('Compare software', false)).toBe('Compare software');
});

it.each(['public_bid', 'commercial_bid', 'government_grant', 'philanthropic_grant'])(
  'saves %s with the specified eligibility, deadline and amount', async opportunityType => {
    const saved: string[] = [];
    const tool = grantTools({ save: grant => { saved.push(grant.notes); } })[0]!;
    await tool.execute({ ...base, opportunityType, amount: '$40,000', deadline: 'Rolling', eligibility: 'Eligible local organizations' });
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatch(/procurement|grant/i);
  },
);

it.each(['Loan', 'microloan', 'Forgivable loan', 'loan guarantee', 'interest-free loan', 'line of credit',
  'credit facility', 'repayable advance', 'must be repaid', 'equity investment', 'venture capital',
  'commercial sponsorship', 'lo\u200ban', 'grant and loan bundle'])('rejects %s', value => {
  expect(hasFinancing(value)).toBe(true);
  expect(() => grantFromInput({ ...base, amount: value })).toThrow(/financing/);
});

it('requires independent availability and rejects blended totals and mandatory borrowing', () => {
  const mixed = { ...base, mixedSource: true, opportunityType: 'government_grant' };
  expect(() => grantFromInput(mixed)).toThrow();
  expect(() => grantFromInput({ ...mixed, grantEvidence: 'This grant requires a loan.' })).toThrow();
  const separate = { ...mixed, grantEvidence: 'Applicants can apply for the grant separately.' };
  expect(() => grantFromInput({ ...separate, amount: '$100,000 in loans and grants' })).toThrow();
  expect(grantFromInput(separate).amount).toBe(NOT_STATED);
  expect(() => grantFromInput({ ...mixed, grantEvidence: 'No grant-only option.' })).toThrow();
  expect(grantFromInput({ ...separate, amount: '$100,000 combined' }).amount).toBe(NOT_STATED);
  const grant = grantFromInput({ ...separate, grantEvidence: separate.grantEvidence + ' A $5,000 grant is available.', amount: '$5,000 grant' });
  expect(grant.amount).toBe('$5,000 grant');
  expect(JSON.stringify(grant)).not.toContain('loan');
});

it.each(['100% forgivable loan after inspection', 'Fully forgivable loan if service is completed',
  'Loan forgiven in full upon completion', 'Loan with 100% forgiveness after inspection'])('retains %s', notes => {
  const grant = grantFromInput({ ...base, opportunityType: 'fully_forgivable_loan', notes });
  expect(grant.notes).toContain(notes);
  expect(grantFromInput({ ...grant }).notes).toBe(grant.notes);
});
it.each(['Up to 100% forgivable loan after inspection', 'Not fully forgivable loan if late',
  '50% forgivable loan after inspection', '100% forgivable loan', 'Grant and fully forgivable loan if eligible'])('excludes %s', notes => {
  expect(() => grantFromInput({ ...base, opportunityType: 'fully_forgivable_loan', notes })).toThrow();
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
  expect(q).toContain('grants youth mentoring Seattle');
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
