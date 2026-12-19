import { expect, it } from 'vitest';
import { GRANT_SEARCH_SERVICES, fundingQueryKind, fundingSearchQuery, isFundingDiscoveryRequest, isGrantSearchService, rankFundingResults } from './funding-sources.js';

it.each(GRANT_SEARCH_SERVICES)('excludes %s and its subdomains, but not lookalikes', (host) => {
  expect(isGrantSearchService(`https://${host}/grants`)).toBe(true);
  expect(isGrantSearchService(`https://www.${host.toUpperCase()}./grants`)).toBe(true);
  expect(isGrantSearchService(`https://app.${host}/`)).toBe(true);
  expect(isGrantSearchService(`https://${host}.foundation.org/`)).toBe(false);
  expect(isGrantSearchService(`https://foundation.org/${host}`)).toBe(false);
});

it('does not exclude official funders, government listings or application portals', () => {
  for (const url of ['https://grants.gov', 'https://grants.ca.gov', 'https://foundation.org/grants', 'https://foundation.submittable.com/submit']) {
    expect(isGrantSearchService(url)).toBe(false);
  }
  expect(isGrantSearchService('not a URL')).toBe(false);
});

it('scopes source exclusions to funding, not ordinary software comparisons', () => {
  expect(isFundingDiscoveryRequest('Find workforce grants in California')).toBe(true);
  expect(isFundingDiscoveryRequest('Compare grants for youth programs')).toBe(true);
  expect(isFundingDiscoveryRequest('Compare grant search software')).toBe(false);
  expect(fundingSearchQuery('California youth', true)).toContain('-site:grantable.co');
  expect(fundingSearchQuery('Compare software', false)).toBe('Compare software');
});

it('turns a funding instruction into a topic query without changing ordinary titles', () => {
  expect(fundingSearchQuery('Find open grants funding Seattle', true)).toMatch(/^open grants funding Seattle /);
  expect(fundingSearchQuery('Please search the web for Seattle grants', true)).toMatch(/^Seattle grants /);
  expect(fundingSearchQuery('Find My iPhone', false)).toBe('Find My iPhone');
});

it('recognizes every kind of funding request and asks the engine the right question', () => {
  for (const request of ['Find RFPs for janitorial services in Texas', 'Open RFQs for IT hardware', 'Subcontracting opportunities with prime contractors', 'Government contracts for small businesses', 'Find 100% forgivable loans for rural nurses', 'Tenders from the World Bank', 'SBIR funding for AI startups']) {
    expect(isFundingDiscoveryRequest(request)).toBe(true);
  }
  expect(isFundingDiscoveryRequest('Review this employment contract')).toBe(false);
  expect(fundingQueryKind('janitorial RFP Texas')).toBe('procurement');
  expect(fundingQueryKind('forgivable loans for teachers')).toBe('forgivable_loan');
  expect(fundingQueryKind('youth grants and contracts')).toBe('grant');
  expect(fundingSearchQuery('Find bids for park construction', true)).toMatch(/^bids for park construction official solicitation bid opportunity/);
});

it('ranks official sources first without dropping any result', () => {
  const ranked = rankFundingResults([
    { url: 'https://www.facebook.com/grants', title: 'Grants' },
    { url: 'https://blog.example.com/top-grants', title: 'Top grants' },
    { url: 'https://www.arts.gov/grants/challenge-america', title: 'Challenge America' },
    { url: 'https://foundation.example.org/apply', title: 'Apply' },
  ]);
  expect(ranked.map((result) => new URL(result.url).hostname)).toEqual(['www.arts.gov', 'foundation.example.org', 'blog.example.com', 'www.facebook.com']);
});
