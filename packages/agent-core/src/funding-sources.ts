import { taskGoal } from './task-goal.js';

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

// "Tender" alone is ambiguous (chicken tenders, legal tender): procurement
// tenders are qualified by who issues them or what they are for.
const TENDER = String.raw`(?:(?:public|government|open|competitive|international|commercial|private[ -]sector|e)[ -]?tenders?|invitations?\s+to\s+tender|calls?\s+for\s+tenders?|tenders?\s+(?:from|by|issued|notices?|opportunit\w*|documents?|portals?|deadlines?|submissions?|for\s+(?:the\s+)?(?:supply|provision|construction|delivery|services?|works?|goods)))`;
// A bid on its own is also an auction or a bid in a game; procurement bids are qualified.
const BID = String.raw`(?:(?:commercial|supplier|vendor|contract|construction|public|government|federal|state|county|city|municipal|agency|school|b2g|b2b|sealed|competitive|open)\s+bids?|bids?\s+(?:opportunit\w*|for|solicitations?|notices?|deadlines?|due)|invitations?\s+(?:for|to)\s+bid)`;
const bids = new RegExp(String.raw`\b(?:procurement|${TENDER}|${BID}|rfps?|rfqs?|rfis?|ifbs?|solicitations?|subcontracts?|subcontracting|b2g|requests?\s+for\s+(?:proposals?|quotations?|qualifications?|information)|sources\s+sought)\b|\b(?:government|public|commercial|corporate|private|federal|state|city|county|school district|b2b)\b.{0,48}\bcontracts?\b`, 'i');
const charity = /\b(?:philanthrop\w*|charitable|foundations?|corporate giving)\b/i;

export function opportunityScope(request: string): 'bids' | 'grants' | 'both' {
  const topic = request.replace(/\b(?:no|without|exclude|excluding)\s+(?:public |commercial )?(?:bids?|contracts?|loans?|grants?|procurement)\b/gi, '');
  const grantQualifiedRfp = /\bgrants?\b/i.test(topic)
    && /\b(?:rfps?|rfqs?|rfis?|solicitations?|grant solicitations?|requests?\s+for\s+proposals?)\b/i.test(topic)
    // "Grants and school transport RFPs" asks for two kinds of opportunity,
    // not just a grant RFP. Keep both when the nouns are coordinated.
    && !/\bgrants?\b[^.;\n]{0,80}\b(?:and|or)\b[^.;\n]{0,80}\b(?:rfps?|rfqs?|rfis?|solicitations?|requests?\s+for\s+proposals?)\b|\b(?:rfps?|rfqs?|rfis?|solicitations?|requests?\s+for\s+proposals?)\b[^.;\n]{0,80}\b(?:and|or)\b[^.;\n]{0,80}\bgrants?\b/i.test(topic)
    && !/\b(?:purchase|procurement|contract|construction|supplies|hardware|services|bids?|commercial|government contracts?)\b/i.test(topic);
  const procurement = bids.test(topic) && !grantQualifiedRfp;
  const grants = /\b(?:grants?|nofos?)\b/i.test(topic) || charity.test(topic);
  if (procurement && !grants) return 'bids';
  if (grants && !procurement) return 'grants';
  return 'both';
}

/** Remove denied offers without swallowing an independent affirmative clause.
 *  Keep "grants, funding, or awards" together as one negated list.
 *  The caller supplies already-sanitized issuer evidence, never search snippets.
 */
export function affirmativeFundingText(text: string): string {
  return text.split(/\n+|(?<=[.!?;])\s+|(?:,?\s+)\b(?:but|yet|however)\b[,]?\s+|(?:,\s*|\s+and\s+)(?=(?:[\w-]+\s+){1,5}(?:may|can|must|will)\s+(?:apply|submit)\b)/i)
    .map(clause => clause.replace(/\b(?:(?:do|does|will|did)\s+not|don't|doesn't|never|no longer)\s+(?:\w+\s+){0,2}?(?:offer|provide|award|fund|accept)\w*\b[^.;\n]*|\bno (?:grants?|funding|awards?|solicitations?|bids?)\b[^.;\n]*/gi, ' ').trim())
    .filter(Boolean).join('\n');
}

/** A page's affirmative offer must match the user's requested scope.
 *  A grant-qualified RFP is a grant, not a procurement purchase. Generic
 *  award/funding words in a procurement notice do not make it a grant.
 */
export function fundingOfferMatchesScope(text: string, scope: ReturnType<typeof opportunityScope>): boolean {
  const offerScope = opportunityScope(text);
  const procurement = offerScope !== 'grants' && (bids.test(text) || /\b(?:bids?|tenders?|requests? for bids?)\b/i.test(text));
  const grant = grantOffered(plain(text)) ||
    /\b(?:nofos?|notices? of funding|fellowships?|sbir|sttr)\b/i.test(text) ||
    (!procurement && /\b(?:funding|awards?)\b/i.test(text)) ||
    (!procurement && fullyForgivable(text));
  return (scope !== 'grants' && procurement) || (scope !== 'bids' && grant);
}

function plain(text: string): string {
  return text.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/[‘’ʼ]/g, "'").replace(/[-‐‑–—_]/g, ' ').replace(/\s+/g, ' ');
}

// Mentions of loans that are not an offer of financing: statements that the
// award is not a loan, spending rules about repaying debt, and purchased
// services such as loan servicing in a procurement notice.
const NOT_AN_OFFER = [
  /\b(?:is|are|was|were)\s+not\s+(?:a\s+|an\s+)?(?:\w+\s+)?(?:loans?|microloans?|debt|credit)\b/gi,
  /\b(?:not|never|no)\s+(?:a\s+|an\s+)?(?:(?!interest|cost|fee|collateral|credit)\w+\s+)?(?:loans?|microloans?|repayment|borrowing|debt)\b/gi,
  /\b(?:rather than|instead of|unlike|not)\s+(?:a\s+|an\s+)?(?:\w+\s+)?loans?\b/gi,
  /\bno loans? (?:is |are )?(?:needed|required|involved)\b/gi,
  /\b(?:does|do|will|need)\s+not\s+(?:have\s+to\s+|need\s+to\s+)?be\s+repaid\b/gi,
  /\bno repayment(?: is)?(?: required| necessary)?\b/gi,
  /\bnon ?repayable\b|\bnot repayable\b|\bloan free\b/gi,
  /\b(?:may|can|must|shall|cannot|should)\s+not\s+be\s+(?:used|spent|applied)\b[^.;:]*\b(?:loans?|debts?|repay\w*|refinanc\w*)\b/gi,
  /\b(?:ineligible|prohibited|unallowable|excluded)\s+(?:uses?|costs?|expenses?|activities)\b[^.;:]*\b(?:loans?|debts?|repay\w*)\b/gi,
  /\b(?:to|for|on)\s+(?:repay\w*|pay(?:ing)?\s+(?:off|down)|refinanc\w*|servic\w*|retir\w*)\s+(?:of\s+)?(?:existing|outstanding|prior|previous|the|their|its|any)?\s*(?:loans?|debts?|financing)\b/gi,
  /\b(?:loan|debt|mortgage)\s+(?:servicing|collection|processing|origination|administration|underwriting|portfolio\s+management)\b/gi,
];

// An opportunity requiring repayment is excluded even when described as an award.
// A mixed source can support a separate grant, never a combined financial offer.
export function hasFinancing(text: string): boolean {
  // Only the non-offer clauses are set aside; a real loan offer elsewhere in
  // the notice still counts. replace() also keeps no state between calls.
  const normalized = NOT_AN_OFFER.reduce((value, pattern) => value.replace(pattern, ' '), plain(text));
  return /\b(?:loans?|microloans?|microcredit|borrowing|borrowers?|must (?:also )?borrow|credit (?:line|facility|facilities)|lines? of credit|repayable|must (?:be repaid|repay)|repayment required|debt financing|venture capital|equity (?:investment|financing)|commercial sponsorships?)\b/i.test(normalized);
}

// Terms that settle, without reading the page, that a loan is ordinary
// financing: it is repaid, carries interest, or its forgiveness is partial or
// unavailable. A bare "Loan Program" heading is kept for verification, and a
// procurement notice buying loan-related goods or services is a purchase.
const REPAYMENT_TERMS = /\brepayable\b|\bmust (?:be )?repa(?:id|y)\b|\brepayment (?:required|terms?|schedule|period)\b|\binterest rates?\b|\bapr\b|\b\d+(?:\.\d+)? ?% (?:interest|apr)\b|\b(?:low|no|zero)[- ]interest\b|\binterest[- ]free\b|\bterm loans?\b|\bmicroloans?\b|\blines? of credit\b|\bcredit (?:line|facility|facilities)\b|\bloan guarantees?\b|\bventure capital\b|\bequity (?:investment|financing)\b|\bdebt financing\b/i;

/** A discovery result that is financing the app never lists, so it need not be read. */
export function ordinaryFinancing(text: string): boolean {
  const value = plain(text);
  if (bids.test(value) || !hasFinancing(value) || fullyForgivable(value)) return false;
  if (/\bgrants?\b/i.test(value)) {
    return NO_SEPARATE_GRANT.test(value);
  }
  return REPAYMENT_TERMS.test(value) || NOT_FULL.some((pattern) => pattern.test(value));
}

const FORGIVENESS_STATEMENT = /\b(?:fully|100 ?%|one hundred percent|completely|entirely) forgivable loans?\b|\bloans?\b[^.;]{0,60}\b(?:fully|100 ?%|completely|entirely) (?:forgivable|forgiven)\b|\bforgiven in (?:full|its entirety)\b|\b(?:full|100 ?%) (?:loan )?forgiveness\b/i;

// Statements that make the forgiveness less than the whole principal of a
// standalone loan. Only words about the forgiveness itself count; a deadline
// in May or an award cap "up to $50,000" is not an uncertainty qualifier.
const NOT_FULL = [
  /\b(?:not|never|no|cannot|can't)\s+(?:be\s+)?(?:\w+\s+){0,2}forgiv/i,
  /\bforgiv\w*\b[^.;]{0,40}\b(?:is|are|was|were)\s+(?:not|no longer)\s+(?:available|offered|provided|possible|guaranteed)\b|\bforgiv\w*\b[^.;]{0,40}\b(?:unavailable|discontinued)\b/i,
  /\bnon ?forgivable\b|\bno (?:loan )?forgiveness\b/i,
  /\b(?:may|might|could|possibly|potentially|eligible to|subject to)\s+(?:be\s+)?(?:\w+\s+){0,2}forgiv/i,
  /\bup to\s+(?:\d{1,3} ?%|half|a portion|a percentage)[^.;]{0,40}\bforgiv/i,
  /\bforgiv\w*\b[^.;]{0,30}\bup to\s+\d{1,3} ?%/i,
  /\bpartial\w*\s+(?:\w+\s+){0,2}forgiv|\bforgiv\w*\s+(?:\w+\s+){0,2}partial/i,
  // A share of the loan, not a percentage in the condition ("if 50% of workers are retained").
  /\b(?:[1-9]|[1-9]\d) ?%\s+(?:of\s+(?:the\s+|each\s+|your\s+)?(?:loan|principal|balance|amount|award)\s+)?(?:(?:is|are|will|may|can|be|gets?)\s+){0,3}forgiv/i,
  /\bforgiv\w*\s+(?:(?:of|for|at|by|up to|only|is|are|limited to|capped at)\s+){0,3}(?:[1-9]|[1-9]\d) ?%(?!\s+of\s+(?:the\s+)?(?:\w+\s+)?(?:workers|employees|jobs|staff|positions|payroll|headcount|residents|units|participants|students))/i,
  /\bforgiv\w*\s+(?:of\s+)?(?:the\s+)?(?:accrued\s+)?(?:interest|fees?)\b|\b(?:interest|fees?)(?:\s+and\s+fees?)?\s+(?:only\s+)?(?:is|are|will be)?\s*forgiv|\b(?:interest|fee)[- ]only\b/i,
  /\bprincipal\b[^.;]{0,40}\b(?:must|will|shall|is to|has to)\s+be\s+repaid\b|\brepay(?:ment of)?\s+(?:the\s+)?principal\b|\bprincipal\s+(?:is|remains)\s+(?:due|payable|repayable)\b|\b(?:remaining|outstanding|unforgiven)\s+(?:balance|principal|amount|portion)\b[^.;]{0,60}\b(?:repaid|repay|due|payable)/i,
  /\b(?:bundled|paired|combined|together|coupled|packaged)\s+with\b[^.;]{0,60}\b(?:loans?|financing|borrowing)\b|\bin conjunction with\b[^.;]{0,40}\bloans?\b|\bplus\s+(?:a|an)\s+(?:\w+\s+){0,3}loan\b|\balongside\s+(?:a|an)\s+(?:\w+\s+){0,3}loan\b/i,
  /\b(?:mandatory|required|compulsory|additional|second|companion)\s+(?:\w+\s+){0,2}(?:loans?|borrowing|financing)\b|\bmust\s+(?:also\s+)?(?:take|accept|obtain|borrow|close on)\b[^.;]{0,40}\bloan/i,
  /\bloan guarantees?\b|\bguaranteed loans?\b|\bequity (?:investment|financing|stake)\b|\bcredit lines?\b|\blines? of credit\b|(?<!non )\brepayable\b/i,
];

/** Require affirmative full principal forgiveness on a standalone program. */
export function fullyForgivable(text: string): boolean {
  const value = plain(text);
  if (!FORGIVENESS_STATEMENT.test(value)) return false;
  // Repayment owed only when the forgiveness conditions are not met ("must be
  // repaid if inspection fails") leaves the forgiveness full.
  // Only a repayment clause that itself depends on the failed condition is set
  // aside: "…repaid in monthly installments, and penalties apply if inspection
  // fails" still owes the principal.
  // Repayment or a denial owed only when the forgiveness conditions fail
  // ("must be repaid if inspection fails", "If inspection fails, it cannot be
  // forgiven") is removed; everything else, punctuation included, stays as
  // written, so "…available after inspection, but not guaranteed" and
  // "…repaid in monthly installments, and penalties apply if…" still count.
  const terms = value.split(/((?<=[.!?])\s+|;\s*)/)
    .map((clause, index) => index % 2 ? clause : CONDITIONAL_OBLIGATIONS.reduce((rest, pattern) => rest.replace(pattern, ' '), clause))
    .join('');
  // The promise of full forgiveness must survive: a conditional denial alone
  // ("will not be forgiven in full if inspection fails") promises nothing.
  if (!FORGIVENESS_STATEMENT.test(terms)) return false;
  if (NOT_FULL.some((pattern) => pattern.test(terms))) return false;
  // Full forgiveness must be confirmed in both directions: "Full loan forgiveness is not available".
  if (/\b(?:full|100 ?%) (?:loan )?forgiveness\b[^.;]{0,40}\b(?:not|no longer|never)\b/i.test(terms)) return false;
  // A standalone loan: any grant in the notice makes it a mixed program,
  // which is never relabeled as a loan (its grant is handled on its own).
  return !grantOffered(value);
}

// An actual grant component, not "grants" as a verb ("if the city grants
// occupancy approval"), a statement that none is offered, or a loan that
// converts to a grant.
function grantOffered(text: string): boolean {
  const rest = text
    .replace(/\bconverts? (?:in)?to a grant\b|\b(?:is|are) not a grant\b|\bnot a grant\b/gi, ' ')
    // None offered at all; "No grants are offered without a matching loan" still offers one in a package.
    .replace(/\b(?:no grants? (?:is |are )?(?:offered|available|provided|included|awarded)|grants? (?:is |are )?not (?:offered|available|provided|included))\b(?!\s+(?:without|unless|except|other than|apart from|separately|independently|alone|by (?:itself|themselves)|on (?:its|their) own))/gi, ' ')
    // The verb: a subject, "grants", then its object ("the city grants occupancy
    // approval"). "State grants" and "Grant approval letters" stay grants.
    .replace(/\b(?:the\s+\w+|it|which|that|who)\s+grants\s+(?:(?:an?|the|its|their)\s+)?(?:(?:final|zoning|building|occupancy|formal|written|prior|planning|land use|conditional|site|design)\s+){0,2}(?:approval|occupancy|permission|access|waivers?|extensions?|exemptions?|rights?|consent|variances?|permits?|certification|certificates?|licen[cs]es?|clearance|authori[sz]ation)\b/gi, ' ');
  return /\bgrants?\b/i.test(rest);
}

const FAILED = String.raw`(?:fail\w*|not (?:met|satisfied|completed|maintained|retained|fulfilled)|default\w*|breach\w*|terminat\w*|sell\w*|sold|sale|transfer\w*|leave\w*|moves?|moved|ceases?|withdraw\w*|violat\w*)`;
const MET = String.raw`(?:met|satisfied|completed|maintained|retained|fulfilled|pass(?:es|ed)?|succeeds?)`;
// A failure that triggers the obligation: "if inspection fails", "on default",
// "unless requirements are met". "Unless inspection fails" reverses it and is
// never a failure-only condition.
const ON_FAILURE = String.raw`(?:(?:if|should|in the event (?:of|that)|upon|on|when)\b[^.;]*?\b${FAILED}\b|unless\b[^.;]*?(?<!not )\b${MET}\b)`;
const OBLIGATION = String.raw`(?:(?:must|will|shall|is to|has to)\s+(?:also\s+)?be\s+repaid|(?:must|will|shall|has to|have to)\s+(?:also\s+)?repay\b|(?:is|are|becomes?)\s+(?:repayable|due)|(?:cannot|can't|will not|won't|is not|isn't|may not)\s+be\s+(?:\w+\s+)?forgiven(?:\s+in full)?|(?:is|are)\s+not\s+forgiven(?:\s+in full)?)`;
const CONDITIONAL_OBLIGATIONS = [
  // "…must be repaid if residency, income, and employment requirements are not met"
  // Allow longer repayment modifiers, but never jump across an independent
  // conjunction or punctuation to borrow a condition from another obligation.
  new RegExp(String.raw`(?:\b(?:the\s+)?(?:principal|loan|balance|funds?|amount|it|this|award|borrowers?|recipients?|applicants?|owners?|they)\b[^.;,]{0,30}?)?\b${OBLIGATION}(?:\s+(?!(?:and|or|but|yet|however|if|unless|should|when|upon|on)\b)\w+){0,12}?\s+${ON_FAILURE}[^.;,]*`, 'gi'),
  // "If inspection fails, the principal and interest must be repaid"; "Upon default, …"
  new RegExp(String.raw`^\s*${ON_FAILURE}[^,.;]*,\s*[^,.;]{0,40}?\b${OBLIGATION}\b[^,.;]*`, 'gi'),
];

/** The condition attached to the forgiveness statement itself, or nothing when the statement gives none. */
export function forgivenessCondition(text: string): string | undefined {
  const value = plain(text);
  if (!fullyForgivable(value)) return undefined;
  const sentence = value.split(/(?<=[.!?;])\s+/).find((part) => FORGIVENESS_STATEMENT.test(part));
  const statement = sentence?.match(FORGIVENESS_STATEMENT);
  if (!sentence || !statement || statement.index === undefined) return undefined;
  const marker = String.raw`\b(?:after|upon|if|when|once|provided(?: that)?|as long as|so long as)\s+`;
  // The clause that follows the forgiveness statement ("…forgivable loan if five
  // jobs are retained"), else one that leads into it ("Upon five years of service, the loan is forgiven in full").
  const after = sentence.slice(statement.index + statement[0].length).match(new RegExp(`${marker}([^.;]+)`, 'i'))?.[1];
  const before = sentence.slice(0, statement.index).match(new RegExp(`(?:^|[,;]\\s*)${marker}([^,;]+),[^,;]*$`, 'i'))?.[1];
  return (after ?? before)?.trim().replace(/[.!?]+$/, '') || undefined;
}

const INDEPENDENT = String.raw`(?:stand[- ]alone|independent|separate|grant[- ]only)`;
const NO_SEPARATE_GRANT = new RegExp(String.raw`\b(?:no ${INDEPENDENT} grants?|no grant[- ]only (?:option|track|application)|${INDEPENDENT} grants? (?:is |are )?(?:unavailable|not (?:available|offered)|no longer (?:available|offered))|grant[- ]only (?:option|track|application) (?:is |are )?(?:unavailable|not (?:available|offered))|(?:loan|borrowing) (?:is )?(?:mandatory|required)|requires? borrowing|mandatory (?:borrowing|loans?|financing)|requires? (?:a |an? |the )?(?:(?:interest[- ]free|zero[- ]interest|no[- ]interest|qualified|matching|minimum) )?(?:loan|loans?|financing)|must (?:also )?(?:borrow|take out)|only with (?:a |an? )?(?:(?:interest[- ]free|qualified) )?loan|cannot (?:be )?(?:apply|applied for) separately)\b`, 'i');
const SEPARATE_GRANT = new RegExp(String.raw`\b(?:grants? (?:may be|can be|is|are) (?:awarded|available|requested|applied for) (?:separately|independently)|apply (?:separately )?for (?:the |a )?grants? (?:separately|independently|alone|without borrowing)|${INDEPENDENT} grants?|grant[- ]only (?:option|track|application))\b`, 'i');

export function separateGrant(text: string): boolean {
  const value = plain(text);
  if (NO_SEPARATE_GRANT.test(value)) return false;
  return SEPARATE_GRANT.test(value);
}

export function isFundingDiscoveryTask(request: string): boolean {
  return isFundingDiscoveryRequest(request) && taskGoal(request) === 'discover';
}

export function isFundingDiscoveryRequest(request: string): boolean {
  // Comparing software is ordinary research, not finding an actual award.
  if (/\b(?:compare|review|what is|alternatives to)\b/i.test(request)
    && /\b(?:grant[- ](?:search|writing|management)\s+(?:software|platforms?|tools?)|instrumentl|grantable)\b/i.test(request)) return false;
  return bids.test(request) || /\b(?:grants?|funding|funders?|nofos?|philanthrop\w*|corporate giving|contract\s+opportunit\w*|forgivable\s+loans?|loan forgiveness|fellowships?|sbir|sttr)\b/i.test(request);
}

export type FundingQueryKind = 'grant' | 'procurement' | 'forgivable_loan';

/** What kind of funding a search is for, so the engine is asked the right question. */
export function fundingQueryKind(request: string): FundingQueryKind {
  const query = request.replace(/\b(?:no|without|exclude|excluding|not)\s+(?:public |commercial )?(?:bids?|contracts?|loans?|grants?|procurement)\b/gi, '');
  if (/\bforgivable\s+loans?\b|\bloan\s+forgiveness\b/i.test(query)) return 'forgivable_loan';
  if (new RegExp(String.raw`\b(?:rf[pqi]s?|ifbs?|solicitations?|${TENDER}|subcontract\w*|procurement|bids?|invitations?\s+(?:for|to)\s+bid|contract(?:s|ing)?\b|b2[gb]|sources\s+sought|vendor\s+opportunit\w*)\b`, 'i').test(query)
    && !/\b(?:grants?|nofos?|notices? of funding)\b/i.test(query) && !charity.test(query)) return 'procurement';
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
 * The funding goal of a request, for a public search engine: the assistant's
 * command prefix, output instructions and the user's contact details are left
 * out; the goal's own words stay in order so the engine sees the real topic.
 */
function removeLabeledPrivateValues(text: string): string {
  const label = /\b(?:my |our )?(?:phone(?: number)?|telephone(?: number)?|mobile(?: number)?|account(?: number)?|credit card(?: number)?|social security(?: number)?|ssn(?: number)?|tax id|ein)\b/gi;
  let value = text;
  let match: RegExpExecArray | null;
  while ((match = label.exec(value))) {
    let end = label.lastIndex;
    while (end < value.length && /\s|:|=|#/.test(value[end]!)) end++;
    if (end < value.length && /^is\b/i.test(value.slice(end))) {
      end += 2;
      while (end < value.length && /\s|:|=|#/.test(value[end]!)) end++;
    }
    const numberStart = end;
    while (end < value.length && /[\d\s+().‐‑‒–—−-]/.test(value[end]!)) end++;
    if (/\d/.test(value.slice(numberStart, end))) {
      value = `${value.slice(0, match.index)}${value.slice(end)}`;
      label.lastIndex = 0;
    }
  }
  return value;
}

export function fundingTopic(request: string): string {
  return removeLabeledPrivateValues(request)
    .replace(/\b(?:(?:my|our)\s+(?:email|e-mail|phone|ein|tax id|password|account number)(?:\s+address)?(?:\s+is\b|\s*[:=])?|(?:email|e-mail|phone|ein|tax id|password|account number)(?:\s+address)?(?:\s+is\b|\s*[:=]))(?:\s*\S+)?/gi, ' ')
    // Unlabeled SSNs look like nine digits, with or without separators.
    // Redact conservatively before truncating a public funding query.
    .replace(/\S+@\S+|https?:\/\/\S+|\b\d{2}-\d{7}\b|\b\d{3}[\s.‐‑‒–—−-]+\d{2}[\s.‐‑‒–—−-]+\d{4}\b|\b\d{9,10}\b|\b\d{3}[ .-]\d{3}[ .-]\d{4}\b/gi, ' ')
    .replace(/\b(?:and |then )?(?:show|give|tell|list|include|provide|save|summari[sz]e|draft|write|rank|explain|return|send)\s+(?:me |us )?(?:the |a |their )?(?:application links?|deadlines?|links?|results?|proposals?|summary|table|next steps?|them|these|how to apply)(?:\s+(?:and|with)\s+(?:the |their )?(?:application links?|deadlines?|links?|amounts?|eligibility|summary))?\b/gi, ' ')
    .replace(/^\s*(?:(?:please|hi|hello|hey)[,\s]+)?(?:(?:could|can|would|will) you\s+(?:please\s+)?)?(?:help (?:me|us)\s+(?:to\s+)?)?(?:please\s+)?(?:find|search(?: the web)?(?: for)?|look for|show me|get me|locate|identify|i(?:'m| am) looking for|i (?:need|want)(?: to find)?|we (?:need|want)(?: to find)?)\s+(?:me |us )?/i, '')
    .replace(/\s+that (?:we|i) can apply for\b/gi, ' ')
    .replace(/[,;?!]+|[.]+$/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 180);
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
  if (!fundingOnly) return query;
  const exclusions = siteExclusions ? ' -site:instrumentl.com -site:grantable.co -site:grantwatch.com -site:grantstation.com -site:grantforward.com -site:fundsforngos.org' : '';
  // A request that was only an address or contact details leaves no topic; the
  // original text never goes to the engine in its place.
  const topic = fundingTopic(query);
  if (!topic) return `${SUFFIX.grant}${exclusions}`;
  const kind = fundingQueryKind(topic);
  const scope = opportunityScope(topic);
  const guidance = kind === 'forgivable_loan' ? SUFFIX.forgivable_loan
    : scope === 'bids' || kind === 'procurement' ? SUFFIX.procurement
    : scope === 'both' ? 'official grants or procurement opportunities'
    : charity.test(topic) ? 'official philanthropic grant eligibility' : SUFFIX.grant;
  return `${topic} ${guidance}${exclusions}`;
}
