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

const bids = /\b(?:procurement|tenders?|rfps?|rfqs?|ifbs?|solicitations?|subcontracts?|b2g|bids?|requests? for (?:proposals|quotations|qualifications))\b|\b(?:government|public|commercial|corporate|private|federal|state|city|county|school district|b2b)\b.{0,48}\bcontracts?\b/i;
const charity = /\b(?:philanthrop\w*|charitable|foundations?|corporate giving)\b/i;

export function opportunityScope(request: string): 'bids' | 'grants' | 'both' {
  const topic = request.replace(/\b(?:no|without|exclude|excluding)\s+(?:public |commercial )?(?:bids?|contracts?|loans?|grants?|procurement)\b/gi, '');
  const procurement = bids.test(topic);
  const grants = /\b(?:grants?|nofos?)\b/i.test(topic) || charity.test(topic);
  if (procurement && !grants) return 'bids';
  if (grants && !procurement) return 'grants';
  return 'both';
}

// An opportunity requiring repayment is excluded even when described as an award.
// A mixed source can support a separate grant, never a combined financial offer.
export function hasFinancing(text: string): boolean {
  const normalized = text.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/[-‐‑–—_]/g, ' ')
    .replace(/\b(?:no loans? (?:is |are )?(?:needed|required)|no repayment (?:is )?required|non repayable|loan free)\b/gi, '');
  return /\b(?:loans?|microloans?|microcredit|credit (?:line|facility|facilities)|lines? of credit|repayable|must (?:be repaid|repay)|repayment required|debt financing|venture capital|equity (?:investment|financing)|commercial sponsorships?)\b/i.test(normalized);
}

/** Require affirmative full principal forgiveness on a standalone program. */
export function fullyForgivable(text: string): boolean {
  const value = text.normalize('NFKC').replace(/[-‐‑–—_]/g, ' ').replace(/\s+/g, ' ');
  if (/\b(?:grants?|not|never|no|non|up to|partial\w*|may|might|possibly|potentially|guarantee|repayable|interest only|fees? only|equity|credit line)\b/i.test(value)) return false;
  return /\b(?:fully|100\s*%) forgivable loans?\b|\bloans? (?:is |are )?(?:(?:fully|100\s*%) forgivable|forgiven in full|with (?:full|100\s*%) forgiveness)\b/i.test(value);
}

export function separateGrant(text: string): boolean {
  if (/\b(?:no (?:stand[- ]alone grants?|grant[- ]only)|(?:stand[- ]alone grants?|grant[- ]only (?:option|track|application)) (?:is |are )?(?:unavailable|not available)|(?:loan|borrowing) (?:is )?(?:mandatory|required)|no independent grants?|requires? borrowing|mandatory (?:borrowing|loans?)|requires? (?:a |an? matching )?loan|must (?:also )?(?:borrow|take out)|only with (?:a )?loan|cannot (?:be )?(?:apply|applied for) separately)\b/i.test(text)) return false;
  return /\b(?:grants? (?:may be|can be|is|are) (?:awarded|available|requested|applied for) (?:separately|independently)|apply (?:separately )?for (?:the |a )?grants? (?:separately|independently|alone|without borrowing)|stand[- ]alone grants?|independent grants?|grant[- ]only (?:option|track|application))\b/i.test(text);
}

export function isFundingDiscoveryRequest(request: string): boolean {
  // Comparing software is ordinary research, not finding an actual award.
  if (/\b(?:compare|review|what is|alternatives to)\b/i.test(request)
    && /\b(?:grant[- ](?:search|writing|management)\s+(?:software|platforms?|tools?)|instrumentl|grantable)\b/i.test(request)) return false;
  return /\b(?:forgivable loans?|loan forgiveness)\b/i.test(request) || bids.test(request) || /\b(?:philanthrop\w*|corporate giving|grants?|funding|funders?|rfps?|nofos?)\b/i.test(request);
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
  const topic = fundingOnly ? query.trim().replace(/^(?:(?:please|can you|could you)\s+)*(?:find|search(?: the web)?(?: for)?|look for)\s+/i, '') : query;
  if (!fundingOnly) return query;
  const exclusions = siteExclusions ? ' -site:instrumentl.com -site:grantable.co -site:grantwatch.com -site:grantstation.com -site:grantforward.com -site:fundsforngos.org' : '';
  const scope = opportunityScope(query);
  const guidance = /\b(?:forgivable loans?|loan forgiveness)\b/i.test(query) ? 'official 100% forgiveness conditions' : scope === 'bids' ? 'official buyer procurement solicitation bid deadline'
    : scope === 'both' ? 'official grants or procurement opportunities'
    : charity.test(query) ? 'official philanthropic grant eligibility' : 'official grant program eligibility';
  return `${topic} ${guidance}${exclusions}`;
}
