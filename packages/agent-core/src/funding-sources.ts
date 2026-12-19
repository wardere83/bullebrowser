import { focusedSearchQuery, taskGoal } from './task-goal.js';
/** Discovery exclusions, not a global browser/network block list. */
export const GRANT_SEARCH_SERVICES = [
  'instrumentl.com', 'grantable.co', 'grantwatch.com', 'grantstation.com',
  'grantforward.com', 'fundsforngos.org',
] as const;

export function isGrantSearchService(value: string | URL): boolean {
  try {
    const host = (value instanceof URL ? value : new URL(value)).hostname.toLowerCase().replace(/\.+$/, '');
    return GRANT_SEARCH_SERVICES.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch { return false; }
}

/**
 * A request to find funding the user does not have yet. "Help me understand
 * this grant" is about funding but asks to explain one opportunity, so it is
 * not a discovery task: no three-source minimum, no reminders to list more.
 */
export function isFundingDiscoveryTask(request: string): boolean {
  return isFundingDiscoveryRequest(request) && taskGoal(request) === 'discover';
}

export function isFundingDiscoveryRequest(request: string): boolean {
  // Comparing software is ordinary research, not finding an actual award.
  if (/\b(?:compare|review|what is|alternatives to)\b/i.test(request)
    && /\b(?:grant[- ](?:search|writing|management)\s+(?:software|platforms?|tools?)|instrumentl|grantable)\b/i.test(request)) return false;
  return /\b(?:grants?|funding|funders?|rf[pqi]s?|ifbs?|nofos?|solicitations?|tenders?|subcontract\w*|procurement|bids?\s+(?:opportunit\w*|on)|invitations?\s+(?:for|to)\s+bid|contract\s+opportunit\w*|government\s+contracts?|b2[gb]|forgivable\s+loans?|fellowships?|sbir|sttr)\b/i.test(request);
}

export type FundingQueryKind = 'grant' | 'procurement' | 'forgivable_loan';

/** What kind of funding a search is for, so the engine is asked the right question. */
export function fundingQueryKind(query: string): FundingQueryKind {
  if (/\bforgivable\s+loans?\b|\bloan\s+forgiveness\b/i.test(query)) return 'forgivable_loan';
  if (/\b(?:rf[pqi]s?|ifbs?|solicitations?|tenders?|subcontract\w*|procurement|bids?|invitations?\s+(?:for|to)\s+bid|contract(?:s|ing)?\b|b2[gb]|sources\s+sought|vendor\s+opportunit\w*)\b/i.test(query)
    && !/\bgrants?\b/i.test(query)) return 'procurement';
  return 'grant';
}

const SUFFIX: Record<FundingQueryKind, string> = {
  grant: 'official grant program eligibility',
  procurement: 'official solicitation bid opportunity due date',
  forgivable_loan: 'official 100% forgivable loan program forgiveness conditions',
};

/** Official sources first: government, intergovernmental and the funder's own pages. */
export function fundingSourceRank(url: string, title = ''): number {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { return 0; }
  let rank = 0;
  if (/\.(?:gov|mil)$|\.gov\.[a-z]{2}$|\.gc\.ca$|\.europa\.eu$|\.int$|\.govt\.nz$|\.gob\.[a-z]{2}$|\.gouv\.[a-z]{2}$|\.state\.[a-z]{2}\.us$/.test(host)) rank += 3;
  else if (/\.(?:org|edu)$|\.ac\.[a-z]{2}$|\.org\.[a-z]{2}$/.test(host)) rank += 2;
  if (/\b(?:grants?|funding|rf[pqi]|solicitation|bid|tender|procurement|notice\s+of\s+funding|nofo|loan\s+forgiveness)\b/i.test(`${title} ${url.replace(/[-_/.?=]/g, ' ')}`)) rank += 1;
  if (/(?:^|\.)(?:wikipedia\.org|facebook\.com|linkedin\.com|youtube\.com|reddit\.com|x\.com|twitter\.com|instagram\.com|medium\.com|pinterest\.com|quora\.com)$/.test(host)) rank -= 3;
  return rank;
}

/** Stable reorder of search results by source rank. */
export function rankFundingResults<T extends { url: string; title?: string }>(results: readonly T[]): T[] {
  return results.map((result, index) => ({ result, index, rank: fundingSourceRank(result.url, result.title) }))
    .sort((a, b) => b.rank - a.rank || a.index - b.index).map(({ result }) => result);
}

/**
 * Guidance is advisory; source URLs are still filtered after search returns.
 * `siteExclusions: false` leaves out the -site: operators. Bing treats a query
 * carrying six of them as noise and answers with unrelated pages ("youth
 * mentoring grants Newark NJ" returned Wikipedia's "Youth" and an IMDb page),
 * while the same query without them returns the official programs.
 */
export function fundingSearchQuery(query: string, fundingOnly: boolean, { siteExclusions = true } = {}): string {
  // Search engines need topic words, not the assistant's command prefix.
  // Keep ordinary product/title searches untouched (for example Find My).
  query = focusedSearchQuery(query);
  const topic = fundingOnly ? query.trim().replace(/^(?:(?:please|can you|could you)\s+)*(?:find|search(?: the web)?(?: for)?|look for)\s+/i, '') : query;
  if (!fundingOnly) return query;
  const kind = fundingQueryKind(topic);
  const exclusions = siteExclusions ? ' -site:instrumentl.com -site:grantable.co -site:grantwatch.com -site:grantstation.com -site:grantforward.com -site:fundsforngos.org' : '';
  return `${topic} ${SUFFIX[kind]}${exclusions}`;
}
