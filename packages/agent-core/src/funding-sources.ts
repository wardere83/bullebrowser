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
const BID = String.raw`(?:(?:commercial|supplier|vendor|contract|construction|public|government|federal|state|county|city|municipal|agency|school|b2g|b2b|sealed|competitive|open)\s+(?:(?!(?:of|my|our|your|his|her|their|its|the|a|an|and|or|but|yet|with|for|from|to|auction\w*|ebay|game\w*|gaming|fantasy|poker|collectibles?)\b)[\w-]+\s+){0,3}bids?|bids?\s+(?:opportunit\w*|for|solicitations?|notices?|deadlines?|due)|invitations?\s+(?:for|to)\s+bid)`;
const bids = new RegExp(String.raw`\b(?:procurement|${TENDER}|${BID}|rfps?|rfqs?|rfis?|ifbs?|solicitations?|subcontracts?|subcontracting|b2g|requests?\s+for\s+(?:proposals?|quotations?|qualifications?|information|bids?)|sources\s+sought|contracts?\s+opportunit\w*)\b|\b(?:government|public|commercial|corporate|private|federal|state|city|county|school district|b2b)\b.{0,48}\bcontracts?\b`, 'i');
// An ordinary auction bid can occur next to "for" without a purchasing
// organization. Remove that local phrase, not independently requested RFPs.
function withoutAuctionBids(value: string): string {
  return value.replace(/\b(?:ebay|auction\w*|game\w*|gaming|fantasy|poker)\b(?:\s+(?!(?:and|or|but)\b)[\w-]+){0,2}\s+bids?\b|\bbids?\s+(?:for|on)\s+(?:(?!(?:and|or|but)\b)[\w-]+\s+){0,2}(?:ebay|game\w*|gaming|fantasy|poker)\b/gi, ' ');
}
const charity = /\b(?:philanthrop\w*|charitable|foundations?|corporate giving)\b/i;

// Remove the procurement words that are themselves qualified by a grant.
// The remaining request may still name an independently requested bid.
const GRANT_WORK = String.raw`(?:management|writing|administration|advisory|consulting|tracking|research|monitoring|reporting|processing|evaluation|accounting|software|systems?|services?|support|tools?|platforms?|applications?\s+(?:software|systems?|services?|support|tools?|platforms?))`;
// A grant used to modify a service/software noun is not itself a funding
// instrument. Match the complete grant noun, without a backtracking plural.
const GRANT_INSTRUMENT = String.raw`grants?\b(?![ -]+${GRANT_WORK}\b)`;
const SIMPLE_INSTRUMENT_EXCLUSION = new RegExp(String.raw`\b(?:no|without|exclude|excluding|not)\s+(?:public |commercial )?(?:bids?|contracts?|loans?|${GRANT_INSTRUMENT}|procurement)\b`, 'gi');
const GRANT_SERVICE = new RegExp(String.raw`\bgrants?[ -]+(?=${GRANT_WORK}\b)`, 'gi');
const SERVICE_SOLICITATION_PREFIX = new RegExp(String.raw`\b(?:grants?|funding)[ -]+(?=(?:rfps?|rfqs?|rfis?|solicitations?|requests?\s+for\s+proposals?)\s+for\s+(?:the\s+)?(?:grants?|funding)[ -]+${GRANT_WORK}\b)`, 'gi');
const GRANT_SOLICITATION = new RegExp(String.raw`\b(?:grants?|funding)[ -]+(?:rfps?|rfqs?|rfis?|solicitations?|requests?\s+for\s+proposals?)\b(?!\s+for\s+(?:the\s+)?(?:grants?|funding)[ -]+${GRANT_WORK}\b)|\b(?:rfps?|rfqs?|rfis?|solicitations?|requests?\s+for\s+proposals?)\s+for\s+(?:the\s+)?(?:(?!(?:and|or|but|yet|however|services?|management|procurement|support)\b)[\w-]+\s+){0,4}?grants?\b(?![ -]+${GRANT_WORK}\b)`, 'gi');

function requestedScopeKinds(request: string): { procurement: boolean; grants: boolean } {
  const topic = request.replace(SIMPLE_INSTRUMENT_EXCLUSION, '');
  const qualified = topic.replace(SERVICE_SOLICITATION_PREFIX, '').replace(GRANT_SOLICITATION, 'grant');
  const unqualified = withoutAuctionBids(qualified);
  const procurement = bids.test(unqualified) || /\b(?:and|or|alongside|as well as)\s+(?:[\w-]+\s+){0,4}bids?\b/i.test(unqualified);
  const grants = /\b(?:grants?|nofos?|fellowships?|forgivable\s+loans?|loan\s+forgiveness)\b/i.test(qualified.replace(GRANT_SERVICE, ' ')) || charity.test(topic) || /\bfunding\s+(?:and|or|alongside|as well as)\b|\b(?:and|or|alongside|as well as)\s+funding\b/i.test(qualified);
  // A generic "janitorial bids Ohio" request is still procurement; do
  // not treat auction bids or an explicit mixed grant request as such.
  // Generic auction/game actions are not the terse supplier searches this
  // fallback is meant to recover. Explicit buying-organization evidence is
  // handled above and remains eligible even alongside an auction phrase.
  const ordinaryBid = /\b(?:auction\w*|ebay|poker|gaming|fantasy)\b|\b(?:place|make|raise|increase|lower|win|winning|highest|outbid|my|your|our|their)\s+(?:(?:a|an|the|new|current|last|next|own)\s+)?bids?\b|\bbids?\s+on\b|\bhow\s+to\s+bid\b/i.test(unqualified);
  const fallback = !grants && !procurement && !ordinaryBid && /\bbids?\b/i.test(unqualified) && fundingQueryKind(qualified) === 'procurement';
  return { procurement: procurement || fallback, grants };
}

export function opportunityScope(request: string): 'bids' | 'grants' | 'both' {
  const { procurement, grants } = requestedScopeKinds(request);
  if (procurement && !grants) return 'bids';
  if (grants && !procurement) return 'grants';
  return 'both';
}

// Only split independent issuer clauses; "not yet offer" is a verb phrase,
// and "schools and nonprofits" is a coordinated applicant group.
const OFFER_CLAUSE = /\n+|(?<=[.!?;])\s+|,\s*(?:but|yet|however)\b[,]?\s+|\s+(?:but|however)\s+|\s+yet\s+(?=(?:[\w-]+\s+){1,5}(?:may|can|must|will|are|is|offer|provide)\b)/i;
const OFFER_COORDINATOR = /((?:(?:,\s*|\s+)(?:and|or)\s+|,\s*)(?=(?:[\w-]+\s+){1,5}(?:may|can|must|will)\s+(?:apply|submit)\b|(?:we|they|the\s+(?:issuer|funder|foundation|program)|grants?|funding|awards?|loans?|solicitations?|bids?)\s+(?:are|is|were|was|will|can|may|do|does|cannot|offer|provide|accept|award)\b))/gi;
const OFFER_PREDICATE = /\b(?:are|is|were|was|will|can|may|must|do|does|cannot|offer\w*|provid\w*|accept\w*|award\w*|funds?|funding|apply)\b/i;
function splitOfferClauses(text: string): string[] {
  return text.split(OFFER_CLAUSE).flatMap(clause => {
    const parts = clause.split(OFFER_COORDINATOR);
    const result: string[] = [];
    let current = parts[0] ?? '';
    for (let i = 1; i < parts.length; i += 2) {
      const next = parts[i + 1] ?? '';
      // An independent clause requires a predicate on both sides. In
      // "No grants, funding, or awards are available" the left side is a
      // noun list, not a predicate; keep the shared denial attached.
      const listOnly = /^\s*no\s+(?:grants?|funding|awards?|loans?|solicitations?|bids?|fellowships?)(?:[\s,]+(?:(?:and|or)\s+)?(?:grants?|funding|awards?|loans?|solicitations?|bids?|fellowships?))*\s*,?\s*$/i.test(current);
      if (!listOnly && OFFER_PREDICATE.test(current)) {
        result.push(current);
        current = next;
      } else current += parts[i] + next;
    }
    result.push(current);
    return result;
  });
}
const OFFER_NOUN = String.raw`(?:grants?|funding|awards?|solicitations?|bids?|loans?|fellowships?)`;
const OFFER_LIST = String.raw`(?:${OFFER_NOUN})(?:\s*(?:,\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+)${OFFER_NOUN})*`;
const DENY_ISSUER = /\b(?:(?:do|does|will|did|is|are|was|were)\s+not|don['’]t|doesn['’]t|isn['’]t|aren['’]t|can['’]t|cannot|never|no longer)\s+(?:yet\s+|currently\s+|now\s+|any longer\s+)?(?:offer|provid|award|fund|accept)\w*\b/i;
const DENY_PASSIVE = new RegExp(String.raw`(?:\bno\s+${OFFER_LIST}\b(?=\s*(?:$|[,.;!?]|\b(?:is|are|was|were|will|offered|available|provided|included|awarded|for|to|without|unless|until|separately|independently|alone)\b))|\b${OFFER_LIST}\s+(?:(?:is|are|was|were|will be)\s+)?(?:unavailable|not\s+(?:available|offered|provided|included|awarded)|no longer\s+(?:available|offered|provided)))`, 'i');
// A requirement the applicant can satisfy (e.g. submit documents) is
// not the same as a program suspended until a future date or further notice.
const SUSPENDED_OFFER = /\b(?:until\s+(?:further notice|(?:a )?(?:new |future )?(?:announcement|notice|funding round)|(?:next|later)\b|(?:the\s+)?(?:applications?|application period|application cycle|funding round|program)\s+(?:reopens?|opens?|resumes?))|pending\s+(?:further notice|(?:a )?(?:new |future )?(?:announcement|notice)))\b/i;
const CONDITIONAL_OFFER = /\b(?:without|unless|except|other than|apart from|if)\b|\buntil\b[^.;\n]{0,100}\b(?:applicants?|applications?|documents?|documentation|forms?|agreements?|requirements?|certifications?|registration|eligibility|prerequisites?)\b/i;
const APPLICANT_ELIGIBILITY = /\b(?:who|that|which)\b[^.;\n]*\b(?:may|can|must|will|are eligible to)\s+apply\b/i;

const RECIPIENT_CLASS = String.raw`(?:individual applicants?|individuals?|people|persons?|residents?|households?|students?|school districts?|schools?|nonprofits?|organizations?|businesses?|companies|company|municipalities|municipality|government entities|applicants?|entities)`;
const DENIED_RECIPIENT = /\b(?:grants?|funding|awards?)\b(?:\s+(?:(?:is|are|was|were)\s+)?(?:not\s+)?(?:offered|available|provided|awarded))?\s+(?:to|for)\s+([^,.;\n]+)/i;
const REVERSE_RECIPIENT_DENIAL = new RegExp(String.raw`\b(${RECIPIENT_CLASS})\s+(?:are|is)\s+(?:not eligible|ineligible)\s+(?:for|to receive)\s+(?:grants?|funding|awards?)\b`, 'i');
const ELIGIBLE_RECIPIENT = new RegExp(String.raw`\b(${RECIPIENT_CLASS})\s+(?:are\s+(?:also\s+)?eligible\b|(?:may|can)\s+apply\b)`, 'gi');
// A receiving agency or project purpose need not repeat the funding noun.
// Distinguish explicit non-funding application types from ambiguous objects.
// A bare or ambiguous purpose cannot itself turn a denied offer into funding.
const APPLICATION_OBJECT = /\b(?:apply|applying|applications?|eligible)(?:\s+(?:online|[\w-]+ly|in person|now|today|here|again|also|only|through (?:the|our|this) (?:online )?portal|using (?:the|our|this) (?:online )?form)){0,5}\s+(?:for|to receive)\s+([^.;,\n]+)|\bapply(?:\s+(?:online|[\w-]+ly|in person|now|today|here|again|also|only)){0,5}\s+to\s+(?!receive\b)([^.;,\n]+)/i;
const NON_FUNDING_APPLICATION = /^(?:(?:the|a|an|your|their|new|temporary|free|annual|student|local|remote|summer)\s+)*(?:library cards?|memberships?|jobs?|employment|parking permits?|driver'?s? licen[cs]es?|passports?|visas?|credit cards?|library membership|building permits?|admission)\b/i;
const FUNDING_OBJECT = /[$£€]\s*\d|\b(?:USD|CAD|AUD|EUR|GBP|KES|CHF|JPY|ZAR)\s*\d|\b(?:grants?|funds?|funding|awards?|fellowships?|loans?|scholarships?|program(?:me)?s?|opportunit(?:y|ies)|solicitations?|bids?|tenders?|proposals?|rfps?|rfqs?|ifbs?|contracts?)\b/i;
// Inspect each independent instruction, then both application-target
// captures. A "to" phrase can name an agency or an unrelated object; a
// destination may also carry an explicit purpose ("to the district for ...").
function applicationTargets(line: string): string[] {
  const clauses = line.split(/(?:\b(?:and|or|but|while|then)\s+|[,;]\s*)(?=(?:[\w-]+\s+){0,5}(?:apply|applying|applications?|eligible)\b)/i);
  return clauses.flatMap(clause => {
    const object = clause.match(APPLICATION_OBJECT);
    if (!object) return [];
    const target = object[1] ?? object[2] ?? '';
    const purpose = object[2]?.match(/\bfor\s+([^.;,\n]+)/i)?.[1];
    return purpose ? [target.trim(), purpose.trim()] : [target.trim()];
  });
}

function unrelatedTarget(target: string): boolean {
  const unrelated = target.match(NON_FUNDING_APPLICATION);
  if (!unrelated) return false;
  // "Employment grants" is funding; "jobs at the grant office" is not.
  // Only a funding instrument immediately qualifying the object can override
  // the unrelated head noun, not a later incidental mention of funding.
  return !/^\s*(?:(?:retention|creation|training)\s+)?(?:grants?|funding|awards?|fellowships?|loans?|scholarships?)\b/i.test(target.slice(unrelated[0].length));
}

export function unrelatedFundingApplication(line: string): boolean {
  if (/\b(?:library cards?|memberships?|jobs?|employment|parking permits?|driver'?s? licen[cs]es?|passports?|visas?|credit cards?)\s+applications?\b/i.test(line)) return true;
  return applicationTargets(line).some(unrelatedTarget);
}

function fundingApplicationLinked(line: string): boolean {
  if (unrelatedFundingApplication(line)) return false;
  const targets = applicationTargets(line);
  return targets.length === 0 || targets.some(target => FUNDING_OBJECT.test(target));
}

function recipientKey(value: string): string {
  const lower = value.toLowerCase();
  if (lower === 'people') return 'person';
  if (lower === 'businesses') return 'business';
  return lower.replace(/ies$/, 'y').replace(/s$/, '');
}

function recipientRestrictionLinked(clause: string, adjacent: string[]): boolean {
  const restricted = clause.match(DENIED_RECIPIENT)?.[1] ?? clause.match(REVERSE_RECIPIENT_DENIAL)?.[1];
  if (!restricted || /\b(?:any(?:one|body)?|all|every|everyone|nobody|no one)\b/i.test(restricted)) return false;
  const excluded = new Set([...restricted.matchAll(new RegExp(RECIPIENT_CLASS, 'gi'))].map(match => recipientKey(match[0])));
  if (!excluded.size) return false;
  return adjacent.some(line => fundingApplicationLinked(line) && [...line.matchAll(ELIGIBLE_RECIPIENT)].some(match => !excluded.has(recipientKey(match[1]!))));
}

/** Remove unconditional issuer denials, not applicant eligibility or conditional
 *  offers. Used for classification only; preserve original trusted text for quotes.
 */
export function affirmativeFundingText(text: string, mixedPackage = false): string {
  const clauses = splitOfferClauses(text);
  return clauses
    .filter((clause, index) => {
      const issuer = /\b(?:grants?|funding|awards?)\s+(?:are|is)\s+(?:available|offered|provided)\s+(?:to|for)\b/i.test(clause) ? clause.split(/\b(?:who|that|which)\b/i)[0] ?? clause : clause;
      const denied = DENY_ISSUER.test(issuer) || DENY_PASSIVE.test(clause) || REVERSE_RECIPIENT_DENIAL.test(clause);
      if (APPLICANT_ELIGIBILITY.test(clause)) return true;
      if (mixedPackage && /\bgrants?\b/i.test(clause) &&
        (/\b(?:without|unless|until|if|only with|contingent on|subject to)\b[^.;\n]*\b(?:loans?|financing|borrowing)\b/i.test(clause) ||
          /\b(?:separately|independently|alone|by (?:itself|themselves)|on (?:its|their) own)\b/i.test(clause))) return true;
      if (SUSPENDED_OFFER.test(clause) && (DENY_ISSUER.test(clause) || DENY_PASSIVE.test(clause) ||
        /\b(?:suspended|paused|closed|not accepting)\b/i.test(clause))) return false;
      if (CONDITIONAL_OFFER.test(clause) && !/\b(?:even|regardless of|irrespective of)\s+if\b/i.test(clause)) return true;
      if (denied && recipientRestrictionLinked(clause, [clauses[index - 1] ?? '', clauses[index + 1] ?? '', clause])) return true;
      return !denied;
    })
    .map(clause => clause.trim()).filter(Boolean).join('\n');
}

// A funding source is not necessarily the instrument on offer. Remove
// descriptions of an existing grant financing a purchase before classifying it.
const EXISTING_FUNDING_SOURCE = /\b(?:funded|financed|supported|paid for)\s+(?:in part\s+)?(?:by|through|with)\b[^,.;\n]*(?:\bgrants?\b|\bfunding\b)/gi;
const HISTORICAL_PROVIDER = /\b(?:funding|grants?)\s+(?:for|of)\s+[^,.;\n]{1,80}\s+(?:was|were)\s+(?:provided|supplied|awarded)\s+by\b[^,.;\n]*/gi;
const FUNDING_PROVIDER = /\b(?:funding|grants?)\s+(?:for|of)\s+[^,.;\n]{1,80}\s+(?:is|are)\s+(?:provided|supplied)\s+by\b[^,.;\n]*/gi;
// A deadline or explicit applicant eligibility supports an offered award. Do
// not infer that an unrelated application ("apply for a library card") is
// for the funding merely because it appears somewhere on the same page.
const FUNDING_APPLICATION = /\bsubmit\s+(?:an?|the|your|our)?\s*(?:completed\s+)?(?:applications?|proposals?|responses?)\b|(?:^|\n|[.!?;]\s+)(?:the\s+)?(?:applications?|proposals?)\s+(?:are\s+)?(?:due|open|invited|accepted)\b|\beligible\s+[\w-]+(?:\s+[\w-]+){0,4}\s+(?:may|can)\s+apply\b(?!\s+(?:for|to)\b)|\b(?:apply|applications?)\s+(?:for|to receive)\s+(?:[\w-]+\s+){0,4}(?:grants?|funding|awards?)\b|\b(?:grant|funding|award)\s+applications?\s+(?:are\s+)?(?:due|open|invited|accepted)\b/i;
function providerApplicationLinked(offer: string): boolean {
  // The provider and immediately neighboring application evidence must be in
  // the same notice context; unrelated application nouns do not qualify.
  for (const match of offer.matchAll(FUNDING_PROVIDER)) {
    const index = match.index ?? 0;
    const before = offer.slice(0, index).split('\n').slice(-2).join('\n');
    const after = offer.slice(index + match[0].length).replace(/^[.!?;\s]+/, '').split('\n')[0] ?? '';
    if ([before, after].some(line => FUNDING_APPLICATION.test(line) && !unrelatedFundingApplication(line))) return true;
  }
  return false;
}
const GENERIC_OFFER = /\b(?:nonprofits?|schools?|organizations?|businesses?|applicants?)\b[^.;\n]{0,120}\b(?:do not receive|without)\b[^.;\n]{0,50}\bfunding\b[^.;\n]{0,50}\b(?:may|can)\s+apply\b|\b(?:apply|applying|applications? (?:are |is )?(?:invited|accepted|open))\s+(?:for|to receive)\s+(?:[\w-]+\s+){0,4}(?:funding|awards?|fellowships?)\b|\b(?:funding|awards?|fellowships?)\s+(?:are|is|will be|remain)\s+(?:available|offered|open|awarded)\b|\b(?:offers?|provides?|announces?|awards?)\s+(?:[\w-]+\s+){0,4}(?:funding|awards?|fellowships?)\b|\b(?:notice|call|opportunities?)\s+(?:for|of)\s+funding\b|\bfunding opportunit(?:y|ies)\b|\bfunding\s+(?:program|round)\b|\b(?:grant|funding|award)\s+applications?\s+(?:are|is)\s+(?:open|accepted|invited)\b/i;

// A generic guide is not a program announcement. Preserve concrete offer
// clauses elsewhere in the same notice instead of discarding whole pages.
const GUIDANCE_HEADING = /^\s*(?:how to (?:apply|submit|find|search|qualify)|(?:a |the )?(?:guide|guides|tips|advice|instructions|help)\s+(?:to|for|on)|grant application (?:guide|instructions|tips))\b/i;
// Mixed-instrument checks conservatively count grant components. Discovery
// instead needs a current offer or a grant heading with application evidence.
function grantProgramOffered(text: string): boolean {
  const lines = splitOfferClauses(text);
  const application = (line: string) => !unrelatedFundingApplication(line) &&
    /\bsubmit\s+(?:an?|the|your|our)?\s*(?:completed\s+)?(?:applications?|proposals?|responses?)\b|\b(?:applications?|proposals?)\s+(?:are\s+)?(?:due|open|invited|accepted)|\b(?:may|can|must)\s+apply\b|\b(?:apply|eligible|open to|deadline)\b/i.test(line);
  // A notice heading can be followed by several award, budget or term
  // details before the application instruction. Walk only those notice
  // details; never cross an unrelated application, another instrument, or
  // unrelated page content to borrow the latter's application evidence.
  const noticeDetail = /^\s*(?:(?:maximum|minimum|total|individual|per[- ]applicant|per[- ]award)\s+(?:grant\s+)?(?:award|amount|funding|budget|grant|request)|(?:grant\s+)?(?:awards?(?:\s+of|\s+(?:amount|range|size|ceiling|value|limit|details?))|amount(?:\s+available)?|funding\s+(?:amount|range|ceiling)|matching\s+funds?|cost[- ]shar\w*|project\s+(?:period|duration)|period\s+of\s+performance|grant\s+(?:amount|range|ceiling|duration))|(?:up\s+to\s+)?[$£€]\s*\d)\b/i;
  const scopedApplication = (index: number, direction: -1 | 1) => {
    for (let offset = index + direction; offset >= 0 && offset < lines.length; offset += direction) {
      const part = lines[offset]!;
      if (unrelatedFundingApplication(part) || unrelatedTarget(part) ||
          bids.test(withoutAuctionBids(part).replace(GRANT_SOLICITATION, 'grant'))) return false;
      if (application(part)) return true;
      if (!noticeDetail.test(part)) return false;
    }
    return false;
  };
  return lines.some((line, i) => {
    if (GUIDANCE_HEADING.test(line) || (!grantOffered(plain(line), true) && !/\bfellowships?\b/i.test(line)) || /\b(?:(?:guide|guides|advice|tips)\s+(?:to|for|on)\s+(?:[\w-]+\s+){0,3}grants?|grant[- ](?:writing|management|administration|consulting|tracking|services?|software|guides?))\b/i.test(line)) return false;
    const issuer = line.split(/\b(?:who|that|which)\b/i)[0] ?? line;
    const priorAward = /\b(?:received|was awarded|were awarded|previously awarded|past grants?)\b/i.test(issuer);
    if (priorAward) return false;
    if (/\b(?:grants?\s+(?:are|is|will be|may be|can be)\s+(?:available|open|offered|awarded|provided|issued)|(?:offers?|provides?|announces?|awards?)\s+(?:[\w-]+\s+){0,4}grants?|grants?\s+(?:support|fund|help|cover|provide)\b|grants?\s+for\s+[^.;\n]{1,80}\s+(?:are|is)\s+awarded\b|grant\s+(?:rfps?|solicitations?)\b)/i.test(line)) return true;
    // Instructions can support a neighboring program heading but do not
    // themselves establish that a particular grant is being offered.
    if (/^\s*(?:(?:grant|funding)\s+)?applicants?\s+(?:must|should|need|are required|can)\b|^\s*submit\s+(?:an?|the|your)\s+(?:grant\s+|funding\s+)?application\b/i.test(line)) return false;
    return application(line) || scopedApplication(i, -1) || scopedApplication(i, 1);
  });
}

/** Classify an issuer's offer, not the requester's search or incidental funding. */
export interface FundingInstruments { grant: boolean; procurement: boolean; forgivableLoan: boolean }

function singleOfferKinds(text: string): FundingInstruments {
  const offer = affirmativeFundingText(text).replace(EXISTING_FUNDING_SOURCE, ' ').replace(HISTORICAL_PROVIDER, ' ').replace(/\b(?:grants?|funding)[ -]+funded\b/gi, ' ');
  const provider = offer.replace(FUNDING_PROVIDER, ' ');
  const identifiesAward = provider !== offer && providerApplicationLinked(offer);
  const unqualified = withoutAuctionBids(offer).replace(GRANT_SOLICITATION, 'grant');
  const procurement = bids.test(unqualified);
  const grantProvider = provider.replace(SERVICE_SOLICITATION_PREFIX, '').replace(GRANT_SOLICITATION, 'grant');
  const grantContext = (procurement ? grantProvider.replace(GRANT_SERVICE, ' ') : grantProvider)
    .split('\n').filter(line => !GUIDANCE_HEADING.test(line)).join('\n');
  const forgivableLoan = !procurement && fullyForgivable(offer) && fullyForgivable(text);
  const genericGrant = !hasFinancing(text) || separateGrant(text);
  const grant = !forgivableLoan && (grantProgramOffered(grantContext) ||
    (genericGrant && (/\b(?:nofos?|notices? of funding|sbir|sttr)\b/i.test(offer) ||
      (!procurement && (identifiesAward || GENERIC_OFFER.test(grantContext))))));
  return { grant, procurement, forgivableLoan };
}

// A new explicit procurement notice or independent non-procurement offer
// starts a section. Generic funding terms inherit their existing context,
// and grant/loan components remain together to preserve package validation.
function independentOfferSections(text: string): string[] {
  const lines = text.split(/\n+|(?<=[.!?])\s+/);
  const sections: string[][] = [];
  let section: string[] = [];
  let kind: 'procurement' | 'funding' | undefined;
  for (const line of lines) {
    const local = singleOfferKinds(line);
    const explicitFunding = local.forgivableLoan ||
      (/\b(?:grants?|fellowships?)\b/i.test(line) && local.grant) ||
      (!local.procurement && /^(?:(?:[\w-]+\s+){0,4})?loans?\s+(?:program|opportunity|fund)\b/i.test(line));
    const next = local.procurement ? 'procurement' : explicitFunding ? 'funding' : undefined;
    if (kind && next && kind !== next) {
      sections.push(section);
      section = [];
    }
    if (next) kind = next;
    section.push(line);
  }
  if (section.length) sections.push(section);
  return sections.map(parts => parts.join('\n'));
}

export function fundingOfferKinds(text: string): FundingInstruments {
  const sections = independentOfferSections(text);
  if (sections.length <= 1) return singleOfferKinds(text);
  return sections.map(singleOfferKinds).reduce((combined, local) => ({
    grant: combined.grant || local.grant,
    procurement: combined.procurement || local.procurement,
    forgivableLoan: combined.forgivableLoan || local.forgivableLoan,
  }), { grant: false, procurement: false, forgivableLoan: false });
}

export function fundingOfferMatchesScope(text: string, scope: ReturnType<typeof opportunityScope>): boolean {
  const offered = fundingOfferKinds(text);
  return (scope !== 'grants' && offered.procurement) || (scope !== 'bids' && (offered.grant || offered.forgivableLoan));
}

/** Keep requested instruments independent of the broad search-engine scope. */
export function requestedFundingInstruments(request: string, { defaultGrantOnly = false } = {}): FundingInstruments {
  const instrument = String.raw`(?:(?:ordinary|public|commercial|government|fully|100%|completely|forgivable)\s+)*(?:${GRANT_INSTRUMENT}|loans?|bids?|contracts?|procurement|rfps?)`;
  const exclusion = new RegExp(String.raw`\b(?:no|without|exclude|excluding|not)\s+(${instrument}(?:\s*(?:,\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+)${instrument})*)\b`, 'gi');
  // A prior-recipient restriction is not an instruction to exclude that
  // instrument from search. Keep the applicant's history in the query.
  const isInstrumentExclusion = (match: RegExpMatchArray): boolean => {
    const start = match.index ?? 0;
    const before = request.slice(0, start);
    const after = request.slice(start + match[0].length);
    return !/\b(?:received|obtained|secured|awarded|held|had|got|accepted|earned)\s*$/i.test(before) &&
      !/\b(?:for|to|among)\s+(?:eligible\s+)?(?:nonprofits?|schools?|organizations?|businesses?|applicants?|companies|individuals?)\s+(?:with\s+)?$/i.test(before) &&
      !/^\s+(?:before|previously|yet|so far|in (?:the )?(?:past|last|previous)\b|to date)\b/i.test(after);
  };
  const exclusions = [...request.matchAll(exclusion)].filter(isInstrumentExclusion);
  const excluded = exclusions.map(match => match[1] ?? '').join(', ');
  const excludedGrant = /\bgrants?\b/i.test(excluded);
  const excludedLoan = /(?<!ordinary )\bloans?\b/i.test(excluded);
  const excludedProcurement = /\b(?:bids?|contracts?|procurement|rfps?)\b/i.test(excluded);
  const positive = exclusions.slice().reverse().reduce((value, match) => { const start = match.index ?? 0; return value.slice(0, start) + ' ' + value.slice(start + match[0].length); }, request);
  const loanRequested = /\b(?:forgivable\s+loans?|loan\s+forgiveness)\b/i.test(positive);
  const independent = positive.replace(SERVICE_SOLICITATION_PREFIX, '').replace(GRANT_SERVICE, ' ').replace(GRANT_SOLICITATION, 'grant');
  const coordinatedGrant = /(?:\b(?:grants?|funding|nofos?|fellowships?)\b[^,;]{0,70}(?:,\s*)?\b(?:and|or|alongside|as well as)\s+(?:fully\s+|100%\s+)?forgivable\s+loans?)|(?:\b(?:and|or|alongside|as well as)|,)\s+(?:official\s+)?(?:grants?|funding|nofos?|fellowships?)\b/i.test(independent);
  const scope = opportunityScope(positive);
  return {
    grant: scope !== 'bids' && !excludedGrant && (!loanRequested || coordinatedGrant),
    procurement: scope !== 'grants' && !excludedProcurement && (!defaultGrantOnly || requestedScopeKinds(positive).procurement),
    forgivableLoan: scope !== 'bids' && !excludedLoan,
  };
}

/** Attach evidence to its nearest explicit notice heading, not a different
 *  instrument on the same page. A neutral sentence inherits the section it is
 *  in; a new grant or procurement heading changes the kind. */
export function matchingFundingEvidence(text: string, requested: FundingInstruments, preserveNoticeWide: (line: string) => boolean): string {
  const offered = fundingOfferKinds(text);
  const match = (kinds: FundingInstruments) => (kinds.grant && requested.grant) ||
    (kinds.procurement && requested.procurement) || (kinds.forgivableLoan && requested.forgivableLoan);
  if (!match(offered)) return '';
  const sections = independentOfferSections(text);
  if (sections.length > 1) {
    return sections.flatMap(section => match(singleOfferKinds(section)) ? [section] :
      section.split('\n').filter(preserveNoticeWide)).join('\n');
  }
  if (Number(offered.grant) + Number(offered.procurement) + Number(offered.forgivableLoan) === 1) return text;
  const lines = text.split(/\n+|(?<=[.!?])\s+/);
  let section: FundingInstruments | undefined;
  const selected: string[] = [];
  for (const line of lines) {
    const local = fundingOfferKinds(line);
    if (local.procurement || local.grant || local.forgivableLoan) section = local;
    else if (offered.grant && !GUIDANCE_HEADING.test(line) &&
      /\b(?:grants?|fellowships?)\b/i.test(line) &&
      !/\b(?:funded by|received|was awarded|were awarded|grant management|grant writing)\b/i.test(line)) {
      section = { grant: true, procurement: false, forgivableLoan: false };
    }
    if (section && match(section)) selected.push(line);
    // A notice-wide cancellation is binding across every section.
    else if (preserveNoticeWide(line)) selected.push(line);
  }
  return selected.join('\n');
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
  if (bids.test(value) || !hasFinancing(value) || fullyForgivable(text)) return false;
  if (/\bgrants?\b/i.test(value)) {
    return NO_SEPARATE_GRANT.test(value);
  }
  return REPAYMENT_TERMS.test(value) || NOT_FULL.some((pattern) => pattern.test(value));
}

const FORGIVENESS_STATEMENT = /\b(?:fully|100 ?%|one hundred percent|completely|entirely) forgivable loans?\b|\bloans?\b[^.;]{0,60}\b(?:fully|100 ?%|completely|entirely) (?:forgivable|forgiven)\b|\b(?:loans?|principal|balance)\s+(?:is|are|will be|shall be)\s+(?:(?:fully|entirely|completely|100\s?%|one hundred percent)\s+forgiven\b|forgiven\s+(?:entirely\b|completely\b|100\s?%(?!\d|\.\d)|one hundred percent\b))|\bforgiven in (?:full|its entirety)\b|\b(?:full|100 ?%) (?:loan )?forgiveness\b|\b(?:100\s?%|one hundred percent)\s+(?:of\s+(?:the\s+)?(?:loan|principal|balance|amount)\s+)?(?:(?:is|will be|shall be)\s+)?forgiven\b|\b(?:entire|whole|full) (?:loan|balance|principal)\s+(?:is|will be|was|shall be)\s+forgiven\b|\b(?:loan|principal|balance)\b[^.;]{0,60}\bconverts?\s+(?:in full|entirely|completely)\s+(?:in)?to\s+a\s+grant\b/i;

// Statements that make the forgiveness less than the whole principal of a
// standalone loan. Only words about the forgiveness itself count; a deadline
// in May or an award cap "up to $50,000" is not an uncertainty qualifier.
const NOT_FULL = [
  /\b(?:otherwise|else)\s+(?:it|the principal|the balance|the loan)\s+(?:is|remains|will be|must be|shall be)\s+(?:due|payable|repayable|repaid)\b/i,
  /\b(?:not|never|no|cannot|can't)\s+(?:be\s+)?(?:\w+\s+){0,2}forgiv/i,
  /\bforgiv\w*\b[^.;]{0,40}\b(?:is|are|was|were)\s+(?:not|no longer)\s+(?:available|offered|provided|possible|guaranteed)\b|\bforgiv\w*\b[^.;]{0,40}\b(?:unavailable|discontinued)\b/i,
  /\bnon ?forgivable\b|\bno (?:loan )?forgiveness\b/i,
  /\b(?:may|might|could|possibly|potentially|eligible to|subject to)\s+(?:be\s+)?(?:\w+\s+){0,2}forgiv/i,
  /\bup to\s+(?:\d{1,3} ?%|half|a portion|a percentage)[^.;]{0,40}\bforgiv/i,
  /\bforgiv\w*\b[^.;]{0,30}\bup to\s+\d{1,3} ?%/i,
  // Partial shares of the principal, not completion requirements involving
  // a fraction of employees or milestones.
  /\b(?:half|quarter|third|portion|part|fraction)\s+(?:of\s+)?(?:the\s+|each\s+|your\s+)?(?:loan|principal|balance|amount|award)\b[^.;]{0,40}\bforgiv/i,
  /\bforgiv\w*\s+(?:only\s+)?(?:in\s+part|(?:a\s+)?(?:half|quarter|third|portion|part|fraction)\s+of\s+(?:the\s+|each\s+)?(?:loan|principal|balance|amount|award))\b/i,
  /\bpartial\w*\s+(?:\w+\s+){0,2}forgiv|\bforgiv\w*\s+(?:\w+\s+){0,2}partial/i,
  // A share of the loan, not a percentage in the condition ("if 50% of workers are retained").
  /\b(?:[1-9]|[1-9]\d) ?%\s+(?:of\s+(?:the\s+|each\s+|your\s+)?(?:loan|principal|balance|amount|award)\s+)?(?:(?:is|are|will|may|can|be|gets?)\s+){0,3}forgiv/i,
  /\bforgiv\w*\s+(?:(?:of|for|at|by|up to|only|is|are|limited to|capped at)\s+){0,3}(?:[1-9]|[1-9]\d) ?%(?!\s+of\s+(?:the\s+)?(?:\w+\s+)?(?:workers|employees|jobs|staff|positions|payroll|headcount|residents|units|participants|students))/i,
  /\b(?:interest|fees?)\s+(?:only\s+)?(?:is|are|will be|shall be)\s+(?:fully|entirely|completely|100\s?%|one hundred percent)\s+forgiven\b/i,
  /\bforgiv\w*\s+(?:of\s+)?(?:the\s+)?(?:accrued\s+)?(?:interest|fees?)\b|\b(?:interest|fees?)(?:\s+and\s+fees?)?\s+(?:only\s+)?(?:is|are|will be)?\s*forgiv|\b(?:interest|fee)[- ]only\b/i,
  /\b(?:principal|loan|balance)\b[^.;]{0,40}\b(?:must|will|shall|is to|has to)\s+be\s+repaid\b|\brepay(?:ment of)?\s+(?:the\s+)?(?:principal|loan|balance)\b|\b(?:principal|loan|balance)\s+(?:is|remains)\s+(?:due|payable|repayable)\b|\b(?:remaining|outstanding|unforgiven)\s+(?:balance|principal|amount|portion)\b[^.;]{0,60}\b(?:repaid|repay|due|payable)/i,
  /\b(?:bundled|paired|combined|together|coupled|packaged)\s+with\b[^.;]{0,60}\b(?:loans?|financing|borrowing)\b|\bin conjunction with\b[^.;]{0,40}\bloans?\b|\bplus\s+(?:a|an)\s+(?:\w+\s+){0,3}loan\b|\balongside\s+(?:a|an)\s+(?:\w+\s+){0,3}loan\b/i,
  /\b(?:mandatory|required|compulsory|additional|second|companion)\s+(?:\w+\s+){0,2}(?:loans?|borrowing|financing)\b|\bmust\s+(?:also\s+)?(?:take|accept|obtain|borrow|close on)\b[^.;]{0,40}\bloan/i,
  /\bloan guarantees?\b|\bguaranteed loans?\b|\bequity (?:investment|financing|stake)\b|\bcredit lines?\b|\blines? of credit\b|(?<!non )\brepayable\b/i,
];

/** Require affirmative full principal forgiveness on a standalone program. */
export function fullyForgivable(text: string): boolean {
  const value = plain(text);
  if (!FORGIVENESS_STATEMENT.test(value) || !FORGIVENESS_STATEMENT.test(plain(affirmativeFundingText(text)))) return false;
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
  const terms = plain(joinWrappedObligations(text).split(/\n+/).map(plain).join('\n').split(/((?<=[.!?])\s+|;\s*|\n+)/)
    .map((clause, index) => index % 2 ? clause : removeConditionalObligations(clause))
    .join(''));
  // The promise of full forgiveness must survive: a conditional denial alone
  // ("will not be forgiven in full if inspection fails") promises nothing.
  if (!FORGIVENESS_STATEMENT.test(terms)) return false;
  if (NOT_FULL.some((pattern) => pattern.test(terms))) return false;
  // Full forgiveness must be confirmed in both directions: "Full loan forgiveness is not available".
  if (/\b(?:full|100 ?%) (?:loan )?forgiveness\b[^.;]{0,40}\b(?:not|no longer|never)\b/i.test(terms)) return false;
  // A standalone loan: any grant in the notice makes it a mixed program,
  // which is never relabeled as a loan (its grant is handled on its own).
  return !grantOffered(text.split(/\n+/).map(plain).join('\n'));
}

// An actual grant component, not "grants" as a verb ("if the city grants
// occupancy approval"), a statement that none is offered, or a loan that
// converts to a grant.
function grantOffered(text: string, alreadyAffirmative = false): boolean {
  const rest = text
    .replace(/\bconverts?\s+(?:in\s+full\s+|entirely\s+|completely\s+)?(?:in)?to\s+a\s+grant\b|\b(?:is|are) not a grant\b|\bnot a grant\b/gi, ' ')
    // The verb: a subject, "grants", then its object ("the city grants occupancy
    // approval"). "State grants" and "Grant approval letters" stay grants.
    .replace(/\b(?:the\s+\w+|it|which|that|who)\s+grants\s+(?:(?:an?|the|its|their)\s+)?(?:(?:final|zoning|building|occupancy|formal|written|prior|planning|land use|conditional|site|design)\s+){0,2}(?:approval|occupancy|permission|access|waivers?|extensions?|exemptions?|rights?|consent|variances?|permits?|certification|certificates?|licen[cs]es?|clearance|authori[sz]ation)\b/gi, ' ');
  return /\bgrants?\b/i.test(alreadyAffirmative ? rest : affirmativeFundingText(rest.replace(HISTORICAL_PROVIDER, ' '), true));
}

const FAILED = String.raw`(?:fail\w*|not (?:met|satisfied|completed|maintained|retained|fulfilled)|default\w*|breach\w*|terminat\w*|sell\w*|sold|sale|transfer\w*|leave\w*|moves?|moved|ceases?|withdraw\w*|violat\w*)`;
const MET = String.raw`(?:met|satisfied|completed|maintained|retained|fulfilled|pass(?:es|ed)?|succeeds?)`;
// A failure that triggers the obligation: "if inspection fails", "on default",
// "unless requirements are met". "Unless inspection fails" reverses it and is
// never a failure-only condition.
const TRIGGER = String.raw`(?:if|should|in the event (?:of|that)|upon|on|when|unless)`;
const OBLIGATION = String.raw`(?:(?:must|will|shall|is to|has to)\s+(?:also\s+)?be\s+repaid|(?:must|will|shall|has to|have to)\s+(?:also\s+)?repay\b|(?:is|are|becomes?)\s+(?:repayable|due)|(?:cannot|can't|will not|won't|is not|isn't|may not)\s+be\s+(?:\w+\s+)?forgiven(?:\s+in full)?|(?:is|are)\s+not\s+forgiven(?:\s+in full)?)`;
// A conjunction between coordinated repayment objects does not end the
// obligation. A conjunction introducing an independent clause does.
const OBJECT_WORDS = String.raw`(?:\s+(?!(?:and|or|but|yet|however|if|unless|should|when|upon|on)\b)\w+|\s+(?:and|or)\s+(?:the\s+)?(?:principal|interest|fees?|balance|amount|loan))`;
const INDEPENDENT_CONDITION = /(?:,\s*|\s+)(?:but|yet|however|otherwise|else)\b|(?:,\s*|\s+)and\s+(?=(?:failure\b|penalt\w*|(?:(?:the|any|remaining|outstanding|unforgiven)\s+){0,3}(?:principal|loan|balance|borrowers?|recipients?|it|they|this|that)\s+(?:must|will|shall|is|are|have|has|remains?|becomes?)|(?:the\s+)?(?:issuer|funder|lender)\s+(?:must|will|shall|is|are|has|may)))/i;
const CONDITION_LEADING = new RegExp(String.raw`^\s*(${TRIGGER})\b([^;.!?]*?)(?:,\s*|(?<=\b(?:fails|failed|defaults|defaulted|breaches|breached|not met|not satisfied))\s+(?=(?:(?:the|any|remaining|outstanding)\s+){0,3}(?:principal|loan|balance|borrowers?|recipients?|applicants?|it)\b))((?!(?:and|or|but|yet|however)\b)(?:(?!(?:apply|applies|incurs?|fails?|succeeds?|passes?|are|is|was|were|can|may|should|will|shall|must)\b)(?:[$]?\d[\d,]*(?:\.\d+)?%?|[\p{L}\p{M}\p{N}'’-]+)\s+){1,8}\b${OBLIGATION}\b[^,.;]*)`, 'iu');
const CONDITION_TRAILING = new RegExp(String.raw`(?:\b(?:the\s+)?(?:principal|loan|balance|funds?|amount|it|this|award|borrowers?|recipients?|applicants?|owners?|they)\b[^.;,]{0,30}?)?\b${OBLIGATION}${OBJECT_WORDS}{0,12}?\s+(${TRIGGER})\b([^.;]*)`, 'gi');

function failureOnly(marker: string, condition: string): boolean {
  // "does not fail" or "never defaults" is a successful outcome, not a
  // failure trigger. Do not strip such a repayment promise.
  if (new RegExp(String.raw`\b(?:not|never|no|can['’]t|doesn['’]t|didn['’]t|won['’]t|isn['’]t)\s+(?:\w+\s+){0,1}?(?:fail\w*|default\w*|breach\w*|violat\w*|terminat\w*)\b`, 'i').test(condition)) return false;
  // A disjunction admitting successful completion cannot be failure-only.
  if (/\bor\b/i.test(condition) && new RegExp(String.raw`\b(?:pass(?:es|ed)?|succeed(?:s|ed)?|success(?:ful(?:ly)?)?)\b`, 'i').test(condition)) return false;
  const failure = new RegExp(String.raw`\b${FAILED}\b`, 'i');
  const failed = failure.test(condition);
  if (marker.toLowerCase() !== 'unless') {
    const alternatives = condition.split(/\bor\b/i).map(value => value.trim());
    if (alternatives.length === 1 || alternatives.every(value => failure.test(value))) return failed;
    // "residency or income requirements are not met" shares one failure
    // predicate, unlike "inspection fails or at maturity".
    const last = alternatives[alternatives.length - 1] ?? '';
    const sharedPredicate = /\b(?:requirements?|conditions?|criteria|obligations?|milestones?)\s+(?:are|is)\s+not\s+(?:met|satisfied|completed|maintained|retained|fulfilled)\b/i.test(last);
    return sharedPredicate && alternatives.slice(0, -1).every(value =>
      !failure.test(value) && !/\b(?:if|when|upon|on|at|after|before|until|is|are|was|were|will|must|may|can|maturity|due|expires?)\b/i.test(value));
  }
  return !failed && new RegExp(String.raw`(?<!not )\b${MET}\b`, 'i').test(condition);
}

// Join only clear line-wrap continuations of repayment/forgiveness clauses.
// Paragraph breaks, terminal punctuation, and independent statement lines
// remain separate, including a standalone condition that governs penalties.
function joinWrappedObligations(text: string): string {
  const lines = text.split(/\r?\n/);
  const result: string[] = [];
  const obligation = new RegExp(String.raw`\b${OBLIGATION}\b`, 'i');
  const startsTrigger = new RegExp(String.raw`^${TRIGGER}\b`, 'i');
  const endsTrigger = new RegExp(String.raw`\b${TRIGGER}\s*$`, 'i');
  const independentResult = /,\s*(?:(?:and|but|or|then)\s+)?(?:penalt\w*|fees?|interest|principal|balance|borrowers?|recipients?|it|they|the\s+\w+)\s+(?:apply|applies|incurs?|must|will|shall|is|are|has|have|remains?)\b/i;
  for (const line of lines) {
    const previous = result[result.length - 1];
    const left = plain(previous ?? '').trim().split(/(?<=[.!?;])\s+/).at(-1) ?? '';
    const right = plain(line).trim();
    const continuous = left && right && !/[.;!?]$/.test(left);
    if (continuous && (
      obligation.test(left) && ((startsTrigger.test(right) && !independentResult.test(right)) || endsTrigger.test(left)) ||
      startsTrigger.test(left) && /,$/.test(left) && obligation.test(right)
    )) result[result.length - 1] += ' ' + line.trim();
    else result.push(line);
  }
  return result.join('\n');
}

function removeConditionalObligations(sentence: string): string {
  const leading = sentence.replace(CONDITION_LEADING, (whole, marker: string, condition: string, obligation: string) => {
    if (INDEPENDENT_CONDITION.test(condition) || !failureOnly(marker, condition)) return whole;
    // Earlier list elements may name criteria, but cannot be a completed
    // predicate separated by a comma (e.g. "if inspection fails, penalties
    // apply" is not a condition on an independent repayment statement).
    const earlier = condition.split(',').slice(0, -1);
    if (earlier.some(part => /\b(?:is|are|was|were|may|can|will|shall|must|apply|applies|incurs?|fails|failed|defaults|defaulted|breaches|breached|passes?|succeeds?)\b/i.test(part)) || (earlier.length > 0 && /\bpenalt\w*\s+apply\b/i.test(condition))) return whole;
    const split = obligation.search(INDEPENDENT_CONDITION);
    return split < 0 ? ' ' : ' ' + obligation.slice(split);
  });
  return leading.replace(CONDITION_TRAILING, (whole, marker: string, tail: string) => {
    // Concessive language does not restrict repayment to failure.
    if (/\beven\s+(?:if|when|though)\b/i.test(whole)) return whole;
    // For event markers ('on June 1') the event itself ends before an
    // independent comma/conjunction; never use a later event's failure.
    const eventBoundary = /^(?:on|upon)$/i.test(marker) ? tail.search(/,\s*(?:and|but|or|yet|however)\b|\s+(?:and|but|yet|however)\s+/i) : -1;
    const clauseBoundary = tail.search(INDEPENDENT_CONDITION);
    const split = [eventBoundary, clauseBoundary].filter(index => index >= 0).sort((a, b) => a - b)[0] ?? -1;
    const condition = split < 0 ? tail : tail.slice(0, split);
    return failureOnly(marker, condition) ? ' ' + (split < 0 ? '' : tail.slice(split)) : whole;
  });
}

/** The condition attached to the forgiveness statement itself, or nothing when the statement gives none. */
export function forgivenessCondition(text: string): string | undefined {
  const value = plain(text);
  if (!fullyForgivable(text)) return undefined;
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
  request = normalizeFundingSearchText(request);
  // Comparing software is ordinary research, not finding an actual award.
  if (/\b(?:compare|review|what is|alternatives to)\b/i.test(request)
    && /\b(?:grant[- ](?:search|writing|management)\s+(?:software|platforms?|tools?)|instrumentl|grantable)\b/i.test(request)) return false;
  // The same scope classifier drives discovery and outgoing-query privacy;
  // a terse procurement query must never bypass redaction.
  return requestedScopeKinds(request).procurement || bids.test(withoutAuctionBids(request)) || /\b(?:grants?|funding|funders?|nofos?|philanthrop\w*|corporate giving|contract\s+opportunit\w*|forgivable\s+loans?|loan forgiveness|fellowships?|sbir|sttr)\b/i.test(request);
}

export type FundingQueryKind = 'grant' | 'procurement' | 'forgivable_loan';

/** What kind of funding a search is for, so the engine is asked the right question. */
export function fundingQueryKind(request: string): FundingQueryKind {
  const query = request.replace(SIMPLE_INSTRUMENT_EXCLUSION, '').replace(GRANT_SERVICE, ' ');
  if (/\bforgivable\s+loans?\b|\bloan\s+forgiveness\b/i.test(query)) return 'forgivable_loan';
  if (new RegExp(String.raw`\b(?:rf[pqi]s?|ifbs?|solicitations?|${TENDER}|subcontract\w*|procurement|bids?|invitations?\s+(?:for|to)\s+bid|contract(?:s|ing)?\b|b2[gb]|sources\s+sought|vendor\s+opportunit\w*)\b`, 'i').test(query)
    && !/\b(?:grants?|nofos?|notices? of funding)\b/i.test(query) && !charity.test(query)) return 'procurement';
  return 'grant';
}

export function forgivableLoanOnly(request: string): boolean {
  const topic = request.replace(SIMPLE_INSTRUMENT_EXCLUSION, '');
  if (fundingQueryKind(topic) !== 'forgivable_loan') return false;
  const rest = topic.replace(/\bforgivable\s+loans?\b|\bloan\s+forgiveness\b/gi, ' ').replace(GRANT_SERVICE, ' ');
  return !/\b(?:grants?|nofos?|fellowships?|notices? of funding)\b/i.test(rest) && !charity.test(rest) && !bids.test(rest);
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
    while (end < value.length && /[\p{Nd}\s+().‐‑‒–—−-]/u.test(value[end]!)) end++;
    if (/\p{Nd}/u.test(value.slice(numberStart, end))) {
      value = `${value.slice(0, match.index)}${value.slice(end)}`;
      label.lastIndex = 0;
    }
  }
  return value;
}

function normalizeFundingSearchText(request: string): string {
  return request.normalize('NFKC').replace(/[\p{Cf}\u034F\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/gu, '');
}

/** Embedded addresses are not evidence: omit the complete path, query and
 * fragment, including scheme-less domain/path links. Keep trailing sentence
 * punctuation so the caller can still distinguish the surrounding clauses. */
export function redactFundingLinks(text: string, replacement = ' '): string {
  return text.replace(/\bhttps?:\/\/[^\s<>"“”]+|(?<![\p{L}\p{M}\p{N}_-])(?:[\p{L}\p{N}][\p{L}\p{M}\p{N}-]{0,62}[.\u3002\uFF0E\uFF61])+\p{L}[\p{L}\p{M}\p{N}-]{1,62}(?::\d{1,5})?[/?#][^\s<>"“”]*/giu, value => {
    const punctuation = value.match(/[.!?;,)\]}'’]+$/)?.[0] ?? '';
    return replacement + punctuation;
  });
}

export function fundingTopic(request: string): string {
  // Canonicalize compatibility digits and remove invisible formatting
  // before inspecting private values. Otherwise separators can hide a
  // labeled number, and normalizing the final query would expose it later.
  const normalized = normalizeFundingSearchText(request);
  return redactFundingLinks(removeLabeledPrivateValues(normalized)
    .replace(/\b(?:(?:my|our)\s+(?:email|e-mail|phone|ein|tax id|password|account number)(?:\s+address)?(?:\s+is\b|\s*[:=])?|(?:email|e-mail|phone|ein|tax id|password|account number)(?:\s+address)?(?:\s+is\b|\s*[:=]))(?:\s*\S+)?/gi, ' ')
    // Unlabeled SSNs look like nine digits, with or without separators.
    // Redact conservatively before truncating a public funding query.
    .replace(/\S+@\S+/gi, ' '))
    .replace(/(?<![\p{L}\p{N}_])(?:\p{Nd}{2}[-‐‑‒–—−]\p{Nd}{7}|\p{Nd}{3}[\s.‐‑‒–—−-]+\p{Nd}{2}[\s.‐‑‒–—−-]+\p{Nd}{4}|\p{Nd}{9,10}|\p{Nd}{3}[\s.‐‑‒–—−-]+\p{Nd}{3}[\s.‐‑‒–—−-]+\p{Nd}{4})(?![\p{L}\p{N}_])/gu, ' ')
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
    : scope === 'bids' ? SUFFIX.procurement
    : scope === 'both' ? 'official grants or procurement opportunities'
    : charity.test(topic) ? 'official philanthropic grant eligibility' : SUFFIX.grant;
  return `${topic} ${guidance}${exclusions}`;
}
