import { expect, it } from 'vitest';
import { requestedFundingInstruments, forgivenessCondition, fullyForgivable, fundingOfferKinds, fundingQueryKind, fundingSearchQuery, fundingTopic, hasFinancing, isFundingDiscoveryRequest, opportunityScope, ordinaryFinancing, separateGrant } from './funding-sources.js';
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


it('recognizes unqualified contract opportunities as procurement rather than broad funding', () => {
  expect(opportunityScope('Find contract opportunities')).toBe('bids');
  expect(fundingSearchQuery('Find contract opportunities', true)).toContain('official solicitation bid');
  expect(fundingSearchQuery('Find contract opportunities', true)).not.toContain('official grants or procurement');
  expect(opportunityScope('Find grants and contract opportunities')).toBe('both');
});


it('preserves procurement-only guidance for generic bid phrases and mixed requests', () => {
  for (const request of ['contract opportunities for veterans', 'janitorial bids Ohio']) {
    expect(opportunityScope(request)).toBe('bids');
    expect(fundingSearchQuery(request, true)).toContain('official solicitation bid');
  }
  expect(opportunityScope('Find fellowships and RFPs')).toBe('both');
  expect(opportunityScope('Find grants and janitorial bids Ohio')).toBe('both');
});
it('classifies independent forgivable-loan and procurement sections without confusing loan service RFPs', () => {
  const loan = 'Fully forgivable loan after inspection. Eligible businesses may apply by March 1, 2027.';
  const bid = 'Request for Proposals: transport services. Contract funding is available. Vendors must submit proposals by April 5, 2027.';
  expect(fundingOfferKinds(loan + ' ' + bid)).toEqual({ grant: false, procurement: true, forgivableLoan: true });
  expect(fundingOfferKinds(bid + ' ' + loan)).toEqual({ grant: false, procurement: true, forgivableLoan: true });
  expect(fundingOfferKinds('RFP for loan servicing software. Vendor applications due March 1, 2027.')).toEqual({ grant: false, procurement: true, forgivableLoan: false });
  expect(fundingOfferKinds(loan + ' Principal must be repaid monthly. ' + bid).forgivableLoan).toBe(false);
});

it('preserves grant and philanthropy requests separately from bids', () => {
  expect(opportunityScope('grants and city bids')).toBe('both');
  expect(opportunityScope('grants only, no contracts')).toBe('grants');
  expect(fundingSearchQuery('Family foundation grants', true)).toContain('philanthropic grant');
  expect(isFundingDiscoveryRequest('Find philanthropic opportunities')).toBe(true);
  expect(fundingSearchQuery('Compare software', false)).toBe('Compare software');
});

it('distinguishes grant-qualified RFPs from procurement purchases', () => {
  expect(opportunityScope('grant RFPs for housing')).toBe('grants');
  expect(fundingSearchQuery('grant RFPs for housing', true)).not.toContain('procurement');
  expect(opportunityScope('grant RFPs and construction bids')).toBe('both');
  expect(opportunityScope('grants and city bids')).toBe('both');
});

it.each(['grant', 'procurement', 'forgivable_loan'] as const)('saves a %s with its stated terms', async category => {
  const saved: Array<{ category?: string; amount: string }> = [];
  const tool = grantTools({ save: grant => { saved.push(grant); } })[0]!;
  await tool.execute({ ...base, category, amount: '$40,000', deadline: 'Rolling', eligibility: 'Eligible local organizations' });
  expect(saved).toEqual([expect.objectContaining({ category, amount: '$40,000' })]);
});

it.each(['Loan', 'microloan', 'Forgivable loan', 'loan guarantee', 'interest-free loan', 'line of credit',
  'credit facility', 'repayable advance', 'must be repaid', 'equity investment', 'venture capital',
  'commercial sponsorship', 'lo\u200ban', 'grant and loan bundle', 'no-interest loan', 'Grant requires borrowing.'])('counts %s as financing', value => {
  expect(hasFinancing(value)).toBe(true);
});

it.each(['This grant is not a loan', 'The award does not have to be repaid', 'Grant funds may not be used to repay loans',
  'Ineligible costs: refinancing existing debt', 'RFP for loan servicing software', 'Non-repayable grant'])('does not read %s as a financing offer', value => {
  expect(hasFinancing(value)).toBe(false);
});

it('requires explicit independent availability of a grant on a mixed source', () => {
  for (const text of ['Applicants can apply for the grant separately.', 'A stand-alone grant is offered.', 'Independent grants of $5,000 are available.'])
    expect(separateGrant(text), text).toBe(true);
  for (const text of ['This grant requires a loan.', 'This grant requires an interest-free loan.', 'No grant-only option.', 'Independent grants are not available; this is a loan.',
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
  'Loan with 100% forgiveness of interest after two years; principal must be repaid', 'Fully forgivable loan guarantee',
  'Full loan forgiveness is not available.', 'Loan forgiveness in full is no longer offered'])('does not accept %s', text => {
  expect(fullyForgivable(text)).toBe(false);
});

it('takes the forgiveness condition from the forgiveness clause only', () => {
  expect(forgivenessCondition('Applications open after June 1. Fully forgivable loan if five jobs are retained.')).toBe('five jobs are retained');
  expect(forgivenessCondition('Applications open after June 1. Fully forgivable loan.')).toBeUndefined();
  expect(forgivenessCondition('Loan may be forgiven after five years')).toBeUndefined();
});

it('drops only financing that is settled without reading the page', () => {
  for (const text of ['Loan at 4% interest, repayable over five years', 'Small business microloan program', 'Up to 50% forgivable loan', 'Business line of credit'])
    expect(ordinaryFinancing(text), text).toBe(true);
  expect(ordinaryFinancing('This grant requires a loan. Grant award: $50,000.')).toBe(true);
  expect(ordinaryFinancing('A grant-only application is available, but the grant requires an interest-free loan')).toBe(true);
  for (const text of ['Community Service Loan Program', 'RFP for a loan management system', 'Grants and loans for housing', 'Fully forgivable loan after inspection', 'Youth grants'])
    expect(ordinaryFinancing(text), text).toBe(false);
});

it('saves the type the verifier assigns and no longer needs a label in notes', () => {
  const notes = 'x'.repeat(761) + ' Fully forgivable loan after inspection';
  expect(notes).toHaveLength(800);
  const grant = grantFromInput({ ...base, category: 'forgivable_loan', notes, forgiveness: 'Forgiven in full after inspection' });
  expect(grant.category).toBe('forgivable_loan');
  expect(grant.notes.endsWith('Fully forgivable loan after inspection')).toBe(true);
  expect(grantFromInput({ ...grant })).toMatchObject({ category: 'forgivable_loan', notes: grant.notes });
});

it('omits settled ordinary loans but keeps mixed, ambiguous and procurement sources for verification', async () => {
  const records = ['Loan at 5% interest, repayable', 'Grants and loans', 'Business grants', 'RFP for a loan management system'].map((title, i) =>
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
  expect(fundingTopic('Find grants and include deadlines for nonprofit housing projects in Seattle')).toBe('grants for nonprofit housing projects in Seattle');
});

it('never sends the original text when sanitizing leaves no topic', () => {
  const signed = 'https://user:secret@portal.example.org/file?sig=abc123';
  const q = fundingSearchQuery(signed, true);
  expect(q).not.toContain('secret');
  expect(q).not.toContain('portal.example.org');
  expect(q).toMatch(/^official grant program eligibility/);
  expect(fundingSearchQuery('my email is a@b.org', true)).not.toContain('a@b.org');
});

it('removes complete labeled phone and account numbers before public searches', () => {
  const phone = fundingSearchQuery('Find grants for youth mentoring. My phone number is 4155550123', true);
  expect(phone).toMatch(/^grants for youth mentoring.? official grant/);
  expect(phone).not.toContain('4155550123');

  const account = fundingSearchQuery('Find grants for nonprofit housing. Our account number is 1234 5678 9012 3456', true);
  expect(account).toMatch(/^grants for nonprofit housing.? official grant/);
  expect(account).not.toMatch(/1234|5678|9012|3456/);
});

it('preserves phone and email topics while removing explicit contact fields', () => {
  for (const topic of ['phone system upgrades', 'email marketing', 'mobile phone services']) {
    expect(fundingSearchQuery(`Find grants for ${topic}`, true)).toMatch(`grants for ${topic} official grant`);
  }
  for (const contact of ['my email is person@example.org', 'email: person@example.org', 'phone: 4155550123', 'password:privatevalue', 'our password is privatevalue']) {
    expect(fundingTopic(`Find grants for phone system upgrades. ${contact}`)).toMatch(/^grants for phone system upgrades\.?$/);
  }
});

it('keeps a bid-only search on procurement guidance when grants are excluded', () => {
  expect(fundingQueryKind('city bids, no grants')).toBe('procurement');
  expect(fundingSearchQuery('Find city bids, no grants', true)).toContain('official solicitation bid opportunity');
  expect(fundingSearchQuery('Find city bids, no grants', true)).not.toContain('grant program eligibility');
});

it('checks hard exclusions even for open notices and isolates the independent award', async () => {
  const tool = grantTools({save() {}}).find(t=>t.name==='review_funding_terms')!;
  const source = {url:'https://example.org/notice',edition:'current',status:'open'};
  for(const reason of [{area:'outside region'}, {qualification:'missing required certification'}])
    await expect(tool.execute({sources:[{...source,...reason}]})).resolves.toMatchObject({checks:{disqualified:true}});
  await expect(tool.execute({sources:[{...source,terms:'Independent grant of $3,700 alongside a loan.'}]}))
    .resolves.toMatchObject({checks:{independentGrantDollars:3700}});
  for (const terms of ['Independent grant of $5 million. Loan also available.', 'Independent grant of $5,000 to $10,000. Loan also available.', 'Independent grant of up to $5,000. Loan also available.']) {
    const review = await tool.execute({sources:[{...source,terms}]}) as {checks:Record<string,unknown>; recommendationTerms?:unknown};
    expect(review.checks.independentGrantDollars, terms).toBeUndefined();
    expect(review.recommendationTerms, terms).toBeUndefined();
  }
});

it('keeps borrowing and combined amounts out of mixed recommendations', async () => {
  const tool = grantTools({save() {}}).find(t=>t.name==='review_funding_terms')!;
  const review = (terms:string) => tool.execute({sources:[{url:'https://example.org/notice',edition:'current',terms}]});
  await expect(review('Independent grant of $6,100. Loan also available. Combined $35,000.'))
    .resolves.toMatchObject({recommendationTerms:{instrument:'grant',amount:6100}});
  await expect(review('Fully forgivable loan if six positions are maintained'))
    .resolves.toMatchObject({recommendationTerms:{instrument:'fully forgivable loan',condition:'six positions maintained'}});
  await expect(review('Applications open after June 1. Fully forgivable loan if five jobs are retained.'))
    .resolves.toMatchObject({recommendationTerms:{instrument:'fully forgivable loan',condition:'five jobs retained'}});
  await expect(review('Applications open after June 1. Fully forgivable loan.')).resolves.toMatchObject({recommendationTerms:undefined});
  await expect(review('Grant requires borrowing.')).resolves.toMatchObject({recommendationTerms:undefined});
});

it('does not treat an affirmative area statement as a geographic exclusion', async () => {
  const tool = grantTools({save() {}}).find(t=>t.name==='review_funding_terms')!;
  for (const area of ['Applicants outside California are eligible', 'There are no ineligible regions']) {
    const review = await tool.execute({sources:[{url:'https://example.org/notice',edition:'current',status:'open',area}]}) as {checks:Record<string,unknown>};
    expect(review.checks.geographicExclusion, area).toBeUndefined();
    expect(review.checks.disqualified, area).toBeUndefined();
  }
});

it('settles review findings on financing, forgiveness and query handling', () => {
  // Explicitly unavailable full forgiveness.
  expect(fullyForgivable('Full loan forgiveness is not available.')).toBe(false);
  // Repayment only when the condition fails keeps full forgiveness.
  expect(fullyForgivable('Fully forgivable loan after inspection. Principal must be repaid if inspection fails.')).toBe(true);
  expect(fullyForgivable('Fully forgivable loan. Principal must be repaid in monthly installments.')).toBe(false);
  // Percentages in the condition, not in the forgiveness share.
  expect(fullyForgivable('Fully forgivable loan if 50% of workers are retained.')).toBe(true);
  expect(fullyForgivable('Loan is fully forgivable; forgiveness of 50% applies in year one.')).toBe(false);
  // The condition attached to forgiveness, not a timing clause.
  expect(forgivenessCondition('Applications open after June 1 and offer a fully forgivable loan if five jobs are retained.')).toBe('five jobs are retained');
  expect(forgivenessCondition('Upon completion of five years of service, the loan is forgiven in full.')).toBe('completion of five years of service');
  // Stateless and clause-scoped financing detection.
  expect([1, 2, 3, 4].map(() => hasFinancing('Non-repayable grant'))).toEqual([false, false, false, false]);
  expect(hasFinancing('Loan at 5% interest. Grant funds may not be used to repay debt.')).toBe(true);
  expect(hasFinancing('Loan at 5% interest. Proceeds may not be used to repay existing loans.')).toBe(true);
  expect(hasFinancing('This grant is not a loan.')).toBe(false);
  // Philanthropic requests that also name bids get both channels.
  expect(fundingQueryKind('Find philanthropic opportunities and city bids')).toBe('grant');
  expect(fundingSearchQuery('Find philanthropic opportunities and city bids', true, { siteExclusions: false })).toContain('official grants or procurement opportunities');
  // Contact fields need contact context.
  expect(fundingTopic('Find grants for phone system upgrades')).toBe('grants for phone system upgrades');
  expect(fundingTopic('Find grants for email marketing training')).toBe('grants for email marketing training');
  expect(fundingTopic('Find housing grants, my phone is 555-123-4567')).not.toMatch(/555|phone/);
});

it('scans a private-value label with no number without hanging', () => {
  const started = Date.now();
  expect(fundingTopic('Find grants for mobile health clinics')).toBe('grants for mobile health clinics');
  expect(fundingTopic('Find grants for mobile clinics; account number 12345678 and mobile 555 123 4567')).not.toMatch(/\d/);
  expect(Date.now() - started).toBeLessThan(500);
});

it('recognizes only an actual grant component as a mixed program', () => {
  expect(fullyForgivable('Fully forgivable loan if the city grants occupancy approval.')).toBe(true);
  expect(forgivenessCondition('Fully forgivable loan if the city grants occupancy approval.')).toBe('the city grants occupancy approval');
  expect(fullyForgivable('Fully forgivable loan after inspection. No grants are offered.')).toBe(true);
  expect(fullyForgivable('Grant and loan. Fully forgivable loan after inspection.')).toBe(false);
});

it('treats a waived prerequisite as met', async () => {
  const tool = grantTools({save() {}}).find(t=>t.name==='review_funding_terms')!;
  for (const qualification of ['No invitation required', 'No invitation is needed']) {
    const review = await tool.execute({sources:[{url:'https://example.org/notice',edition:'current',status:'open',qualification}]}) as {checks:Record<string,unknown>};
    expect(review.checks.prerequisiteMissing, qualification).toBeUndefined();
    expect(review.checks.disqualified, qualification).toBeUndefined();
  }
  const missing = await tool.execute({sources:[{url:'https://example.org/notice',edition:'current',status:'open',qualification:'No invitation received'}]}) as {checks:Record<string,unknown>};
  expect(missing.checks.prerequisiteMissing).toBe(true);
});

it('settles the third review round on forgiveness, identifiers and areas', async () => {
  expect(fullyForgivable('This loan cannot be forgiven in full.')).toBe(false);
  expect(fullyForgivable('Fully forgivable loan after inspection. Principal must be repaid in monthly installments, and penalties apply if inspection fails.')).toBe(false);
  expect(fullyForgivable('Fully forgivable loan after inspection. If inspection fails, the principal must be repaid.')).toBe(true);
  expect(fundingTopic('Find grants for clinics; my SSN is 123-45-6789')).not.toMatch(/\d/);
  expect(fundingTopic('Find grants for clinics, social security number 123-45-6789')).not.toMatch(/\d/);
  const tool = grantTools({save() {}}).find(t=>t.name==='review_funding_terms')!;
  const review = await tool.execute({sources:[{url:'https://example.org/notice',edition:'current',status:'open',
    area:'This applicant is outside California and cannot apply; California nonprofits are eligible.'}]}) as {checks:Record<string,unknown>};
  expect(review.checks).toMatchObject({ geographicExclusion: true, disqualified: true });
});

it('settles the #162 review round on clauses and grant nouns', async () => {
  expect(fullyForgivable('Fully forgivable loan after inspection, bundled with state grants.')).toBe(false);
  expect(fullyForgivable('Fully forgivable loan after inspection. Principal must be repaid if residency and employment requirements are not met.')).toBe(true);
  expect(fullyForgivable('Fully forgivable loan if the city grants occupancy approval.')).toBe(true);
  const tool = grantTools({save() {}}).find(t=>t.name==='review_funding_terms')!;
  const checks = async (extra: Record<string, unknown>) => ((await tool.execute({sources:[{url:'https://example.org/notice',edition:'current',status:'open',...extra}]})) as {checks:Record<string,unknown>}).checks;
  expect(await checks({qualification:'No invitation required, but applicant is missing required certification.'})).toMatchObject({ prerequisiteMissing: true, disqualified: true });
  const inside = await checks({area:'Applicants inside and outside California, including nonprofits, are eligible.'});
  expect(inside.geographicExclusion).toBeUndefined();
  expect(inside.disqualified).toBeUndefined();
});

it('settles the second #162 review round', async () => {
  // Conditions stay inside their sentence; obligations elsewhere still count.
  expect(fullyForgivable('Fully forgivable loan after inspection. If inspection fails, penalties apply. The principal must be repaid in monthly installments.')).toBe(false);
  expect(fullyForgivable('Fully forgivable loan after inspection. If inspection fails penalties apply. Principal must be repaid in monthly installments.')).toBe(false);
  expect(fullyForgivable('Fully forgivable loan after inspection. If inspection fails, the principal and interest must be repaid.')).toBe(true);
  expect(fullyForgivable('Fully forgivable loan after inspection. Upon default, the principal must be repaid.')).toBe(true);
  expect(fullyForgivable('Fully forgivable loan after inspection. Principal must be repaid if residency and employment requirements are not met.')).toBe(true);
  expect(fullyForgivable('Loan with 0% interest, no monthly payments, forgiven in full after five years.')).toBe(true);
  expect(fullyForgivable('This loan can’t be forgiven in full.')).toBe(false);
  // Conditional grant offers and grant nouns remain grants.
  expect(fullyForgivable('No grants are offered without a matching loan. Fully forgivable loan after inspection.')).toBe(false);
  expect(fullyForgivable('Fully forgivable loan after inspection. State grants are also available.')).toBe(false);
  expect(fullyForgivable('Fully forgivable loan after inspection. Grant approval letters are required.')).toBe(false);
  // Labeled SSNs in any common form.
  for (const ssn of ['my SSN number is 123456789', 'SSN #123456789', 'SSN # 123 45 6789'])
    expect(fundingTopic(`Find grants for clinics, ${ssn}`), ssn).not.toMatch(/\d/);
  const tool = grantTools({save() {}}).find(t=>t.name==='review_funding_terms')!;
  const checks = async (extra: Record<string, unknown>) => ((await tool.execute({sources:[{url:'https://example.org/notice',edition:'current',status:'open',...extra}]})) as {checks:Record<string,unknown>}).checks;
  for (const area of ['Nonprofits outside California, including those in Nevada, are eligible', 'Applicants outside the U.S. are eligible'])
    expect((await checks({ area })).geographicExclusion, area).toBeUndefined();
  for (const qualification of ['No invitation required; missing required certification', 'No invitation received and transcripts not required'])
    expect((await checks({ qualification })).prerequisiteMissing, qualification).toBe(true);
});

it('settles the third #162 review round', async () => {
  expect(fullyForgivable('Full loan forgiveness is available after inspection, but not guaranteed.')).toBe(false);
  expect(fullyForgivable('Fully forgivable loan after inspection. Grants are not offered independently of the loan.')).toBe(false);
  expect(fullyForgivable('Fully forgivable loan after inspection. It cannot be forgiven in full if inspection fails.')).toBe(true);
  expect(fullyForgivable('Fully forgivable loan after inspection. If inspection fails, it cannot be forgiven.')).toBe(true);
  expect(fullyForgivable('Fully forgivable loan after inspection. Principal must be repaid if residency, income, and employment requirements are not met.')).toBe(true);
  expect(fullyForgivable('Fully forgivable loan after inspection. Principal must be repaid in monthly installments, and penalties apply if inspection fails.')).toBe(false);
  expect(fullyForgivable('Fully forgivable loan after inspection. If inspection fails, penalties apply, and the principal must be repaid monthly.')).toBe(false);
  for (const verb of ['a building permit', 'final approval', 'zoning approval', 'certification'])
    expect(fullyForgivable(`Fully forgivable loan if the city grants ${verb}.`), verb).toBe(true);
  expect(fullyForgivable('Fully forgivable loan after inspection. State grants are also available.')).toBe(false);
  const tool = grantTools({save() {}}).find(t=>t.name==='review_funding_terms')!;
  const checks = async (extra: Record<string, unknown>) => ((await tool.execute({sources:[{url:'https://example.org/notice',edition:'current',status:'open',...extra}]})) as {checks:Record<string,unknown>}).checks;
  expect((await checks({ area: 'Applicants outside California but inside Nevada are eligible.' })).geographicExclusion).toBeUndefined();
  expect((await checks({ area: 'Applicants outside California cannot apply, and California residents are eligible' })).geographicExclusion).toBe(true);
  expect((await checks({ qualification: 'No invitation required, and applicant is missing required certification.' })).prerequisiteMissing).toBe(true);
});

it('settles the fourth #162 review round', async () => {
  expect(fullyForgivable('Fully forgivable loan after inspection. Borrowers must repay the principal if inspection fails.')).toBe(true);
  expect(fullyForgivable('Fully forgivable loan after inspection. Borrowers must repay the principal in monthly installments.')).toBe(false);
  expect(fullyForgivable('Full loan forgiveness is available, but not guaranteed.')).toBe(false);
  const tool = grantTools({save() {}}).find(t=>t.name==='review_funding_terms')!;
  const checks = async (area: string) => ((await tool.execute({sources:[{url:'https://example.org/notice',edition:'current',status:'open',area}]})) as {checks:Record<string,unknown>}).checks;
  expect((await checks('Not open to applicants outside the US. Nonprofits in California are eligible.')).geographicExclusion).toBe(true);
  expect((await checks('Applicants outside the U.S. are eligible')).geographicExclusion).toBeUndefined();
});

it('settles the fifth #162 review round', async () => {
  expect(fullyForgivable('Fully forgivable loan after inspection. The principal must be repaid on default.')).toBe(true);
  expect(fullyForgivable('Fully forgivable loan after inspection. The principal is repayable if inspection fails.')).toBe(true);
  expect(fullyForgivable('Fully forgivable loan after inspection. The principal is not forgiven if inspection fails.')).toBe(true);
  expect(fullyForgivable('Fully forgivable loan after inspection. The principal must be repaid upon sale.')).toBe(true);
  expect(fullyForgivable('Fully forgivable loan after inspection. The principal must be repaid unless requirements are met.')).toBe(true);
  expect(fullyForgivable('Fully forgivable loan after inspection. It will not be forgiven unless inspection fails.')).toBe(false);
  expect(fullyForgivable('This loan will not be forgiven in full if inspection fails.')).toBe(false);
  expect(fullyForgivable('Fully forgivable loan after inspection. The state grants require approval.')).toBe(false);
  expect(fullyForgivable('Fully forgivable loan if the city grants a building permit.')).toBe(true);
  for (const ssn of ['my SSN is: 123456789', 'SSN is #123456789'])
    expect(fundingTopic(`Find grants for clinics, ${ssn}`), ssn).not.toMatch(/\d/);
  const tool = grantTools({save() {}}).find(t=>t.name==='review_funding_terms')!;
  const area = async (value: string) => ((await tool.execute({sources:[{url:'https://example.org/notice',edition:'current',status:'open',area:value}]})) as {checks:Record<string,unknown>}).checks.geographicExclusion;
  for (const eligible of ['Applicants outside California, but inside Nevada, are eligible', 'Applicants outside California, Oregon, and Nevada are eligible',
    'Applicants outside Calif. are eligible', 'Applicants in St. Louis and outside Missouri are eligible', 'Applicants outside California are eligible',
    'There are no ineligible regions', 'Applicants outside the U.S. are eligible', 'Applicants outside California but inside Nevada are eligible.'])
    expect(await area(eligible), eligible).toBeUndefined();
  for (const excluded of ['outside region', 'Not open to applicants outside the US. Nonprofits in California are eligible.',
    'Applicants outside California cannot apply, and California residents are eligible', 'This applicant is outside California and cannot apply; California nonprofits are eligible.'])
    expect(await area(excluded), excluded).toBe(true);
});

it.each(['123-45-6789', '123 45 6789', '123456789', '123–45–6789', '123.45.6789', 'my SSN is 123–45–6789'])(
  'removes an unlabeled SSN-like identifier (%s) before public funding search', async identifier => {
    const request = `Find grants for clinics, ${identifier}`;
    expect(fundingTopic(request)).toBe('grants for clinics');
    expect(fundingSearchQuery(request, true)).toContain('grants for clinics official grant');
    let outgoing = '';
    const tool = webSearchTool({ apiKey: 'fixture', fetch: async (url) => {
      outgoing = new URL(String(url)).searchParams.get('q') ?? '';
      return Response.json({ web: { results: [] } });
    } });
    await tool.execute({ query: request });
    expect(outgoing).not.toContain(identifier);
    expect(outgoing).not.toMatch(/123|6789/);
  },
);

it('keeps ordinary funding amounts and dates, and does not alter non-funding search', () => {
  const request = 'Find grants for clinics up to $50,000 in 2027';
  expect(fundingTopic(request)).toBe('grants for clinics up to $50 000 in 2027');
  expect(fundingSearchQuery('Find product 123456789', false)).toBe('Find product 123456789');
});

it('classifies separate coordinated grant and RFP requests as both', () => {
  expect(opportunityScope('Find grants and school transport RFPs')).toBe('both');
  expect(opportunityScope('Find school transport RFPs and grants')).toBe('both');
  expect(opportunityScope('Find grant RFPs for housing')).toBe('grants');
});

it.each(['in a lump sum', 'in full with interest', 'in equal monthly installments over five years'])(
  'accepts repayment %s only if forgiveness conditions fail', modifier => {
    const text = `Fully forgivable loan after inspection. The principal must be repaid ${modifier} if inspection fails.`;
    expect(fullyForgivable(text)).toBe(true);
    expect(ordinaryFinancing(text)).toBe(false);
    expect(forgivenessCondition(text)).toBe('inspection');
    const unconditional = `Fully forgivable loan after inspection. The principal must be repaid ${modifier} and penalties apply if inspection fails.`;
    expect(fullyForgivable(unconditional)).toBe(false);
    expect(ordinaryFinancing(unconditional)).toBe(true);
  },
);

it.each([
  ['Applicants outside California are not eligible.', true],
  ['Applicants outside California can’t apply.', true],
  ['No geographic restrictions for applicants outside California', false],
  ['Applicants outside California are not excluded and are eligible', false],
  ['Applicants outside California are not excluded', false],
  ['No regions are excluded', false],
  ['No geographic restrictions for applicants outside California; applicants outside Nevada are not eligible.', true],
  ['Applicants outside California are not excluded, but applicants outside Nevada are barred.', true],
  ['No geographic restrictions for schools; outside region', true],
] as const)('reviews geographic eligibility without losing independent clauses: %s', async (area, excluded) => {
  const tool = grantTools({ save() {} }).find(t => t.name === 'review_funding_terms')!;
  const result = await tool.execute({ sources: [{ url: 'https://example.org/notice', edition: 'current', status: 'open', area }] }) as { checks: Record<string, unknown> };
  expect(result.checks.geographicExclusion).toBe(excluded ? true : undefined);
  // A source criterion may exclude a class without proving that the actual
  // applicant belongs to it. Preserve the criterion assertion and require an
  // applicant-specific observation before treating it as disqualifying.
  const applicantFinding = excluded && (/\b(?:this\s+)?applicant\s+is\s+outside\b/i.test(area) || /(?:^|;\s*)outside region\b/i.test(area));
  expect(result.checks.disqualified).toBe(applicantFinding ? true : undefined);
  expect(result.checks.geographicEligibility).toBe(excluded ? (applicantFinding ? false : null) : undefined);
});

it('returns the full-forgiveness instrument and condition through the funding review tool', async () => {
  const tool = grantTools({ save() {} }).find(t => t.name === 'review_funding_terms')!;
  const terms = 'Fully forgivable loan after inspection. The principal must be repaid in a lump sum if inspection fails.';
  await expect(tool.execute({ sources: [{ url: 'https://example.org/notice', edition: 'current', status: 'open', terms }] }))
    .resolves.toMatchObject({ checks: { fullForgiveness: true, instrument: 'fully forgivable loan', forgivenessCondition: 'inspection' } });
});

it('keeps each grant-qualified solicitation in grant scope', () => {
  const request = 'Find grant RFPs and grant solicitations for schools';
  expect(opportunityScope(request)).toBe('grants');
  expect(fundingSearchQuery(request, true)).not.toContain('procurement');
  expect(opportunityScope('Find grant RFPs and school transport RFPs')).toBe('both');
  expect(opportunityScope('Find RFPs for grants for schools')).toBe('grants');
});

it.each([
  'Borrowers must repay principal and interest if inspection fails.',
  'The principal must be repaid in a lump sum if inspection fails.',
  'If inspection fails, the principal and interest must be repaid.',
])('keeps repayment exclusively triggered by failure: %s', repayment => {
  const text = 'Fully forgivable loan after inspection. ' + repayment;
  expect(fullyForgivable(text)).toBe(true);
  expect(ordinaryFinancing(text)).toBe(false);
});

it.each([
  'The principal must be repaid if inspection does not fail.',
  'If inspection does not fail, the principal must be repaid.',
  'The principal must be repaid on June 1, and failure to pass inspection incurs a penalty.',
  'The principal must be repaid upon June 1, and the applicant’s failure to pass inspection incurs a penalty.',
  'The principal must be repaid if inspection passes or fails.',
  'The principal must be repaid in full and penalties apply if inspection fails.',
])('preserves repayment not confined to failure: %s', repayment => {
  const text = 'Fully forgivable loan after inspection. ' + repayment;
  expect(fullyForgivable(text)).toBe(false);
  expect(ordinaryFinancing(text)).toBe(true);
});

it.each([
  ['No geographic limits for applicants outside California', false],
  ['No states are excluded', false],
  ['Applicants outside California will not be excluded', false],
  ['No applicants from Nevada are excluded', false],
  ['No regions are excluded except those outside California.', true],
  ['No applicants from Nevada are excluded; applicants outside California are barred.', true],
] as const)('keeps geographic waiver exceptions and independent exclusions: %s', async (area, excluded) => {
  const tool = grantTools({ save() {} }).find(t => t.name === 'review_funding_terms')!;
  const result = await tool.execute({ sources: [{ url: 'https://example.org/notice', edition: 'current', status: 'open', area }] }) as { checks: Record<string, unknown> };
  expect(result.checks.geographicExclusion).toBe(excluded ? true : undefined);
  // A source criterion may exclude a class without proving that the actual
  // applicant belongs to it. Preserve the criterion assertion and require an
  // applicant-specific observation before treating it as disqualifying.
  const applicantFinding = excluded && (/\b(?:this\s+)?applicant\s+is\s+outside\b/i.test(area) || /(?:^|;\s*)outside region\b/i.test(area));
  expect(result.checks.disqualified).toBe(applicantFinding ? true : undefined);
  expect(result.checks.geographicEligibility).toBe(excluded ? (applicantFinding ? false : null) : undefined);
});

it.each([
  'If residency, income, and employment requirements are not met, the principal must be repaid.',
  'If residency, income, or employment requirements are not satisfied, borrowers must repay principal and interest.',
  'When income and employment requirements are not met, the loan must be repaid.',
  'Upon default, sale, or transfer, the principal must be repaid.',
])('recognizes a leading failure condition containing a coordinated list: %s', repayment => {
  const text = 'Fully forgivable loan after inspection. ' + repayment;
  expect(fullyForgivable(text)).toBe(true);
  expect(ordinaryFinancing(text)).toBe(false);
});

it.each([
  'If inspection fails, penalties apply, the principal must be repaid.',
  'If inspection fails, penalties apply, and the principal must be repaid.',
  'If inspection succeeds, other benefits end, the principal must be repaid.',
  'Upon default, penalties apply, the principal must be repaid.',
])('does not borrow a leading failure from an independent statement: %s', repayment => {
  const text = 'Fully forgivable loan after inspection. ' + repayment;
  expect(fullyForgivable(text)).toBe(false);
});

it('classifies purchasing grant services separately from an awarded grant', () => {
  expect(isFundingDiscoveryRequest('Find city consulting bids')).toBe(true);
  expect(opportunityScope('Find city consulting bids')).toBe('bids');
  expect(opportunityScope('Find RFPs for grant management services')).toBe('bids');
  expect(opportunityScope('Find solicitations for grant-writing services')).toBe('bids');
  expect(opportunityScope('Find grant RFPs and RFPs for grant management services')).toBe('both');
  expect(opportunityScope('Find RFPs for grants for schools')).toBe('grants');
});

it.each([
  ['No applicants from California may apply and residents of Nevada are excluded.', true],
  ['No applicants from California and Nevada are excluded.', false],
  ['No applicants from California, Nevada, or Oregon are excluded.', false],
  ['No applicants from California are excluded, but residents of Nevada are excluded.', true],
  ['No applicants outside California are excluded.', false],
  ['No applicants from California may apply and residents of Nevada are eligible.', true],
] as const)('keeps waiver and exclusion predicates separate: %s', async (area, excluded) => {
  const tool = grantTools({ save() {} }).find(t => t.name === 'review_funding_terms')!;
  const result = await tool.execute({ sources: [{ url: 'https://example.org/notice', edition: 'current', status: 'open', area }] }) as { checks: Record<string, unknown> };
  expect(result.checks.geographicExclusion).toBe(excluded ? true : undefined);
  // A source criterion may exclude a class without proving that the actual
  // applicant belongs to it. Preserve the criterion assertion and require an
  // applicant-specific observation before treating it as disqualifying.
  const applicantFinding = excluded && (/\b(?:this\s+)?applicant\s+is\s+outside\b/i.test(area) || /(?:^|;\s*)outside region\b/i.test(area));
  expect(result.checks.disqualified).toBe(applicantFinding ? true : undefined);
  expect(result.checks.geographicEligibility).toBe(excluded ? (applicantFinding ? false : null) : undefined);
});

it.each([
  'No grants are offered to applicants without a matching loan.',
  'No grants are available until the loan closes.',
])('conditional grant package cannot be reclassified as standalone forgiveness: %s', denial => {
  const text = 'Fully forgivable loan after inspection. ' + denial;
  expect(fullyForgivable(text)).toBe(false);
});

it('unconditional issuer grant denial does not make a standalone loan a package', () => {
  expect(fullyForgivable('Fully forgivable loan after inspection. We do not offer grants.')).toBe(true);
});

it('each repayment alternative must depend on failure rather than ordinary maturity', () => {
  expect(fullyForgivable('Fully forgivable loan after inspection. The principal is due if inspection fails or at maturity.')).toBe(false);
});

it.each([
  ['No applicants from Nevada may apply and applicants from Oregon are excluded', true],
  ['Applicants outside California do not qualify', true],
  ['Applicants outside California will not be eligible', true],
  ['Applicants outside California are unable to apply', true],
  ['Applicant is outside the eligible area', true],
  // Being outside a named state is an observation; the stated criterion is not exclusive.
  ['This applicant is outside California. California residents may apply', false],
  ['Applicants outside the U.S. are eligible', false],
] as const)('keeps eligibility negation and bare locations scoped independently: %s', async (area, excluded) => {
  const tool = grantTools({ save() {} }).find(t => t.name === 'review_funding_terms')!;
  const result = await tool.execute({ sources: [{ url: 'https://example.org/notice', edition: 'current', status: 'open', area }] }) as { checks: Record<string, unknown> };
  expect(result.checks.geographicExclusion).toBe(excluded ? true : undefined);
  // A source criterion may exclude a class without proving that the actual
  // applicant belongs to it. Preserve the criterion assertion and require an
  // applicant-specific observation before treating it as disqualifying.
  const applicantFinding = excluded && (/\b(?:this\s+)?applicant\s+is\s+outside\b/i.test(area) || /(?:^|;\s*)outside region\b/i.test(area));
  expect(result.checks.disqualified).toBe(applicantFinding ? true : undefined);
  expect(result.checks.geographicEligibility).toBe(excluded ? (applicantFinding ? false : null) : undefined);
});

it('recognizes qualified grant solicitations and grant service procurement separately', () => {
  expect(opportunityScope('Find RFPs for school grants')).toBe('grants');
  expect(opportunityScope('RFP for grants management services')).toBe('bids');
});

it.each(['No applicants from Québec are excluded.', 'No applicants from Côte d’Ivoire are excluded.'])(
  'recognizes a geographic waiver for a Unicode place name: %s', async area => {
    const tool = grantTools({ save() {} }).find(t => t.name === 'review_funding_terms')!;
    const result = await tool.execute({ sources: [{ url: 'https://example.org/notice', edition: 'current', status: 'open', area }] }) as { checks: Record<string, unknown> };
    expect(result.checks.geographicExclusion).toBeUndefined();
    expect(result.checks.disqualified).toBeUndefined();
  },
);

it('preserves a percentage within a failure-dependent repayment subject', () => {
  const text = 'Fully forgivable loan after inspection. If inspection fails, 100% of the principal must be repaid.';
  expect(fullyForgivable(text)).toBe(true);
  expect(ordinaryFinancing(text)).toBe(false);
});

it.each([
  ['No grants are offered without a matching loan.', false],
  ['Grants are not available until a matching loan closes.', false],
  ['We do not award grants without accepting a companion loan.', false],
  ['No grants are offered separately.', false],
  ['No grants are available.', true],
  ['Grants are unavailable.', true],
  ['We cannot offer grants.', true],
  ['We do not offer grants, funding, or awards.', true],
] as const)('classifies grant-component denials consistently: %s', (statement, standalone) => {
  expect(fullyForgivable('Fully forgivable loan after inspection. ' + statement)).toBe(standalone);
});

it.each([
  ['The principal is due if inspection fails or borrower defaults.', true],
  ['The principal must be repaid if residency or income requirements are not met.', true],
  ['The principal is due if inspection fails or five years elapse.', false],
  ['The principal is due if inspection fails or when the loan matures.', false],
  ['The principal is due if inspection fails or if the borrower maintains employment.', false],
  ['The principal is due if inspection fails and borrowers retain employment.', true],
  ['If inspection fails, $10,000 of the principal must be repaid.', true],
] as const)('checks repayment conditions across conjunctions and subject modifiers: %s', (statement, forgiven) => {
  expect(fullyForgivable('Fully forgivable loan after inspection. ' + statement)).toBe(forgiven);
});

it.each([
  ['No applicants from Québec and Côte d’Ivoire are excluded.', false],
  ['Applicants outside St. Louis are eligible.', false],
  ['Applicants outside California and residents of Nevada may apply.', false],
  ['Applicant is outside California and residents of Nevada may apply.', false],
  ['Applicants outside California are not eligible, and residents of Nevada may apply.', true],
  ['Applicants outside the U.S. may apply.', false],
  ['Applicant is outside the U.S. Residents in California may apply.', false],
  ['No applicants from Québec may apply and residents of Nevada are excluded.', true],
  ['No applicants from Québec are excluded. This applicant is outside California.', false],
] as const)('keeps shared and independent geographic predicates correct: %s', async (area, excluded) => {
  const tool = grantTools({ save() {} }).find(t => t.name === 'review_funding_terms')!;
  const result = await tool.execute({ sources: [{ url: 'https://example.org/notice', edition: 'current', status: 'open', area }] }) as { checks: Record<string, unknown> };
  expect(result.checks.geographicExclusion).toBe(excluded ? true : undefined);
  // A source criterion may exclude a class without proving that the actual
  // applicant belongs to it. Preserve the criterion assertion and require an
  // applicant-specific observation before treating it as disqualifying.
  const applicantFinding = excluded && (/\b(?:this\s+)?applicant\s+is\s+outside\b/i.test(area) || /(?:^|;\s*)outside region\b/i.test(area));
  expect(result.checks.disqualified).toBe(applicantFinding ? true : undefined);
  expect(result.checks.geographicEligibility).toBe(excluded ? (applicantFinding ? false : null) : undefined);
});

it.each([
  'Check the state of my eBay bids',
  'Track my school auction bids',
  'Check county and auction bids',
  'Review the state of our game bids',
  'Track eBay bids for collectibles',
  'Check my bids for a game on eBay',
])('does not treat an auction or game as procurement discovery: %s', request => {
  expect(isFundingDiscoveryRequest(request)).toBe(false);
  expect(fundingSearchQuery(request, false)).toBe(request);
});

it.each(['Find city consulting bids', 'Find county translation service bids', 'Find school district transportation bids', 'Find city consulting bids and review my eBay bids'])(
  'preserves qualified procurement bids with modifiers: %s', request => {
    expect(isFundingDiscoveryRequest(request)).toBe(true);
    expect(opportunityScope(request)).toBe('bids');
  },
);

it.each(['Find school sports equipment bids', 'Find school card access system bids', 'Find city sports facility bids'])('preserves institutional equipment procurement: %s', request => {
  expect(isFundingDiscoveryRequest(request)).toBe(true);
  expect(opportunityScope(request)).toBe('bids');
});
it('includes explicitly requested forgivable loans in mixed procurement scope', () => {
  expect(opportunityScope('Find fully forgivable loans and city consulting bids')).toBe('both');
});
it.each([
  ['Grants are not available if the borrower declines a loan.', false],
  ['Grants are not available if the applicant declines borrowing.', false],
  ['It will not be forgiven if inspection fails, and the principal remains due at maturity.', false],
  ['It will not be forgiven if inspection fails, and any outstanding principal remains due at maturity.', false],
  ['If inspection fails the principal must be repaid.', true],
  ['If inspection fails borrowers must repay the principal.', true],
  ['If inspection passes the principal must be repaid.', false],
])('checks conditional funding and independent obligations: %s', (statement, expected) => {
  expect(fullyForgivable('Fully forgivable loan after inspection. ' + statement)).toBe(expected);
});
it.each([
  ['Applicants outside California are also eligible.', false, false],
  ['No regions excluded', false, false],
  ['None of the regions are excluded', false, false],
  ['California residents are eligible. Applicants outside California cannot apply', true, false],
  ['California residents are eligible. Applicants outside California cannot apply. This applicant is inside California and eligible.', true, false],
  ['California residents are eligible. Applicants outside California cannot apply. This applicant resides outside California.', true, true],
  ['Applicants outside California cannot apply. This applicant is outside California.', true, true],
  ['This applicant cannot apply because they are outside California', true, true],
] as const)('distinguishes geographic criteria from applicant findings: %s', async (area, excluded, disqualified) => {
  const tool = grantTools({ save() {} }).find(t => t.name === 'review_funding_terms')!;
  const result = await tool.execute({ sources: [{ url: 'https://example.org/notice', edition: 'current', status: 'open', area }] }) as { checks: Record<string, unknown> };
  expect(result.checks.geographicExclusion).toBe(excluded ? true : undefined);
  expect(result.checks.disqualified).toBe(disqualified ? true : undefined);
  expect(result.checks.geographicEligibility).toBe(excluded ? (disqualified ? false : null) : undefined);
});
it.each([
  ['No invitation or prequalification required', false],
  ['No invitation will be required', false],
  ['No invitation or prequalification required; applicant is missing required certification', true],
  ['No invitation will be required, but applicant is missing required certification', true],
] as const)('retains coordinated prerequisite waivers: %s', async (qualification, missing) => {
  const tool = grantTools({ save() {} }).find(t => t.name === 'review_funding_terms')!;
  const result = await tool.execute({ sources: [{ url: 'https://example.org/notice', edition: 'current', status: 'open', qualification }] }) as { checks: Record<string, unknown> };
  expect(result.checks.prerequisiteMissing).toBe(missing ? true : undefined);
  expect(result.checks.disqualified).toBe(missing ? true : undefined);
});

it.each([
  ['Applicants outside California are eligible. This applicant resides outside California.', undefined, undefined],
  ['Applicants outside California cannot apply. This applicant resides outside California.', true, false],
  ['Applicants outside California cannot apply. This applicant lives in California.', true, null],
  ['Applicants outside California cannot apply. This applicant resides outside Nevada.', true, null],
  ['California residents may apply. This applicant is outside California.', undefined, undefined],
  ['Only California residents may apply. This applicant is outside California.', true, false],
  ['Applicants in California are excluded. This applicant lives in California.', true, false],
  ['Applicants in California are excluded. This applicant resides outside California.', true, null],
  ['No applicants from Nevada may apply. This applicant lives in Nevada.', true, null],
  ['No applicants from Nevada may apply. This applicant is from Nevada.', true, false],
  ['Applicants outside California and Nevada cannot apply. This applicant is outside California.', true, null],
  ['Applicants in California are excluded. This applicant lives in Los Angeles.', true, null],
  ['This applicant is outside the eligible area.', true, false],
] as const)('compares applicant location against an explicit geographic criterion: %s', async (area, excluded, eligibility) => {
  const tool = grantTools({ save() {} }).find(t => t.name === 'review_funding_terms')!;
  const result = await tool.execute({ sources: [{ url: 'https://example.org/notice', edition: 'current', status: 'open', area }] }) as { checks: Record<string, unknown> };
  expect(result.checks.geographicExclusion).toBe(excluded);
  expect(result.checks.geographicEligibility).toBe(eligibility);
  expect(result.checks.disqualified).toBe(eligibility === false ? true : undefined);
});

it.each([
  // HuD8H: a hypothetical or generic applicant is a criterion, not an observed fact.
  ['If an applicant is outside California, they cannot apply.', true, null],
  ['If this applicant is outside California, they cannot apply.', true, null],
  ['An applicant is outside California if they live in Nevada; they cannot apply.', true, null],
  ['This applicant cannot apply if they live outside California.', true, null],
  ['Outside California, an applicant cannot apply.', true, null],
  ['Outside California, an applicant cannot apply. This applicant resides outside California.', true, false],
  ['Applicant cannot apply outside California.', true, null],
  ['Unless the applicant resides in California, they cannot apply. This applicant lives in California.', true, null],
  ['If the applicant does not live in California, they cannot apply. This applicant lives in California.', true, null],
  ['If an applicant is outside California, they cannot apply. This applicant resides outside California.', true, false],
  ['If an applicant is outside California, they cannot apply. This applicant lives in California.', true, null],
  ['This applicant is outside California and cannot apply.', true, false],
  // HuD8d: same location + direction, never assume relations between different states.
  ['Applicants outside California are eligible. This applicant is outside California.', undefined, undefined],
  ['Applicants outside California cannot apply. This applicant is outside Nevada, in California.', true, null],
  ['Applicants outside California cannot apply. This applicant is outside California.', true, false],
  // HuE4d: an exception to a waiver is a restriction, not a second permission.
  ['No regions are excluded except those outside California. This applicant resides outside California.', true, false],
  ['No regions are excluded except those outside California.', true, null],
  ['No regions are excluded except those outside California. This applicant resides in California.', true, null],
  ['Applicants inside Nevada are eligible except those outside California. This applicant resides outside California.', true, false],
  ['Applicants outside California are eligible. No regions are excluded except those outside California. This applicant resides outside California.', true, null],
  ['Applicants outside California are eligible except those outside California. This applicant resides outside California.', true, false],
  ['No regions are excluded except those outside California and Nevada. This applicant resides outside California.', true, null],
] as const)('separates hypothetical and exception criteria from factual applicant locations: %s', async (area, excluded, eligibility) => {
  const tool = grantTools({ save() {} }).find(t => t.name === 'review_funding_terms')!;
  const result = await tool.execute({ sources: [{ url: 'https://example.org/notice', edition: 'current', status: 'open', area }] }) as { checks: Record<string, unknown> };
  expect(result.checks.geographicExclusion).toBe(excluded);
  expect(result.checks.geographicEligibility).toBe(eligibility);
  expect(result.checks.disqualified).toBe(eligibility === false ? true : undefined);
});

it.each([
  // HuZUS: a location statement and a distinct issuer rule are separate claims.
  ['This applicant lives in California, and applicants in Nevada are ineligible.', true, null],
  ['This applicant resides in California, and applicants in California are ineligible.', true, false],
  ['This applicant operates in California, but applicants in Nevada are ineligible.', true, null],
  ['Applicants in Nevada are ineligible, and this applicant lives in California.', true, null],
  ['Applicants outside California cannot apply. This applicant is not outside California.', true, null],
  ['Applicants from Nevada are ineligible. This applicant is not from Nevada.', true, null],
  ['Applicants in Nevada are ineligible. This applicant does not live in Nevada.', true, null],
  ['Applicants in Nevada are ineligible. This applicant is in Nevada.', true, false],
  ['This applicant is not outside the service area.', undefined, undefined],
  ['outside service area', true, false],
  ['This applicant is outside the service area.', true, false],
  ['This applicant lives outside the program area.', true, false],
  ['This applicant is outside the funding area.', true, false],
  ["This applicant is outside the program's service area.", true, false],
  ["This applicant is outside the program's area.", true, false],
  ["This applicant is outside the funder's area.", true, false],
  ["This applicant is outside the funder's funding area.", true, false],
  ['This applicant is outside our program area.', true, false],
  ['Applicants are eligible except those in California. This applicant lives in California.', true, false],
  ['Applicants are eligible except those in California. This applicant lives in Nevada.', true, null],
  ['Applicants are eligible except those in California. Applicants in California are eligible. This applicant lives in California.', true, null],
] as const)('keeps independent, negated, and coverage-area geographic facts distinct: %s', async (area, excluded, eligibility) => {
  const tool = grantTools({ save() {} }).find(t => t.name === 'review_funding_terms')!;
  const result = await tool.execute({ sources: [{ url: 'https://example.org/notice', edition: 'current', status: 'open', area }] }) as { checks: Record<string, unknown> };
  expect(result.checks.geographicExclusion).toBe(excluded);
  expect(result.checks.geographicEligibility).toBe(eligibility);
  expect(result.checks.disqualified).toBe(eligibility === false ? true : undefined);
});

it('requires an affirmative forgiveness promise, not a denial, across funding callers', () => {
  expect(fullyForgivable('Interest-free loans are available. We do not offer any fully forgivable loans.')).toBe(false);
  expect(fullyForgivable('Fully forgivable loan after inspection. We do not offer ordinary loans.')).toBe(true);
});

it.each([
  'my SSN is １２３４５６７８９',
  '１２３４５６７８９',
  '１２３\u200b４５\u202e６７８９',
  'SSN: ١٢٣٤٥٦٧٨٩',
  'my SSN is 123\u200b45\u200b6789',
  'SSN: １２３－４５－６７８９',
  'SSN 123\u206045\uFEFF6789',
  'ｍｙ ＳＳＮ: １２３‑４５‑６７８９',
  'SSN １２３\u200b４５\u200b６７８９ and SSN 123\u200d45\u200c6789',
  'www.issuer.test/form?token=secret123',
  '١٢٣٤٥٦٧٨٩',
  '१२३४५६७८९',
  '١٢٣–٤٥–٦٧٨٩',
  '१२३\u200b४५\u200b६७८९',
  '١٢٣‑٤٥٦‑٧٨٩٠',
  'issuer.test/private/path?token=secret123#privatefragment',
  'issuer.test?token=secret123',
  'www．issuer．test／form？token＝secret123',
])('normalizes and removes private data before the actual public search: %s', async identifier => {
  const request = 'Find workforce grants for clinics in Seattle, ' + identifier;
  expect(fundingTopic(request)).toContain('workforce grants for clinics in Seattle');
  let outgoing = '';
  const tool = webSearchTool({ apiKey: 'fixture', fetch: async (url) => {
    outgoing = new URL(String(url)).searchParams.get('q') ?? '';
    return Response.json({ web: { results: [] } });
  } });
  await tool.execute({ query: request });
  expect(outgoing).toContain('workforce grants for clinics in Seattle');
  expect(outgoing).not.toMatch(/\p{Nd}|secret|privatefragment|issuer\.test|token=|\bSSN\b/iu);
});
it('preserves a bare public domain and ordinary geography and funding amount', async () => {
  expect(fundingTopic('Find grants for Seattle clinics at issuer.test up to $50,000')).toContain('issuer.test');
  expect(fundingTopic('Find grants for Seattle clinics at issuer.test up to $50,000')).toContain('Seattle clinics');

  expect(fundingTopic('Find grants for Seattle clinics at www.issuer.test up to $50,000')).toContain('www.issuer.test');
  expect(fundingSearchQuery('Find grants at www.issuer.test', true)).toContain('www.issuer.test');
  expect(fundingSearchQuery('Find grants at www.issuer.test/path?token=secret123', true)).not.toContain('secret123');
  let outgoing = '';
  const tool = webSearchTool({ apiKey: 'fixture', fetch: async url => {
    outgoing = new URL(String(url)).searchParams.get('q') ?? '';
    return Response.json({ web: { results: [] } });
  } });
  await tool.execute({ query: 'Find grants for Seattle clinics at www.issuer.test; other.issuer.test/path?token=private123' });
  expect(outgoing).toContain('www.issuer.test');
  expect(outgoing).toContain('Seattle clinics');
  expect(outgoing).not.toContain('private123');

});

it.each(['Ｆｉｎｄ ｇｒａｎｔｓ', 'Find gra\u200bnts'])('detects funding before redacting a Unicode search: %s', async goal => {
  let outgoing = '';
  const tool = webSearchTool({ apiKey: 'fixture', fetch: async url => {
    outgoing = new URL(String(url)).searchParams.get('q') ?? '';
    return Response.json({ web: { results: [] } });
  } });
  await tool.execute({ query: goal + ' for Seattle clinics; SSN １２３４５６７８９' });
  expect(outgoing).toContain('Seattle clinics');
  expect(outgoing).not.toMatch(/\p{Nd}|\bSSN\b/iu);
});

it.each([
  ['Fully forgivable\nloan if five jobs are retained.', true],
  ['Fully forgivable\nloan if five jobs are retained. Principal must be repaid at maturity.', false],
  ['The loan is 100% forgiven after five years.', true],
  ['The loan converts in full to a grant after five years and the entire balance is forgiven.', true],
  ['The loan converts in full to a grant after five years but the principal must be repaid.', false],
])('checks normalized retained loan terms and conversion: %s', (terms, expected) => {
  expect(fullyForgivable(terms)).toBe(expected);
});

it.each([
  ['The loan is forgiven entirely after five years.', true],
  ['The principal is forgiven completely after five years.', true],
  ['The loan is forgiven 100% after five years.', true],
  ['The loan will be forgiven one hundred percent after five years.', true],
  ['The loan may be forgiven entirely after five years.', false],
  ['The loan is not forgiven completely after five years.', false],
  ['The loan is forgiven only 50% after five years.', false],
  ['The loan is forgiven 100% after five years. Principal must be repaid monthly.', false],
  ['The interest is forgiven entirely after five years.', false],
])('requires a full principal promise even with postfix modifiers: %s', (terms, expected) => {
  expect(fullyForgivable(terms)).toBe(expected);
  expect(fundingOfferKinds(terms).forgivableLoan).toBe(expected);
});

it.each([
  // HwFAE: issuer eligibility negation is not location negation.
  ['Not open to applicants outside California. This applicant resides outside California.', true, false],
  ['Applications are not open to applicants outside California. This applicant lives outside California.', true, false],
  ['Not open to applicants outside California. This applicant resides in California.', true, null],
  ['Not open to applicants outside California. This applicant resides outside Nevada.', true, null],
  ['Not open to applicants outside California.', true, null],
  ['Not open to applicants outside California. This applicant is not outside California.', true, null],
  ['Applicants not outside California are excluded. This applicant resides outside California.', true, null],
  ['Applicants not from Nevada are ineligible. This applicant is from Nevada.', true, null],
  ['Applicants outside California cannot apply. This applicant does not currently live outside California.', true, null],
  ['Applicants in California cannot apply. This applicant is not based in California.', true, null],
  ['Applicants in California cannot apply. This applicant is not a resident in California.', true, null],
  ['Applicants from Nevada are ineligible. This applicant is not from Nevada.', true, null],
] as const)('scopes geographic negation to the location predicate rather than the issuer eligibility rule: %s', async (area, excluded, eligibility) => {
  const tool = grantTools({ save() {} }).find(t => t.name === 'review_funding_terms')!;
  const result = await tool.execute({ sources: [{ url: 'https://example.org/notice', edition: 'current', status: 'open', area }] }) as { checks: Record<string, unknown> };
  expect(result.checks.geographicExclusion).toBe(excluded);
  expect(result.checks.geographicEligibility).toBe(eligibility);
  expect(result.checks.disqualified).toBe(eligibility === false ? true : undefined);
});

it.each([
  // Hwo_O: prefix principal/balance and percentage ending punctuation.
  ['The principal will be fully forgiven after five years.', true],
  ['The balance shall be completely forgiven after five years.', true],
  ['The principal is entirely forgiven after inspection.', true],
  ['The loan is forgiven 100%.', true],
  ['The principal will be forgiven 100%.', true],
  ['The loan is forgiven 100.5%.', false],
  ['The principal may be fully forgiven after five years.', false],
  ['The principal will not be fully forgiven after five years.', false],
  ['The interest will be fully forgiven after five years.', false],
  ['Loan interest will be fully forgiven after five years.', false],
  ['The loan is forgiven 100% but principal must be repaid at maturity.', false],
  // Hwo_0: allow a wrapped condition, not an independent statement.
  ['Fully forgivable loan after inspection. Principal must be repaid\nif inspection fails.', true],
  ['Fully forgivable loan after inspection. Principal must be repaid\nunless inspection requirements are met.', true],
  ['Fully forgivable loan after inspection. Principal must be repaid if\ninspection fails.', true],
  ['Fully forgivable loan after inspection. If inspection fails,\nprincipal must be repaid.', true],
  ['Fully forgivable loan after inspection. Principal must be repaid\nif inspection passes.', false],
  ['Fully forgivable loan after inspection. Principal must be repaid\nIf inspection fails, penalties apply.', false],
  ['Fully forgivable loan after inspection. Principal must be repaid.\nIf inspection fails, penalties apply.', false],
  ['Fully forgivable loan after inspection. Principal must be repaid\n\nif inspection fails.', false],
  ['Fully forgivable loan after inspection. Principal must be repaid\nif inspection fails, and it must be repaid at maturity.', false],
] as const)('recognizes full principal forgiveness and line-wrapped failure-only repayment: %s', (terms, expected) => {
  expect(fullyForgivable(terms)).toBe(expected);
});

it.each([
  ['Only half of the loan is forgiven after inspection.', false],
  ['A portion of the principal is forgiven after inspection.', false],
  ['The balance is forgiven only in part.', false],
  ['The loan is not forgivable.', false],
  ['The loan must be repaid at maturity.', false],
  ['The balance shall be repaid at maturity.', false],
  ['The loan remains payable at maturity.', false],
  ['Borrowers must repay the loan at maturity.', false],
  ['The principal must be repaid even if inspection fails.', false],
  ['The loan must be repaid even when inspection fails.', false],
  ['Even if inspection fails, the balance must be repaid.', false],
  ['The loan must be repaid if inspection fails.', true],
  ['The balance must be repaid only if inspection fails.', true],
  ['The principal must be repaid when inspection fails.', true],
  ['Half of the employees must remain employed.', true],
] as const)('rejects partial forgiveness, unconditional repayment and concessive failure conditions: %s', (extra, expected) => {
  const terms = 'Fully forgivable loan after inspection. ' + extra;
  expect(fullyForgivable(terms)).toBe(expected);
});

it.each([
  ['Applicants outside California cannot apply. This applicant was outside California. This applicant lives in California.', true, null],
  ['Applicants outside California cannot apply. This applicant previously lived outside California.', true, null],
  ['Applicants outside California cannot apply. This applicant was in California. This applicant resides outside California.', true, false],
  ['This applicant previously lived outside California.', undefined, undefined],
  ['For-profit businesses in California cannot apply. This applicant lives in California.', true, null],
  ['For-profit businesses in California cannot apply. This applicant is a for-profit business. This applicant lives in California.', true, false],
  ['For-profit businesses in California cannot apply. This applicant is a nonprofit organization. This applicant lives in California.', true, null],
  ['Nonprofit organizations in California cannot apply. This applicant is a nonprofit organization in California.', true, false],
  ['Small businesses in Nevada cannot apply. This applicant is a business. This applicant lives in Nevada.', true, null],
  ['Retailers in Nevada cannot apply. This applicant lives in Nevada.', true, null],
  ['Retailers in Nevada cannot apply. This applicant is a retailer. This applicant lives in Nevada.', true, false],
  ['For-profit applicants in Nevada cannot apply. This applicant lives in Nevada.', true, null],
  ['Women-owned small businesses in Nevada cannot apply. This applicant is a small business. This applicant lives in Nevada.', true, null],
  ['Women-owned small businesses in Nevada cannot apply. This applicant is a women-owned small business. This applicant lives in Nevada.', true, false],
  ['Applicants in California cannot apply. This applicant lives in California.', true, false],
] as const)('uses current applicant location and confirmed class together for exclusions: %s', async (area, excluded, eligibility) => {
  const tool = grantTools({ save() {} }).find(t => t.name === 'review_funding_terms')!;
  const result = await tool.execute({ sources: [{ url: 'https://example.org/notice', edition: 'current', status: 'open', area }] }) as { checks: Record<string, unknown> };
  expect(result.checks.geographicExclusion).toBe(excluded);
  expect(result.checks.geographicEligibility).toBe(eligibility);
  expect(result.checks.disqualified).toBe(eligibility === false ? true : undefined);
});

it.each(['issuer.みんな/apply?token=private123', 'école.fr/apply?token=private123', 'issuer.xn--p1ai/apply?token=private123', '例え。テスト/apply?token=private123#privatefragment'])('redacts internationalized schemeless URLs from outgoing searches: %s', async link => {
  let outgoing = '';
  const tool = webSearchTool({ apiKey: 'fixture', fetch: async url => {
    outgoing = new URL(String(url)).searchParams.get('q') ?? '';
    return Response.json({ web: { results: [] } });
  } });
  await tool.execute({ query: 'Find grants for clinics in Seattle at ' + link + ' or public.みんな' });
  expect(outgoing).toContain('clinics in Seattle');
  expect(outgoing).toContain('public.みんな');
  expect(outgoing).not.toContain('private123');
  expect(outgoing).not.toContain('privatefragment');
  expect(outgoing).not.toContain(link.split('/')[0]);
});

it.each(['janitorial bids Ohio', 'translation bids Oregon', 'landscaping bids Nevada'])('classifies terse procurement consistently and redacts the actual API query: %s', async topic => {
  const query = `${topic}; my SSN is 123-45-6789`;
  expect(opportunityScope(query)).toBe('bids');
  expect(isFundingDiscoveryRequest(query)).toBe(true);
  let outgoing = '';
  const tool = webSearchTool({ apiKey: 'fixture', fetch: async url => {
    outgoing = new URL(String(url)).searchParams.get('q') ?? '';
    return Response.json({ web: { results: [] } });
  } });
  await tool.execute({ query });
  expect(outgoing).toContain(topic);
  expect(outgoing).toContain('official solicitation bid');
  expect(outgoing).not.toMatch(/123|45-6789|\bSSN\b/i);
});

it.each(['Track my auction bids', 'Check my eBay bids', 'Track my game bids', 'place a bid on vintage vase', 'how to bid', 'find chicken tenders near me'])('keeps ordinary and auction searches unmodified: %s', async query => {
  expect(isFundingDiscoveryRequest(query)).toBe(false);
  let outgoing = '';
  const tool = webSearchTool({ apiKey: 'fixture', fetch: async url => {
    outgoing = new URL(String(url)).searchParams.get('q') ?? '';
    return Response.json({ web: { results: [] } });
  } });
  await tool.execute({ query });
  expect(outgoing).toBe(query);
});

it.each([
  ['Applicants located outside California cannot apply. This applicant resides outside California.', true, false],
  ['Applicants who reside outside California cannot apply. This applicant lives outside California.', true, false],
  ['Applicants who are currently located outside California cannot apply. This applicant lives outside California.', true, false],
  ['Not open to applicants based outside California. This applicant lives outside California.', true, false],
  ['Applicants who live outside California cannot apply. This applicant lives in California.', true, null],
  ['For-profit businesses located outside California cannot apply. This applicant resides outside California.', true, null],
  ['For-profit businesses who operate outside California cannot apply. This applicant is a for-profit business. This applicant resides outside California.', true, false],
  ['Small businesses located outside California cannot apply. This applicant is a business. This applicant resides outside California.', true, null],
  ['Applicants located outside California cannot apply. This applicant was outside California. This applicant lives in California.', true, null],
] as const)('keeps residence modifiers distinct from actual applicant classes: %s', async (area, excluded, eligibility) => {
  const tool = grantTools({ save() {} }).find(t => t.name === 'review_funding_terms')!;
  const result = await tool.execute({ sources: [{ url: 'https://example.org/notice', edition: 'current', status: 'open', area }] }) as { checks: Record<string, unknown> };
  expect(result.checks.geographicExclusion).toBe(excluded);
  expect(result.checks.geographicEligibility).toBe(eligibility);
  expect(result.checks.disqualified).toBe(eligibility === false ? true : undefined);
});

it.each([
  ['Find grants for schools, not grant-writing services', true, false],
  ['Find grants for schools, excluding grant writing services', true, false],
  ['Find grants for schools, no grant-management software', true, false],
  ['Find grants for schools, without grant application software', true, false],
  ['Find school grants and janitorial bids, not grant-writing services', true, true],
  ['Find janitorial bids, excluding grant-writing services', false, true],
  ['Find janitorial bids, excluding grants', false, true],
  ['Find grants and bids, not grants and grant-writing services', false, true],
  ['Find grants, excluding loans', true, false],
] as const)('treats exclusions of grant services/software independently from funding instruments: %s', (request, grant, procurement) => {
  const kinds = requestedFundingInstruments(request);
  expect(kinds.grant).toBe(grant);
  expect(kinds.procurement).toBe(procurement);
  // The engine scope stays broad when the request positively names both
  // instruments but later explicitly excludes one; actual result selection
  // uses the instrument flags above, so the excluded grant stays rejected.
  const expectedScope = request.includes('not grants and') ? 'both' : grant && procurement ? 'both' : grant ? 'grants' : 'bids';
  expect(opportunityScope(request)).toBe(expectedScope);
});
