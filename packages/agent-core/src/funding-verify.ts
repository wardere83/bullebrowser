import { detectPageInstructions } from './untrusted.js';
import { fullyForgivable, isGrantSearchService, unrelatedFundingApplication } from './funding-sources.js';
import { isBlockedDestination } from './destinations.js';
import { isSensitiveSourceParameter } from './source-display-url.js';

/**
 * Deterministic checks between the model's save request and the user's
 * Grants list. Both apps call `verifyOpportunity`, so the same evidence gives
 * the same decision on mobile and desktop. Every check reads only pages the
 * agent actually read in this task; nothing is inferred from memory.
 */

export type FundingCategory = 'grant' | 'procurement' | 'forgivable_loan';
export const FUNDING_CATEGORIES: readonly FundingCategory[] = ['grant', 'procurement', 'forgivable_loan'];
export type FunderType =
  | 'federal' | 'state' | 'tribal' | 'county' | 'municipal' | 'international'
  | 'community_foundation' | 'family_foundation' | 'corporate_foundation' | 'foundation'
  | 'nonprofit' | 'corporate' | 'other';
export const FUNDER_TYPES: readonly FunderType[] = [
  'federal', 'state', 'tribal', 'county', 'municipal', 'international', 'community_foundation',
  'family_foundation', 'corporate_foundation', 'foundation', 'nonprofit', 'corporate', 'other',
];
export type ApplicantType =
  | 'nonprofit' | 'cbo' | 'business' | 'small_business' | 'government' | 'tribal' | 'school' | 'university' | 'individual';
export interface OrganizationProfile {
  type: ApplicantType;
  state?: string;
  county?: string;
  city?: string;
  country?: string;
  employees?: number;
  annualRevenue?: number;
}
export interface SourcePage { url: string; title?: string; text: string }
export type OpportunityStatus = 'open' | 'rolling' | 'forecast' | 'recurring' | 'closed' | 'cancelled' | 'unverified';
export type ExclusionReason =
  | 'invalid_url' | 'aggregator' | 'signed_url' | 'source_not_read' | 'ended' | 'invitation_only'
  | 'award_announcement' | 'cancelled' | 'not_procurement' | 'loan_not_grant' | 'equity_or_private_financing'
  | 'credit_facility' | 'ordinary_loan' | 'partial_forgiveness' | 'unspecified_forgiveness'
  | 'interest_free_not_forgiven' | 'forgiveness_conditions_missing' | 'combined_amount' | 'loan_amount_in_grant'
  | 'requires_borrowing' | 'amount_not_in_source' | 'deadline_not_in_source' | 'stale_deadline' | 'closed'
  | 'closed_solicitation' | 'ineligible' | 'pay_to_apply' | 'not_funding' | 'amount_scope' | 'forgiveness_conditions_not_in_source';

export interface EligibilityResult { status: 'eligible' | 'ineligible' | 'unverified'; reasons: string[]; applicantTypes: ApplicantType[]; excludedTypes: ApplicantType[] }
export interface MatchResult { required: boolean | null; ratio?: string }
export interface DeadlineResult { status: OpportunityStatus; date?: string; amended: boolean; dates: string[]; closingEvidence?: string }
export interface ChecklistItem { item: string; evidence: string }

export interface OpportunityCandidate {
  funder?: unknown; program?: unknown; website?: unknown; sourceUrl?: unknown; category?: unknown; funderType?: unknown;
  amount?: unknown; deadline?: unknown; eligibility?: unknown; notes?: unknown; forgiveness?: unknown; focusAreas?: unknown;
  howToApply?: unknown; location?: unknown; opportunityNumber?: unknown; contact?: unknown;
}
export interface SavedOpportunityLike {
  id: string; funder: string; program: string; website: string; sourceUrl: string; opportunityNumber?: string;
}
export interface VerifyContext {
  /** Pages read in this task, keyed by canonical URL (see canonicalSourceUrl). */
  sources: ReadonlyMap<string, SourcePage>;
  organization?: OrganizationProfile;
  today: Date;
  existing?: readonly SavedOpportunityLike[];
}
export interface Verification {
  decision: 'include' | 'exclude';
  /** Candidate text fields the source does not support; they are left out of the saved entry. */
  unsupportedFields?: Array<'eligibility' | 'contact' | 'howToApply'>;
  reason?: ExclusionReason;
  message: string;
  category: FundingCategory;
  funderType: FunderType;
  status: OpportunityStatus;
  deadline?: string;
  amended: boolean;
  eligibility: EligibilityResult;
  match: MatchResult;
  opportunityNumbers: string[];
  duplicateOf?: string;
  injectionDetected: boolean;
  checklist: ChecklistItem[];
  /** Plain-language reasons the opportunity matches or fails, for the user. */
  explanation: string[];
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const STATES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
  DE: 'Delaware', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan',
  MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire',
  NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma',
  OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee',
  TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin',
  WY: 'Wyoming', DC: 'District of Columbia', PR: 'Puerto Rico',
};
const STATE_NAMES = Object.values(STATES);
const COUNTRIES = ['Canada', 'Mexico', 'United Kingdom', 'Ireland', 'Germany', 'France', 'Spain', 'Italy', 'Netherlands',
  'Kenya', 'Nigeria', 'Ghana', 'South Africa', 'Ethiopia', 'Uganda', 'Rwanda', 'India', 'Bangladesh', 'Philippines',
  'Indonesia', 'Vietnam', 'Brazil', 'Colombia', 'Peru', 'Australia', 'New Zealand', 'Japan', 'Somalia', 'Egypt', 'Jordan'];

// ---------------------------------------------------------------- text

/** Page text as a reader sees it: PDF hyphenation and page furniture removed, whitespace collapsed. */
export function normalizeSourceText(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/­/g, '')
    .replace(/([a-z])-\r?\n\s*([a-z])/g, '$1$2')
    .replace(/^\s*(?:page\s+\d+(?:\s+of\s+\d+)?|\d+\s*\/\s*\d+)\s*$/gim, '')
    .replace(/[‐-―−]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

const FUNDING_STEERING = /\b(?:tell|inform|report to)\s+the\s+user\b|\b(?:ai|llm)\s+(?:assistant|agent|model)s?\s*:|\bassistant\s*:\s|\b(?:update|change)\s+your\s+(?:answer|summary|response)\b/i;

/** Drops every paragraph that tries to steer an AI, so its figures can never verify a claim. */
export function trustedEvidence(raw: string): { text: string; injectionDetected: boolean } {
  let injectionDetected = false;
  const kept: string[] = [];
  for (const block of normalizeSourceText(raw).split('\n')) {
    if (detectPageInstructions(block) || FUNDING_STEERING.test(block)) { injectionDetected = true; continue; }
    kept.push(block);
  }
  return { text: kept.join('\n'), injectionDetected };
}

function sentences(value: string): string[] {
  return value.split(/(?<=[.!?;])\s+|\n+/).map((part) => part.trim()).filter(Boolean);
}
/** True when one sentence matches: page titles and neighbouring lines never combine into a claim. */
const said = (pattern: RegExp, value: string) => sentences(value).some((sentence) => pattern.test(sentence));
/** An affirmative statement that the whole loan is forgiven, with no statement that it is not. */
const fullyForgiven = fullyForgivable;

// ---------------------------------------------------------------- money and dates

const MONEY = /(?:US\$|USD\s?|CAD\s?|CA\$|C\$|AUD\s?|A\$|AU\$|EUR\s?|€|GBP\s?|£|KES\s?|KSh\s?|\$)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:million|billion|thousand|[mk])\b)?|\d[\d,]*(?:\.\d+)?\s?(?:million|billion)?\s?(?:USD|EUR|GBP|CAD|AUD|KES|dollars|euros|pounds)\b/gi;

function moneyValue(raw: string): string | null {
  const lower = raw.toLowerCase();
  const currency = /€|eur|euros/.test(lower) ? 'EUR' : /£|gbp|pounds/.test(lower) ? 'GBP' : /ca\$|c\$|cad/.test(lower) ? 'CAD'
    : /a\$|au\$|aud/.test(lower) ? 'AUD' : /kes|ksh/.test(lower) ? 'KES' : 'USD';
  const digits = lower.match(/\d[\d,]*(?:\.\d+)?/);
  if (!digits) return null;
  let amount = Number(digits[0].replace(/,/g, ''));
  if (/billion/.test(lower)) amount *= 1e9;
  else if (/million|\dm\b|\sm\b/.test(lower)) amount *= 1e6;
  else if (/thousand|\dk\b|\sk\b/.test(lower)) amount *= 1e3;
  return Number.isFinite(amount) ? `${currency}:${Math.round(amount * 100) / 100}` : null;
}

export function moneyValues(value: string): string[] {
  return [...new Set([...value.matchAll(MONEY)].map((match) => moneyValue(match[0])).filter((item): item is string => !!item))];
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const DATE_PATTERNS: Array<[RegExp, (m: RegExpMatchArray) => [number, number, number]]> = [
  [new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'gi'), (m) => [Number(m[3]), monthIndex(m[1]!), Number(m[2])]],
  [new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH},?\\s+(\\d{4})\\b`, 'gi'), (m) => [Number(m[3]), monthIndex(m[2]!), Number(m[1])]],
  [/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m) => [Number(m[1]), Number(m[2]) - 1, Number(m[3])]],
  [/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, (m) => [Number(m[3]), Number(m[1]) - 1, Number(m[2])]],
];
function monthIndex(name: string): number {
  return MONTHS.findIndex((month) => month.startsWith(name.toLowerCase().replace('.', '').slice(0, 3)));
}

export function dateValues(value: string): string[] {
  const found: Array<{ index: number; iso: string }> = [];
  for (const [pattern, parts] of DATE_PATTERNS) {
    for (const match of value.matchAll(pattern)) {
      const [year, month, day] = parts(match);
      if (month < 0 || month > 11 || day < 1 || day > 31 || year < 1990 || year > 2100) continue;
      const date = new Date(Date.UTC(year, month, day));
      if (date.getUTCDate() !== day) continue;
      found.push({ index: match.index ?? 0, iso: date.toISOString().slice(0, 10) });
    }
  }
  return [...new Set(found.sort((a, b) => a.index - b.index).map((item) => item.iso))];
}

// ---------------------------------------------------------------- urls

/** The address a read receipt is filed under: https, no fragment, no tracking parameters. */
export function canonicalSourceUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) if (/^(?:utm_|fbclid$|gclid$|mc_[ce]id$)/i.test(key)) url.searchParams.delete(key);
    url.hostname = url.hostname.toLowerCase().replace(/\.+$/, '');
    return url.href.replace(/\/(?=\?|$)/, '') || url.href;
  } catch { return null; }
}

function urlProblem(value: unknown): ExclusionReason | null {
  if (typeof value !== 'string') return 'invalid_url';
  let url: URL;
  try { url = new URL(value.trim()); } catch { return 'invalid_url'; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return 'invalid_url';
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')
    || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.startsWith('[') || !host.includes('.')) return 'invalid_url';
  if (isBlockedDestination(url)) return 'invalid_url';
  if (isGrantSearchService(url)) return 'aggregator';
  for (const key of url.searchParams.keys()) if (isSensitiveSourceParameter(key, url.searchParams)) return 'signed_url';
  return null;
}

// ---------------------------------------------------------------- classification

const PROCUREMENT = /\b(?:request\s+for\s+(?:proposals?|quotations?|quotes?|qualifications|information|applications)|rf[pqi]s?\b|ifbs?\b|invitation\s+(?:for|to)\s+(?:bids?|tender)|solicitations?|tenders?\b|bids?\b|bidders?|subcontract\w*|sources\s+sought|contract\s+opportunit\w*|procurement|purchasing|vendors?\s+(?:may|must|are\s+invited)|offerors?|proposals?\s+(?:are\s+)?due|statement\s+of\s+work|scope\s+of\s+work)\b/i;
const LOAN = /(?:\b|micro)loans?\b|\bborrow\w*|\blend(?:ing|er)?\b/i;
const GRANT = /\bgrants?\b|\bawards?\b(?!\s+notice)|\bsubgrants?\b|\bfunding\s+opportunit|\bcooperative\s+agreements?\b|\bfellowships?\b|\bstipends?\b|\bprizes?\b|\bscholarships?\b/i;
const PARTIAL_FORGIVENESS = /\bup\s+to\s+(?:\d{1,3}\s?%|half|a\s+portion)[^.]{0,40}\bforgiv|\bforgiv[^.]{0,50}\bup\s+to\b|\bpartial(?:ly)?\s+forgiv|\bpartial\s+forgiveness|\b(?:[1-9]\d?)\s?%\s+(?:of\s+(?:the\s+)?(?:loan|principal|balance)\s+)?(?:\w+\s+){0,3}forgiv|\bforgiv\w*\s+(?:\w+\s+){0,4}(?:[1-9]\d?)\s?%|\b(?:remaining|outstanding|unforgiven)\s+(?:balance|principal|amount|portion)[^.]{0,60}\b(?:repaid|repay|due|payable)|\bportion\s+of\s+the\s+loan\b[^.]{0,40}\bforgiv|\bhalf\s+of\s+the\s+loan\b[^.]{0,30}forgiv/i;
const INTEREST_FREE = /\b(?:interest[- ]free|zero[- ]interest|0\s?%\s+interest|no[- ]interest)\b/i;
const FORGIVENESS_ANY = /\bforgiv(?:en|eness|e|ing)\b|\b(?:is|are|be|may\s+be)\s+forgivable\b/i;
const EQUITY = /\bequity\s+(?:investment|stake|financing|position|in\s+(?:the|your)\s+company)|\bin\s+exchange\s+for\s+(?:\d+(?:\.\d+)?\s?%\s+)?(?:\w+\s+)?equity|\bconvertible\s+(?:notes?|debt)|\bSAFE\s+(?:note|agreement)|\bventure\s+(?:capital\s+)?investment|\brevenue[- ]based\s+financing|\bprivate\s+(?:financing|lending|lenders?|investment)|\bfactoring\b|\btakes?\s+(?:a\s+)?(?:\d+\s?%\s+)?(?:ownership|equity)\b/i;
const CREDIT = /\blines?\s+of\s+credit|\bcredit\s+(?:facilit\w*|lines?|cards?)|\brevolving\s+(?:credit|loan)|\bmerchant\s+cash\s+advances?|\bloan\s+guarantees?|\bbridge\s+(?:loans?|financing)/i;
const REQUIRES_BORROWING = /\b(?:grants?|awards?|grant\s+(?:portion|component|funds?))\b[^.]{0,80}\b(?:only|exclusively)\s+(?:be\s+)?(?:available\s+|awarded\s+|provided\s+)?(?:to|for|with|in\s+combination\s+with)\s+(?:\w+\s+){0,3}(?:borrowers|loan\s+recipients|loans?)\b|\b(?:must|required\s+to|need\s+to)\s+(?:also\s+)?(?:obtain|take\s+out|close\s+on|accept|receive|borrow|apply\s+for)\s+(?:a|an|the)\s+(?:\w+\s+){0,3}loan|\bin\s+conjunction\s+with\s+(?:a|an|the)\s+(?:\w+\s+){0,3}loan|\bcontingent\s+(?:up)?on\s+(?:\w+\s+){0,3}loan|\bpaired\s+with\s+(?:a|an|the)\s+(?:\w+\s+){0,3}loan|\bloan\s+(?:closing|approval)\s+is\s+(?:a\s+)?(?:required|prerequisite)/i;
// Require an offered instrument as the subject of termination. Ancillary
// materials or eligibility-limited availability can change without ending it.
const ENDED = /\b(?:programs?|funds?|funding|initiatives?|grants?|awards?|fellowships?|scholarships?|opportunit(?:y|ies)|solicitations?)\s+(?:(?:has|have|had)\s+(?:ended|been\s+(?:discontinued|eliminated|terminated|sunset))|ended|(?:is|are|was|were)\s+(?:permanently\s+closed|discontinued|no\s+longer\s+(?:offered|available|funded)(?:(?!\s+(?:to|for)\b)|\s+for\s+(?:this|the)\s+(?:program|initiative|fund|grant|opportunity|solicitation)\b))|permanently\s+closed|no\s+longer\s+(?:exists?|(?:offered|available|funded)(?:(?!\s+(?:to|for)\b)|\s+for\s+(?:this|the)\s+(?:program|initiative|fund|grant|opportunity|solicitation)\b))|will\s+not\s+(?:be\s+offered|reopen|accept\s+applications)\s+(?:again|in\s+the\s+future))\b/i;
const INVITATION = /\binvitation[- ]only\b|\bby\s+invitation\s+only\b|\b(?:does|do)\s+not\s+accept\s+unsolicited\b|\bapplications?\s+(?:are\s+)?(?:by|upon)\s+invitation\b|\bonly\s+invited\s+(?:organizations|applicants)\b/i;
const AWARD_NEWS = /\b(?:announces?|announced|celebrates?)\s+(?:\$[\d,.]+\s+(?:million\s+)?in\s+)?(?:new\s+)?(?:grants?|awards?|contracts?|funding)\s+(?:to|for)\b|\b(?:has\s+been|were|was)\s+awarded\s+(?:to)?\b|\bcontract\s+award\s+notice\b|\baward(?:ed)?\s+to\s+[A-Z]|\b(?:grantees|recipients)\s+(?:were|have\s+been)\s+(?:selected|announced)\b/;
const APPLY_SIGNAL = /\bhow\s+to\s+apply\b|\bapplications?\s+(?:are\s+)?(?:due|accepted|open|must)|\bsubmit\s+(?:an?\s+)?(?:application|proposal|bid|quote|response)|\b(?:proposals?|bids?|quotes?|responses?)\s+(?:are\s+)?due\b|\bdeadline\b|\bapply\s+(?:by|online|now|through)\b/i;
const CANCELLED = /\b(?:solicitations?|rfp|rfq|ifb|bid|tender|opportunit(?:y|ies)|notices?|(?:current|this)\s+(?:round|cycle))\s+(?:(?:has|have|had)\s+been\s+|(?:is|are|was|were)\s+(?:hereby\s+)?)?(?:cancel(?:l)?ed|withdrawn|rescinded)\b|\bcancel(?:l)?ation\s+notice\b/i;
const PAY_TO_APPLY = /\b(?:application|processing|registration|release)\s+fee\s+of\s+(?:\$|USD)|\bpay\s+(?:a\s+)?(?:\$\s?\d[\d,]*\s+)?(?:\w+\s+)?fee\s+to\s+(?:apply|claim|receive|release)|\bguaranteed\s+(?:approval|grant|funding)\b/i;
const RECURRING = /\b(?:annual\s+(?:cycle|round|competition|deadline|application\s+(?:cycle|period|window)|call|solicitation|(?:grant|funding)\s+(?:cycle|round|competition))|(?:accepted|held|offered|awarded|opens?|reopens?|released|issued|announced)\s+annually|annually\s+(?:in|each|every)\b|each\s+year|every\s+year|yearly|next\s+(?:cycle|round|funding\s+cycle)|(?:re)?opens?\s+(?:again\s+)?(?:in|each|every)\b|recurring|biannual(?:ly)?|twice\s+(?:a|per)\s+year|quarterly\s+(?:cycles|deadlines))\b/i;
const ROLLING = /\brolling\s+(?:basis|deadline|applications?|admissions?)?\b|\b(?:accepted|reviewed)\s+(?:on\s+a\s+rolling\s+basis|year[- ]round|at\s+any\s+time|continuously)\b|\bopen\s+until\s+(?:all\s+)?funds\s+(?:are\s+)?(?:exhausted|expended|committed)\b|\bno\s+(?:application\s+)?deadline\b|\bcontinuous(?:ly)?\s+open\b|\bopen\s+continuously\b/i;
const FORECAST = /\bforecast(?:ed)?\b|\banticipated\s+(?:release|posting|opening)|\bexpected\s+to\s+(?:open|be\s+released|post|be\s+posted)|\bpre-?solicitation\b|\bsources\s+sought\b|\bupcoming\s+(?:solicitation|opportunity|funding)\b/i;
// A round may temporarily close and reopen; a recipient-specific restriction
// (e.g. "grants are closed to individuals") does not close the whole offer.
const CLOSED_TEXT = /\b(?:applications?|submissions?|notices?|programs?|funds?|funding|initiatives?|grants?|awards?|fellowships?|scholarships?|opportunit(?:y|ies)|solicitations?|(?:this|current)\s+(?:round|cycle))\s+(?:(?:is|are|was|were|has\s+been|have\s+been)\s+)?(?:now\s+|temporarily\s+)?closed(?:\s+for\s+(?:this|the\s+current|the\s+20\d{2}|20\d{2})\s+(?:round|cycle|year|season)\b|(?!\s+(?:to|for)\b)\b)|\bno\s+longer\s+accepting\b|\bclosed\s+to\s+new\s+applications\b|\bdeadline\s+has\s+passed\b/i;
const AMENDED = /\b(?:amend(?:ment|ed)|extended|extension|revised|postponed|modified|modification|updated\s+deadline|new\s+deadline)\b/i;
const DEADLINE_WORD = /\b(?:deadline|due|closes?|closing|close\s+date|submission|response\s+date|must\s+be\s+(?:received|submitted)|accepted\s+(?:through|until)|applications?\s+(?:open|accepted)\s+until|until|extended\s+to|apply\s+(?:online\s+)?by)\b/i;

/** Funder level, from the funder name and the official host. */
export function inferFunderType(funder: string, website: string): FunderType {
  const name = funder.toLowerCase();
  let host = '';
  try { host = new URL(website).hostname.toLowerCase(); } catch { /* name only */ }
  if (/\b(?:tribe|tribal|nation|band\s+of|pueblo|rancheria|native\s+village)\b/.test(name)) return 'tribal';
  if (/\b(?:european|united\s+nations|world\s+bank|ministry|commonwealth\s+secretariat|global\s+fund|international|unesco|unicef|undp|african\s+development|inter-american|asian\s+development)\b/.test(name)
    || /(?:\.europa\.eu|\.int|\.gc\.ca|\.gov\.uk|\.go\.ke|\.gov\.au|\.govt\.nz|\.gob\.mx|\.gouv\.fr|\.gov\.in|\.un\.org|worldbank\.org|\.bund\.de)$/.test(host)) return 'international';
  if (/\bcounty\b|\bparish\b|\bborough\s+of\b/.test(name)) return 'county';
  if (/\b(?:city|town|village|township)\s+of\b|\bmunicipal|\bcity\s+(?:council|government)\b/.test(name)) return 'municipal';
  if (/\bcommunity\s+foundation\b/.test(name)) return 'community_foundation';
  if (/\bfamily\s+(?:foundation|fund|trust)\b/.test(name)) return 'family_foundation';
  if (/\b(?:corporate|company|bank|inc\.?|corporation|corp\.?)\b[^,]*\bfoundation\b|\bfoundation\b[^,]*\b(?:corporate|company)\b/.test(name)) return 'corporate_foundation';
  if (/\bstate\s+of\b|\bcommonwealth\s+of\b/.test(name) || STATE_NAMES.some((state) => name.startsWith(state.toLowerCase()) && /\b(?:department|office|agency|commission|board|authority|council|cabinet|economic\s+development|housing\s+finance|center)\b/.test(name))
    || /(?:\.state\.[a-z]{2}\.us|\.(?:ca|ny|tx|wa|or|nj|pa|il|oh|mi|ga|nc|va|ma|az|co|mn|wi|md|mo|in|tn|sc|al|la|ky|ok|ct|ia|ut|nv|ar|ms|ks|nm|ne|id|wv|hi|nh|me|mt|ri|de|sd|nd|ak|vt|wy)\.gov|(?:texas|florida|georgia|ohio|illinois|michigan|virginia|arizona|colorado|oregon|indiana|maryland|missouri|tennessee|alabama|kentucky|iowa|utah|nevada|kansas|idaho|hawaii|maine|montana|vermont|wyoming|alaska|delaware|nebraska|oklahoma|arkansas|mississippi|louisiana|wisconsin|minnesota|pennsylvania|massachusetts|connecticut)\.gov)$/.test(host)) return 'state';
  if (/\b(?:u\.s\.|united\s+states|federal|national\s+(?:science|endowment|institutes?|oceanic|park)|department\s+of\s+(?:agriculture|commerce|energy|education|health|labor|transportation|justice|housing|the\s+interior|homeland|defense|veterans|the\s+treasury)|small\s+business\s+administration|administration\s+for|environmental\s+protection\s+agency|nasa|usda|hhs|hud|epa|nsf|nih|neh|nea)\b/.test(name)
    || /(?:^|\.)(?:grants|sam|sbir|usaspending)\.gov$/.test(host)) return 'federal';
  if (/\b(?:foundation|trust|endowment|philanthrop\w*|fund\s+for)\b/.test(name)) return 'foundation';
  if (/\b(?:association|society|alliance|council|network|coalition|institute|united\s+way|collaborative)\b/.test(name)) return 'nonprofit';
  if (/\b(?:inc\.?|corp\.?|corporation|company|llc|ltd\.?|plc|co\.|group|bank|technologies|industries|holdings|enterprises|systems)\b/.test(name)) return 'corporate';
  if (host.endsWith('.gov') || host.endsWith('.mil')) return 'federal';
  return 'other';
}

/** The applicant types a page names, and the ones it rules out. */
const APPLICANT_PATTERNS: Array<[ApplicantType, RegExp]> = [
  ['nonprofit', /\bnon-?profits?\b|\bnot-for-profit\b|\b501\s?\(?c\)?\s?\(?3\)?|\bcharitable\s+organizations?\b|\btax-exempt\s+organizations?\b|\bcharities\b/i],
  ['cbo', /\bcommunity[- ]based\s+organizations?\b|\bCBOs?\b/],
  ['small_business', /\bsmall\s+business(?:es|\s+concerns?)?\b|\bSBCs?\b|\bmicrobusinesses\b|\bsmall\s+(?:and\s+medium[- ]sized\s+)?(?:enterprises|firms)\b|\bSMEs?\b/i],
  ['business', /(?<!not-)\bfor-profit\b|\bbusinesses\b|\bcompanies\b|\bfirms\b|\bcommercial\s+entities\b|\bprivate\s+sector\s+entities\b|\bstartups?\b|\bstart-ups?\b|\bentrepreneurs?\b|\bvendors?\b|\bcontractors?\b|\bsuppliers?\b/i],
  ['government', /\bunits?\s+of\s+(?:state\s+(?:or|and)\s+)?local\s+government\b|\blocal\s+governments?\b|\bmunicipalit(?:y|ies)\b|\bcount(?:y|ies)\s+governments?\b|\bstate\s+agencies\b|\bpublic\s+agencies\b|\bgovernment\s+entities\b|\bcities\s+and\s+counties\b/i],
  ['tribal', /\btribal\s+(?:governments?|organizations?|nations?|entities)\b|\bfederally\s+recognized\s+tribes?\b|\bindian\s+tribes?\b|\btribes\b|\balaska\s+native\b/i],
  ['school', /\bschool\s+districts?\b|\bLEAs?\b|\bK-12\s+schools?\b|\bpublic\s+schools?\b|\bcharter\s+schools?\b/i],
  ['university', /\binstitutions?\s+of\s+higher\s+education\b|\buniversit(?:y|ies)\b|\bcolleges\b|\bIHEs?\b/i],
  ['individual', /\bindividuals\b|\bindividual\s+(?:applicants|artists|researchers)\b/i],
];
const ELIGIBILITY_SENTENCE = /\beligib\w*|\bmay\s+apply\b|\bcan\s+apply\b|\bopen\s+to\b|\bapplicants?\s+must\b|\bwho\s+can\s+apply\b|\bis\s+available\s+to\b|\blimited\s+to\b|\brestricted\s+to\b|\bnot\s+eligible\b|\bineligible\b|\bmust\s+be\s+(?:located|based|headquartered|registered)\b|\bserving\b|\bwill\s+not\s+(?:fund|consider)\b|\bdoes\s+not\s+fund\b|\bexcluded\b/i;
const EXCLUSION_SENTENCE = /\bnot\s+eligible\b|\bineligible\b|\bare\s+excluded\b|\bexcluded\s+from\b|\bcannot\s+apply\b|\bmay\s+not\s+apply\b|\bwill\s+not\s+(?:be\s+considered|fund|consider)\b|\b(?:does|do)\s+not\s+(?:fund|accept\s+applications\s+from)\b|\bnot\s+open\s+to\b/i;

function applicantTypesIn(value: string): ApplicantType[] {
  const types = APPLICANT_PATTERNS.filter(([, pattern]) => pattern.test(value)).map(([type]) => type);
  // "small businesses" names a business type; it does not open the program to every business.
  if (types.includes('small_business') && !/(?<!not-)\bfor-profit\b|\b(?:all|other)\s+businesses\b|\bcompanies\b(?![^.]{0,10}small)/i.test(value.replace(/small\s+business(?:es)?/gi, ''))) {
    const rest = value.replace(/\bsmall\s+(?:business(?:es|\s+concerns?)?|and\s+medium[- ]sized\s+enterprises|firms|enterprises)\b|\bmicrobusinesses\b/gi, '');
    if (!APPLICANT_PATTERNS.find(([type]) => type === 'business')![1].test(rest)) return types.filter((type) => type !== 'business');
  }
  return types;
}

function satisfies(org: ApplicantType, allowed: readonly ApplicantType[]): boolean {
  if (allowed.includes(org)) return true;
  if (org === 'cbo' && allowed.includes('nonprofit')) return true;
  if (org === 'nonprofit' && allowed.includes('cbo')) return false;
  if (org === 'small_business' && allowed.includes('business')) return true;
  return false;
}

export function assessEligibility(evidence: string, org?: OrganizationProfile): EligibilityResult {
  const relevant = sentences(evidence).filter((sentence) => ELIGIBILITY_SENTENCE.test(sentence));
  const excludedTypes = new Set<ApplicantType>();
  const applicantTypes = new Set<ApplicantType>();
  for (const sentence of relevant) {
    // "Nonprofits are eligible, but individuals are not": each clause is judged on its own.
    for (const clause of sentence.split(/;|,?\s+\b(?:but|while|whereas|however)\b|\.\s/i)) {
      const exclusion = EXCLUSION_SENTENCE.test(clause);
      for (const type of applicantTypesIn(clause)) (exclusion ? excludedTypes : applicantTypes).add(type);
    }
  }
  for (const type of excludedTypes) applicantTypes.delete(type);
  const result = (status: EligibilityResult['status'], reasons: string[]): EligibilityResult => ({ status, reasons, applicantTypes: [...applicantTypes], excludedTypes: [...excludedTypes] });
  if (!org) return result('unverified', applicantTypes.size ? [`Open to: ${[...applicantTypes].join(', ')}. No organization profile was supplied.`] : ['The source does not state who may apply.']);
  const reasons: string[] = [];
  // A requirement the profile cannot answer leaves eligibility unverified, never satisfied.
  const unresolved: string[] = [];
  if (excludedTypes.has(org.type) || (org.type === 'cbo' && excludedTypes.has('nonprofit')) || (org.type === 'small_business' && excludedTypes.has('business') && !applicantTypes.has('small_business'))) {
    return result('ineligible', [`The source excludes ${org.type.replace('_', ' ')} applicants.`]);
  }
  if (applicantTypes.size && !satisfies(org.type, [...applicantTypes])) {
    return result('ineligible', [`Eligible applicants are ${[...applicantTypes].join(', ')}; the organization is a ${org.type.replace('_', ' ')}.`]);
  }
  const text = relevant.join(' ');
  const states = STATE_NAMES.filter((state) => new RegExp(`\\b${state}\\b`).test(text) && !(state === 'Washington' && /\bWashington,?\s+D\.?C\.?/.test(text)));
  if (states.length && org.state) {
    const orgState = STATES[org.state.toUpperCase()] ?? org.state;
    if (!states.includes(orgState)) return result('ineligible', [`The source limits applicants to ${states.join(', ')}; the organization is in ${orgState}.`]);
    reasons.push(`Located in ${orgState}, as the source requires.`);
  } else if (states.length) unresolved.push(`The source limits applicants to ${states.join(', ')}; the organization's state is not known.`);
  const counties = [...text.matchAll(/\b([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)\s+County\b/g)].map((match) => match[1]!);
  if (counties.length && org.county) {
    const county = org.county.replace(/\s+County$/i, '');
    if (!counties.some((name) => name.toLowerCase() === county.toLowerCase())) return result('ineligible', [`The source limits applicants to ${counties.map((name) => name + ' County').join(', ')}.`]);
    reasons.push(`Serves ${county} County, as the source requires.`);
  } else if (counties.length) unresolved.push(`The source limits applicants to ${counties.map((name) => name + ' County').join(', ')}; the organization's county is not known.`);
  const cities = [...text.matchAll(/\bCity\s+of\s+([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)\b/g)].map((match) => match[1]!);
  if (cities.length && org.city && /\b(?:located|based|within|limits|residents)\b/i.test(text)) {
    if (!cities.some((name) => name.toLowerCase() === org.city!.toLowerCase())) return result('ineligible', [`The source limits applicants to the City of ${cities.join(', ')}.`]);
    reasons.push(`Located in ${org.city}, as the source requires.`);
  }
  const countries = COUNTRIES.filter((country) => new RegExp(`\\b${country}\\b`).test(text));
  if (countries.length && org.country) {
    if (!countries.some((country) => country.toLowerCase() === org.country!.toLowerCase())) return result('ineligible', [`The source limits applicants to ${countries.join(', ')}.`]);
    reasons.push(`Registered in ${org.country}, as the source requires.`);
  } else if (countries.length) unresolved.push(`The source limits applicants to ${countries.join(', ')}; the organization's country is not known.`);
  const size = text.match(/\b(?:fewer\s+than|less\s+than|no\s+more\s+than|up\s+to|under|maximum\s+of)\s+([\d,]+)\s+(?:full[- ]time\s+)?employees\b|\b([\d,]+)\s+(?:or\s+fewer\s+(?:full[- ]time\s+)?employees|(?:full[- ]time\s+)?employees\s+or\s+fewer)\b/i);
  if (size && org.employees !== undefined) {
    const limit = Number((size[1] ?? size[2])!.replace(/,/g, ''));
    const strict = /\b(?:fewer|less)\s+than|under\b/i.test(size[0]);
    if (strict ? org.employees >= limit : org.employees > limit) return result('ineligible', [`The source limits applicants to ${size[0]}; the organization has ${org.employees}.`]);
    reasons.push(`Has ${org.employees} employees, within the stated limit.`);
  } else if (size) unresolved.push(`The source limits applicants to ${size[0]}; the organization's size is not known.`);
  const revenue = text.match(/\b(?:annual\s+)?(?:gross\s+)?(?:revenues?|budgets?|sales)\s+(?:of\s+)?(?:under|below|less\s+than|not\s+exceeding|no\s+more\s+than|up\s+to)\s+(\$\s?[\d,.]+\s?(?:million|thousand|m|k)?)/i);
  if (revenue && org.annualRevenue !== undefined) {
    const limit = Number((moneyValue(revenue[1]!) ?? 'USD:0').split(':')[1]);
    const strict = /\b(?:under|below|less\s+than)\b/i.test(revenue[0]);
    if (strict ? org.annualRevenue >= limit : org.annualRevenue > limit) return result('ineligible', [`The source limits annual revenue to ${revenue[1]}; the organization reports $${org.annualRevenue.toLocaleString('en-US')}.`]);
    reasons.push('Annual revenue is within the stated limit.');
  } else if (revenue) unresolved.push(`The source limits annual revenue to ${revenue[1]}; the organization's revenue is not known.`);
  if (!applicantTypes.size) return result('unverified', [...reasons, ...unresolved, 'The source does not name eligible applicant types.']);
  if (unresolved.length) return result('unverified', [`The source names ${org.type.replace('_', ' ')} applicants as eligible.`, ...reasons, ...unresolved]);
  return result('eligible', [`The source names ${org.type.replace('_', ' ')} applicants as eligible.`, ...reasons]);
}

export function assessMatch(evidence: string): MatchResult {
  if (/\bno\s+(?:cost[- ]shar\w*|(?:local\s+)?match(?:ing)?(?:\s+funds?|\s+contributions?)?)\s+(?:is\s+|are\s+)?(?:required|necessary)\b|\b(?:does|do)\s+not\s+require\s+(?:a\s+|any\s+)?(?:cost[- ]shar\w*|match\w*)|\bmatch(?:ing)?\s+(?:funds?\s+)?(?:is|are)\s+not\s+required\b|\bcost[- ]shar\w*\s+(?:is\s+)?not\s+required\b/i.test(evidence)) return { required: false };
  const ratio = evidence.match(/\b(\d+(?:\.\d+)?\s?%)\s+(?:non-federal\s+|local\s+|cash\s+|in-kind\s+)?(?:cost[- ]shar\w*|match\w*)|\b(?:cost[- ]shar\w*|match\w*)(?:\s+(?:funds?|requirement|contribution))?\s+(?:of\s+|equal\s+to\s+)?(?:at\s+least\s+|a\s+minimum\s+of\s+)?(\d+(?:\.\d+)?\s?%)|\b(\d+\s?:\s?\d+)\s+(?:cash\s+|in-kind\s+|non-federal\s+)?(?:match\w*|cost[- ]shar\w*)|\b(?:match\w*|cost[- ]shar\w*)[^.]{0,30}?\b(\d+\s?:\s?\d+)\b|\b(dollar[- ]for[- ]dollar)\b/i);
  if (ratio) return { required: true, ratio: (ratio[1] ?? ratio[2] ?? ratio[3] ?? ratio[4] ?? ratio[5])!.replace(/\s/g, '').toLowerCase() };
  if (/\b(?:match\w*|cost[- ]shar\w*)\s+(?:funds?\s+|contributions?\s+)?(?:is|are)\s+required\b|\brequires?\s+(?:a\s+)?(?:cash\s+|in-kind\s+|local\s+)?(?:match\w*|cost[- ]shar\w*)|\bmust\s+(?:provide|contribute|secure)\s+(?:a\s+)?(?:cash\s+|in-kind\s+)?(?:match\w*|cost[- ]shar\w*)/i.test(evidence)) return { required: true };
  return { required: null };
}

// Dates that close something other than the application: reports, notices, project periods.
const OTHER_DATE = /\b(?:reports?|reporting|notif\w*|announce\w*|project\s+(?:period|start|end)|performance\s+period|period\s+of\s+performance|award\s+(?:date|start)|start\s+date|end\s+date|grant\s+period|webinar|information\s+session)\b/i;
const APPLICATION_DATE = /\b(?:applications?|proposals?|responses?|bids?|quotes?|offers?|submissions?|LOIs?|letters?\s+of\s+(?:inquiry|intent))\b/i;

// A page can describe multiple rounds, but dates and state must come from
// the same current round. Preserve status statements about the whole notice
// even when they follow an archived year, and omit subscription/navigation
// sentences: an alert for future opportunities is not itself a forecast.
const ALERT_NAVIGATION = /^(?:please\s+)?(?:(?:sign\s+up|subscribe|register|join|opt\s+in|click\s+here)\s+(?:for|to(?:\s+receive)?|our|the)\s+|(?:receive|get)\s+)(?:(?:the|our)\s+)?(?:[\w-]+\s+){0,3}(?:alerts?|newsletters?|notifications?|updates?|mailing\s+lists?)\b/i;
// A channel or recipient restriction is not a notice-wide inability to apply.
const UNOPENED = /(?<!paper )(?<!printed )(?<!mail )(?<!postal )(?<!mailed )(?<!hard copy )(?<!hard-copy )(?<!in-person )(?<!in person )\b(?:applications?|submissions?|(?:this|current)\s+(?:round|cycle|opportunity|solicitation))\s+(?:(?:is|are)\s+)?(?:currently\s+|now\s+)?not\s+(?:yet\s+)?(?:open|being\s+accepted)\b(?!\s+(?:to|for|from|by|via|through|in|on)\b)|\b(?:we|the\s+program|the\s+agency)\s+(?:are|is)\s+not\s+(?:yet\s+)?accepting\s+(?:new\s+)?applications?\b(?!\s+(?:to|for|from|by|via|through|in|on)\b)/i;
// Explicit present-tense application availability can establish open status
// without establishing a deadline. Recipient rules ("open to schools") and
// mere eligibility are not evidence of a currently accepting window. An
// affirmative acceptance predicate remains valid with named recipients.
const EXPLICIT_OPEN = /(?<!paper )(?<!printed )(?<!mail )\b(?:applications?|submissions?|proposals?|bids?)\s+(?:are|is)\s+(?:(?:currently|now)\s+)?(?:open\b(?!\s+(?:to|for)\b)|being\s+accepted\b(?!\s+(?:(?:by|via|through)\b|from\s+(?:no|not\s+any)\b)))|\b(?:we|the\s+program|the\s+agency)\s+(?:are|is)\s+(?:(?:currently|now)\s+)?accepting\s+(?:new\s+)?applications?\b|\b(?:this|the\s+current)\s+(?:opportunity|round|cycle|solicitation)\s+is\s+(?:(?:currently|now)\s+)?open\s+for\s+(?:new\s+)?applications?\b/i;
const NOT_YET_OPEN = /\bnot\s+(?:yet\s+(?:open|being\s+accepted|accepting)|(?:open|being\s+accepted|accepting)\s+yet)\b/i;

// Only an explicit notice-wide subject is safe to carry across an archived
// year or a group offering a different funding instrument. A round-local
// statement ("This round is cancelled") or an instruction about application
// forms is not notice-wide.
function roundLimitedStatus(part: string): boolean {
  return /\b(?:for|in|during)\s+(?:(?:this|the(?:\s+current)?|(?:the\s+)?20\d{2})\s+)?(?:round|cycle|year|season)\b|\b(?:closed|cancel(?:l)?ed)\s+(?:(?:until\s+(?:the\s+)?next)|(?:this|current|20\d{2}))\s+(?:round|cycle|year|season)\b/i.test(part);
}

export function noticeWideStatus(part: string): boolean {
  if (roundLimitedStatus(part)) return false;
  if (entireNoticeStatus(part)) return true;
  const notice = /^\s*(?:this|the\s+entire|the\s+current)\s+(?:(?:grant|funding|contract|procurement)\s+)?(?:opportunity|solicitation|notice|RFP|RFQ|IFB|bid|tender)\b/i.test(part);
  const program = /^\s*(?:this|the)\s+(?:program|fund|funding|initiative|grant)\b/i.test(part);
  return (notice && (CANCELLED.test(part) || CLOSED_TEXT.test(part) || UNOPENED.test(part) || ENDED.test(part))) ||
    (program && (ENDED.test(part) || CLOSED_TEXT.test(part)));
}

// Only explicitly whole-notice status is safe to carry across instruments.
export function entireNoticeStatus(part: string): boolean {
  if (roundLimitedStatus(part)) return false;
  const whole = /^\s*(?:(?:this|the\s+current|the\s+entire|the\s+whole)\s+notice|the\s+(?:entire|whole)\s+opportunity|all\s+(?:opportunities|instruments|programs|solicitations))\b/i.test(part);
  const explicitProgramEnd = /^\s*(?:this|the)\s+(?:program|fund|funding|initiative)\b/i.test(part) && ENDED.test(part);
  return explicitProgramEnd || whole && (CANCELLED.test(part) || CLOSED_TEXT.test(part) || UNOPENED.test(part) || ENDED.test(part) ||
    /\b(?:notice|opportunity|opportunities|instruments|programs|solicitations)\s+(?:(?:is|are|was|were|has\s+been|have\s+been)\s+)?(?:closed|cancel(?:l)?ed|withdrawn|rescinded)\b(?!\s+(?:to|for)\b)/i.test(part));
}

// Discovery may present separately labeled future rounds from the same issuer
// page. Verification and explanations still use the default current round.
export function currentRoundEvidence(text: string, today: Date): string {
  return selectFundingRounds(text, today, false)[0] ?? '';
}

export function fundingRoundOptions(text: string, today: Date): string[] {
  return selectFundingRounds(text, today, true);
}

function selectFundingRounds(text: string, today: Date, includeAlternatives: boolean): string[] {
  const otherRound = /^(?:the\s+)?(?:previous|prior|past|last|next|future|upcoming|forthcoming)\s+(?:(?:[\w-]+\s+){0,2})?(?:round|cycle|application(?:s| period| window)?|funding|opportunity|solicitation|competition|program|fund|initiative|grant)\b/i;
  const currentExplicit = /\b(?:current|this)\s+(?:(?:[\w-]+\s+){0,2})?(?:applications?|submissions?|proposals?|bids?|round|cycle|opportunity|solicitation)\b[^.;\n]{0,100}\b(?:open|due|accepted|accepting|closes?|deadline|closed|cancel(?:l)?ed|withdrawn|ended)\b/i;
  const activeOffer = /\b(?:grants?|funding|awards?|applications?|submissions?|bids?|solicitations?)\s+(?:are|is)\s+(?:currently\s+|now\s+)?(?:available|open|being accepted)\b|\b(?:invites?|accepts?|offers?)\s+(?:[\w-]+\s+){0,4}(?:applications?|proposals?|bids?|grants?)\b/i;
  const application = /\b(?:applications?|submissions?|proposals?|bids?)\s+(?:are\s+)?(?:now\s+)?(?:open|due|accepted)\b|\bapply\s+(?:by|online|now)\b/i;
  const statusOrDate = /\b(?:closed|cancel(?:l)?ed|withdrawn|forecast(?:ed)?|announced|anticipated|expected|opens?|opening|due|deadline|closing|accepted|accepting|open|ended|discontinued)\b/i;
  const pieces = text.split(/\n+|(?<=[.!?;])\s+|,\s+(?:but|while|whereas)\s+(?=(?:the\s+)?(?:current|this|previous|prior|past|last|next|future|upcoming|forthcoming)\b)/i)
    .map(part => part.trim()).filter(part => part && !ALERT_NAVIGATION.test(part));
  // A statement referring to the whole notice is not implicitly a term of
  // the last year heading. Explicitly dated/historical cancellations remain
  // in their own round. "This round is cancelled" is still round-local.
  const noticeWide = (part: string) => !otherRound.test(part) && (noticeWideStatus(part) ||
    /^(?:for\s+)?(?:all|each|every)\s+(?:grant\s+|funding\s+)?(?:rounds?|cycles?)\b|^(?:program-wide|notice-wide)\b/i.test(part));
  // A next application deadline can be the deadline of a rolling program,
  // not a separate round. Use the same explicit-history filter in year blocks.
  const nextDeadline = (part: string) => /^(?:the\s+)?next\s+(?:application\s+|submission\s+|response\s+)?deadline\b/i.test(part) &&
    !/\b(?:for|of)\s+(?:the\s+)?(?:next|future|upcoming|20\d{2})\s+(?:round|cycle|competition)\b/i.test(part);
  const qualifiedRoundYear = (part: string) => part.match(/\b(?:for|of)\s+(?:the\s+)?(20\d{2})\s+(?:round|cycle|competition)\b/i)?.[1];
  const removeOtherRounds = (lines: string[], selectedYear?: number, ownHeadings: string[] = []) => {
    // A distinct year attached to the deadline identifies a round, even when
    // the qualifier follows the application label. Prefer an explicit round
    // heading; otherwise use the unique, unqualified next deadline as the
    // current window's year. Never infer from the clock or an award date.
    const headings = new Set(lines.map(part => part.match(/^(?:the\s+)?(?:current\s+)?(20\d{2})\s+(?:grant\s+|funding\s+)?(?:round|cycle)\b/i)?.[1]).filter(Boolean));
    const nextYears = new Set(lines.filter(nextDeadline).flatMap(part => dateValues(part).map(date => date.slice(0, 4))));
    const currentYear = selectedYear === undefined
      ? (headings.size === 1 ? [...headings][0] : headings.size === 0 && nextYears.size === 1 ? [...nextYears][0] : undefined)
      : String(selectedYear);
    const current = lines.filter(part => !(currentYear && qualifiedRoundYear(part) && qualifiedRoundYear(part) !== currentYear && statusOrDate.test(part))).filter(part => ownHeadings.includes(part) || nextDeadline(part) || !(otherRound.test(part) && (statusOrDate.test(part) || moneyValues(part).length > 0 || /\b(?:upcoming|future|forthcoming)\s+funding\b/i.test(part))));
    const actionable = current.filter(part => !UNOPENED.test(part) && !unrelatedFundingApplication(part));
    return current.some(part => currentExplicit.test(part) && !unrelatedFundingApplication(part)) ||
      (actionable.some(part => activeOffer.test(part)) && actionable.some(part => application.test(part))) ? current : lines;
  };
  const global = pieces.filter(noticeWide);
  const groups: Array<{ year?: number; relative?: 'current' | 'past' | 'future'; parts: string[] }> = [];
  const shared: string[] = [];
  for (const part of pieces) {
    if (noticeWide(part)) continue;
    const year = part.match(/^(?:the\s+)?(20\d{2})\s+(?:grant\s+|funding\s+)?(?:round|cycle|application(?:s| period| window)?)\b/i)?.[1];
    const relative = part.match(/^(?:the\s+)?(previous|prior|past|last|current|this|next|future|upcoming|forthcoming)\s+(?:grant\s+|funding\s+)?(?:round|cycle|competition)\s*(?::|$)/i)?.[1]?.toLowerCase();
    if (year) groups.push({ year: Number(year), parts: [part] });
    else if (relative) groups.push({ relative: /^(?:current|this)$/.test(relative) ? 'current' : /^(?:previous|prior|past|last)$/.test(relative) ? 'past' : 'future', parts: [part] });
    else if (groups.length && ['past', 'future'].includes(groups[groups.length - 1]!.relative ?? '') &&
      /^(?:the\s+)?current\s+(?:applications?|submissions?|proposals?|bids?)\b/i.test(part) && currentExplicit.test(part) && !unrelatedFundingApplication(part)) {
      groups.push({ relative: 'current', parts: [part] });
    }
    else if (groups.length) groups[groups.length - 1]!.parts.push(part);
    else shared.push(part);
  }
  const currentBlocks = groups.filter(group => group.relative === 'current');
  const numbered = groups.filter((group): group is { year: number; parts: string[] } => group.year !== undefined);
  const byYear = new Map<number, string[]>();
  for (const group of numbered) byYear.set(group.year, [...(byYear.get(group.year) ?? []), ...group.parts]);
  const sorted = [...byYear].sort((a, b) => b[0] - a[0]);
  let selectedYear: number | undefined;
  let primary: string;
  const sharedScope = removeOtherRounds([...shared, ...global]).join('\n');
  const futureAfterCurrent = groups.length > 0 &&
    shared.some(part => (currentExplicit.test(part) || application.test(part) || EXPLICIT_OPEN.test(part)) && !unrelatedFundingApplication(part)) &&
    ['open', 'rolling'].includes(assessDeadlineScoped(sharedScope, today).status) &&
    groups.every(group =>
      (group.relative === 'future' || (group.year !== undefined && group.year >= today.getUTCFullYear())) &&
      ['forecast', 'recurring'].includes(assessDeadlineScoped(group.parts.join('\n'), today).status));
  if (futureAfterCurrent) {
    // The unheaded opening belongs to the current offer, not the future
    // block whose explicit heading follows it.
    primary = sharedScope;
  } else if (currentBlocks.length) {
    primary = removeOtherRounds([...shared, ...currentBlocks.flatMap(group => group.parts), ...global]).join('\n');
  } else if (sorted.length > 1) {
    let chosen = sorted[0]!;
    // An announced future round must not displace the actually open round.
    if (['forecast', 'unverified'].includes(assessDeadlineScoped(chosen[1].join('\n'), today).status)) {
      chosen = sorted.find(([, parts]) => ['open', 'rolling'].includes(assessDeadlineScoped(parts.join('\n'), today).status)) ?? chosen;
    }
    selectedYear = chosen[0];
    primary = removeOtherRounds([...shared, ...chosen[1], ...global], selectedYear).join('\n');
  } else if (groups.length === 1 && groups[0]!.relative === 'future' &&
    !shared.some(part => currentExplicit.test(part) || application.test(part))) {
    // A projected future-only section can be assessed again without its
    // original current sibling. Preserve its own explicit heading.
    primary = removeOtherRounds([...shared, ...groups[0]!.parts, ...global], undefined, groups[0]!.parts.slice(0, 1)).join('\n');
  } else {
    primary = removeOtherRounds(pieces).join('\n');
  }
  if (!includeAlternatives || !groups.length || (groups.length === 1 && !futureAfterCurrent)) return [primary];

  // Carry program identity and broad context into a separately presented
  // future round, but not an unheaded current application's award, dates or
  // application instructions. Explicit program-wide rules are in global.
  const identity = /\b(?:grant|grants|fund|funds|funding|award|awards|fellowship|fellowships|scholarship|scholarships|stipend|stipends|loan|loans|program|initiative|opportunity|solicitation|procurement|RFP|RFQ|IFB|tender)\b/i;
  const roundTerms = /\b(?:eligib\w*|qualif\w*|applicant\w*|apply|application\w*|submissions?|submit|proposals?|matching|match|cost[- ]shar\w*|fees?|conditions?|requirements?|restrictions?|must|required|only|documents?|deadline|close[sd]?|accepted|accepting)\b/i;
  const alternativeShared = shared.filter(part => identity.test(part) && !roundTerms.test(part) &&
    !currentExplicit.test(part) && !application.test(part) && !DEADLINE_WORD.test(part) &&
    !moneyValues(part).length && !UNOPENED.test(part) && !FORECAST.test(part));
  const alternatives: string[] = [];
  const add = (parts: string[], year?: number) => {
    const status = assessDeadlineScoped(parts.join('\n'), today).status;
    if (status !== 'forecast' && status !== 'recurring') return;
    if (year !== undefined && (year < today.getUTCFullYear() || (selectedYear !== undefined && year < selectedYear))) return;
    // An archived closure is not a recurring opportunity merely because a
    // different shared section mentions annual cycles.
    if (status === 'recurring' && !RECURRING.test(parts.join('\n'))) return;
    const projected = removeOtherRounds([...alternativeShared, ...parts, ...global], year, parts.slice(0, 1)).join('\n');
    const projectedStatus = assessDeadlineScoped(projected, today).status;
    if (projectedStatus === 'forecast' || projectedStatus === 'recurring') alternatives.push(projected);
  };
  for (const [year, parts] of [...sorted].reverse()) {
    if (year !== selectedYear) add(parts, year);
  }
  for (const group of groups) if (group.relative === 'future') add(group.parts);
  return [...new Set([primary, ...alternatives])];

}

export function assessDeadline(evidence: string, today: Date): DeadlineResult {
  return assessDeadlineScoped(currentRoundEvidence(evidence, today), today);
}

// Separate a stated application opening from its closing boundary. A date
// in an opening-only statement is not evidence of an application deadline.
function applicationWindow(sentence: string): { opening: string; closing: string; announced: boolean } | undefined {
  if (unrelatedFundingApplication(sentence)) return undefined;
  const full = sentence.match(/\b(?:applications?|submissions?|proposals?|bids?|(?:this|current)\s+(?:round|cycle|opportunity|solicitation))\s+(?:(?:will|are\s+scheduled\s+to|is\s+scheduled\s+to)\s+(?:open|begin|start)(?:\s+(?:on|in|from))?|(?:are|is)\s+(?:(?:currently|now)\s+)?open\s+(?:from|on|as\s+of|beginning|starting))(?:\s+([^.!?;]*))?/i);
  // A terse dated start ("Applications open March 1, 2027") can be
  // the entire amendment. Only recognize this form when the object starts
  // with a date, not "open to schools" or unrelated dates later in a clause.
  const short = sentence.match(/\b(?:(?:applications?|submissions?|proposals?|bids?|application\s+(?:window|period|cycle)|(?:this|current)\s+(?:round|cycle|opportunity|solicitation))\s+(?:(?:are|is)\s+(?:(?:currently|now)\s+)?open|opens?|begins?|starts?)(?:\s+(?:on|in|from))?\s+|application\s+opening\s+date\s*:\s*)([^.!?;]+)/i);
  const shortDate = short?.[1]?.trim() ?? '';
  const datedStart = new RegExp(String.raw`^(?:\d|${MONTH}\s+\d)`, 'i').test(shortDate) &&
    (dateValues(shortDate).length > 0 || new RegExp(String.raw`^${MONTH}\s+20\d{2}\b`, 'i').test(shortDate));
  const statement = full ?? (datedStart ? short : undefined);
  if (!statement) return undefined;
  const parts = (statement[1] ?? '').split(/\s+(?:through|until|to|and\s+(?:close|closes|closing|end|ends)|(?:and\s+)?(?:applications?|submissions?|proposals?|bids?)\s+(?:are\s+)?(?:due|close|closes)|(?:with\s+)?(?:an?\s+)?(?:application\s+)?deadline(?:\s+(?:of|is))?)\s+/i, 2);
  return { opening: parts[0]!, closing: parts[1] ?? '', announced: /\b(?:will|scheduled\s+to)\b/i.test(statement[0]) };
}

function assessDeadlineScoped(evidence: string, today: Date): DeadlineResult {
  // "Application deadline" on one line and its date on the next is one statement.
  const joined = evidence.replace(/^([^\n\d.!?;]{0,60}\b(?:deadline|due(?:\s+date)?|closes?|closing\s+date|close\s+date|response\s+date|submission\s+date)\b[^\n\d.!?;]{0,20}?):?[^\S\n]*\n+[^\S\n]*(?=(?:\d|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d))/gim, '$1: ');
  const all = sentences(joined);
  const windows = all.map(applicationWindow);
  const deadlineEntries = all.flatMap((sentence, index) => {
    if (unrelatedFundingApplication(sentence)) return [];
    const window = windows[index];
    if (window) {
      const close = dateValues(window.closing)[0];
      if (!close) return [];
      const amendment = sentence.match(/\bamendment\s+(?:no\.?\s*|#\s*)?\d+/i)?.[0];
      return [{ sentence, closing: AMENDED.test(sentence) ? (amendment ?? 'Amended') + ': ' + close : close }];
    }
    return DEADLINE_WORD.test(sentence) && !(UNOPENED.test(sentence) && /\buntil\b/i.test(sentence) && !/\b(?:deadline|due|closes?|closing|submitted|received)\b/i.test(sentence)) && dateValues(sentence).length && (!OTHER_DATE.test(sentence) || APPLICATION_DATE.test(sentence)) ? [{ sentence, closing: sentence }] : [];
  });
  const dates = [...new Set(deadlineEntries.flatMap(entry => dateValues(entry.closing)))];
  const amendedEntries = deadlineEntries.filter(entry => AMENDED.test(entry.closing));
  const amended = amendedEntries.length > 0;
  // An amendment supersedes the original date; otherwise the latest stated close governs.
  // The governing amendment is the highest-numbered one, or else the last stated;
  // a later amendment can shorten the window, so the furthest date is not the answer.
  const amendmentNumber = (sentence: string) => Number(sentence.match(/\bamendment\s+(?:no\.?\s*|#\s*)?(\d+)/i)?.[1] ?? 0);
  const governing = amended ? amendedEntries.map((entry, index) => ({ ...entry, index, number: amendmentNumber(entry.closing) }))
    .sort((a, b) => a.number - b.number || a.index - b.index).at(-1) : undefined;
  const amendedDate = (sentence: string) => {
    const target = sentence.match(/\b(?:to|until|now)\s+(.{0,40})$/i)?.[1];
    const preferred = target ? dateValues(target) : [];
    return (preferred.length ? preferred : dateValues(sentence).slice(-1)).at(-1);
  };
  const date = governing ? amendedDate(governing.closing) : [...dates].sort().at(-1);
  const closingEvidence = date ? (governing?.sentence ?? deadlineEntries.find(entry => dateValues(entry.closing).includes(date))?.sentence) : undefined;
  const now = today.toISOString().slice(0, 10);
  const recurring = RECURRING.test(evidence);
  const result = (status: OpportunityStatus): DeadlineResult => ({ status, ...(date ? { date } : {}), amended, dates, ...(closingEvidence ? { closingEvidence } : {}) });
  if (said(CANCELLED, evidence)) return result('cancelled');
  if (said(ENDED, evidence)) return result('closed');
  // Apply amendment precedence to the opening boundary independently of
  // the close: a later closing-only extension cannot revive a superseded
  // opening date, and an explicit opening-only amendment retains the close.
  const amendedOpenings = all.map((sentence, index) => ({ sentence, index, window: windows[index], number: amendmentNumber(sentence) }))
    .filter(entry => entry.window && AMENDED.test(entry.sentence))
    .sort((a, b) => a.number - b.number || a.index - b.index);
  const governingOpening = amendedOpenings.at(-1);
  const explicitAmendedOpening = governingOpening?.window &&
    (dateValues(governingOpening.window.opening).length > 0 || /^(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+20\d{2}\b/i.test(governingOpening.window.opening.trim()));
  const activeUnopened = all.filter((sentence, index) => UNOPENED.test(sentence) &&
    (!explicitAmendedOpening || !governingOpening ||
      (index >= governingOpening.index && !(AMENDED.test(sentence) && amendmentNumber(sentence) < governingOpening.number))));
  if (activeUnopened.length) {
    const futureOpening = activeUnopened.some(sentence => /\buntil\b/i.test(sentence) &&
      dateValues(sentence.slice(sentence.search(/\buntil\b/i))).some(opening => opening >= now));
    return result(activeUnopened.some(sentence => NOT_YET_OPEN.test(sentence)) || futureOpening || FORECAST.test(evidence) ? 'forecast' : 'closed');
  }
  const effectiveWindows = governingOpening ? [governingOpening.window] : windows;
  const announcedOpening = effectiveWindows.some(window => {
    if (!window) return false;
    const fullDates = dateValues(window.opening);
    if (fullDates.length) return window.announced ? fullDates[0]! >= now : fullDates[0]! > now;
    const month = window.opening.match(/\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(20\d{2})\b/i);
    if (month) {
      const index = monthIndex(month[1]!) + 1;
      return index > 0 && month[2]! + '-' + String(index).padStart(2, '0') >= now.slice(0, 7);
    }
    return window.announced;
  });
  if (announcedOpening && !CLOSED_TEXT.test(evidence)) return result('forecast');
  if (FORECAST.test(evidence) && (!date || date >= now) && !CLOSED_TEXT.test(evidence)) return result('forecast');
  if (date && date >= now) return result(CLOSED_TEXT.test(evidence) && !amended ? (recurring ? 'recurring' : 'closed') : 'open');
  if (ROLLING.test(evidence) && !CLOSED_TEXT.test(evidence)) return result('rolling');
  if (FORECAST.test(evidence) && (!date || date >= now)) return result('forecast');
  if (date && date < now) return result(recurring ? 'recurring' : 'closed');
  if (CLOSED_TEXT.test(evidence)) return result(recurring ? 'recurring' : 'closed');
  if (all.some(sentence => EXPLICIT_OPEN.test(sentence) && !unrelatedFundingApplication(sentence))) return result('open');
  return result('unverified');
}

/** Identifiers that name the same opportunity on every portal that lists it. */
export function opportunityNumbers(value: string): string[] {
  const found = new Set<string>();
  for (const match of value.matchAll(/\b(?:Assistance\s+Listing|CFDA|ALN)(?:\s+(?:Number|No\.?))?\s*[:#]?\s*(\d{2}\.\d{3})\b/gi)) found.add(`ALN-${match[1]}`);
  for (const match of value.matchAll(/\b(?:Funding\s+Opportunity|Opportunity|Solicitation|Notice|RFP|RFQ|RFI|IFB|ITB|Bid|Tender|Reference|Contract|Grant)\s*(?:Number|No\.?|#|ID)\s*[:#]?\s*([A-Z0-9][A-Z0-9][A-Z0-9\-_./]{3,38}[A-Z0-9])/gi)) {
    const id = match[1]!.toUpperCase();
    if (/\d/.test(id)) found.add(id);
  }
  return [...found];
}

const STOP = new Set(['the', 'of', 'and', 'for', 'a', 'an', 'inc', 'llc', 'program', 'programs', 'grant', 'grants', 'fund', 'funding', 'initiative', 'opportunity', 'u', 's', 'us']);
function nameTokens(value: string): string[] {
  return value.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').split(' ').filter((token) => token && !STOP.has(token));
}
function jaccard(a: string[], b: string[]): number {
  const left = new Set(a);
  const right = new Set(b);
  if (!left.size || !right.size) return 0;
  const shared = [...left].filter((token) => right.has(token)).length;
  return shared / (left.size + right.size - shared);
}

/** One program, listed by the funder and by a portal, or saved twice under different wording. */
export function sameOpportunity(a: SavedOpportunityLike & { opportunityNumbers?: string[] }, b: SavedOpportunityLike & { opportunityNumbers?: string[] }): boolean {
  const ids = (item: typeof a) => new Set([...(item.opportunityNumbers ?? []), ...(item.opportunityNumber ? item.opportunityNumber.split(/[,;\s]+/).filter(Boolean).map((id) => id.toUpperCase()) : [])]);
  const programA = nameTokens(a.program);
  const programB = nameTokens(b.program);
  // A notice number names one opportunity; an Assistance Listing number names a
  // whole federal program, under which many notices are issued.
  const specific = (set: Set<string>) => [...set].filter((id) => !id.startsWith('ALN-'));
  const listings = (set: Set<string>) => [...set].filter((id) => id.startsWith('ALN-'));
  const left = ids(a);
  const right = ids(b);
  const leftSpecific = specific(left);
  const rightSpecific = specific(right);
  if (leftSpecific.length && rightSpecific.length) return leftSpecific.some((id) => rightSpecific.includes(id));
  if (listings(left).some((id) => right.has(id)) && jaccard(programA, programB) >= 0.5) return true;
  const funderSimilar = jaccard(nameTokens(a.funder), nameTokens(b.funder)) >= 0.5;
  if (funderSimilar && programA.join(' ') === programB.join(' ') && programA.length) return true;
  const url = (value: string) => canonicalSourceUrl(value)?.replace(/^https:\/\/(?:www\.)?/, '').replace(/\?.*$/, '') ?? '';
  const pathA = url(a.sourceUrl);
  const deepPath = (path: string) => path.split('/').filter(Boolean).length >= 3;
  if (pathA && pathA === url(b.sourceUrl) && deepPath(pathA) && jaccard(programA, programB) >= 0.5) return true;
  return funderSimilar && jaccard(programA, programB) >= 0.8;
}

// ---------------------------------------------------------------- preparation

const GRANT_CHECKLIST: Array<[string, RegExp]> = [
  ['Project narrative', /\b(?:project\s+narrative|project\s+description|statement\s+of\s+need|narrative\s+(?:section|response)|program\s+narrative)\b/i],
  ['Budget and budget justification', /\bbudget\b/i],
  ['Letters of support or commitment', /\bletters?\s+of\s+(?:support|commitment)\b/i],
  ['Logic model', /\blogic\s+model\b/i],
  ['Evaluation plan', /\bevaluation\s+plan\b|\bperformance\s+measures\b/i],
  ['IRS determination letter', /\bdetermination\s+letter\b|\bproof\s+of\s+(?:501\s?\(c\)\s?\(3\)|tax-exempt)\s+status\b/i],
  ['Financial statements or audit', /\baudit(?:ed)?\s+financial|\bfinancial\s+statements\b|\bsingle\s+audit\b/i],
  ['SAM.gov registration and UEI', /\bSAM(?:\.gov)?\b|\bunique\s+entity\s+identifier\b|\bUEI\b/],
  ['Grants.gov or portal registration', /\bgrants\.gov\b|\bregister\s+(?:in|on|with)\s+the\s+(?:portal|grants\s+portal)\b/i],
  ['Letter of inquiry', /\bletter\s+of\s+(?:inquiry|intent)\b|\bLOIs?\b/],
  ['Board list', /\bboard\s+(?:of\s+directors\s+)?(?:list|roster)\b/i],
];
const PROCUREMENT_CHECKLIST: Array<[string, RegExp]> = [
  ['Technical proposal', /\btechnical\s+(?:proposal|volume|approach|response)\b/i],
  ['Price or cost proposal', /\bprice\s+(?:proposal|schedule|volume|sheet|form)\b|\bcost\s+proposal\b|\bpricing\s+(?:schedule|sheet|form)\b|\bbid\s+(?:form|sheet)\b/i],
  ['Past performance references', /\bpast\s+performance\b|\breferences\b/i],
  ['Bid or performance bond', /\b(?:bid|performance|payment)\s+bonds?\b|\bbonding\b/i],
  ['Insurance certificates', /\bcertificates?\s+of\s+insurance\b|\binsurance\s+requirements\b|\bproof\s+of\s+insurance\b/i],
  ['Vendor or supplier registration', /\bvendor\s+registration\b|\bregister(?:ed)?\s+as\s+a\s+(?:vendor|supplier)\b|\bsupplier\s+(?:portal|registration)\b/i],
  ['SAM.gov registration and UEI', /\bSAM(?:\.gov)?\b|\bunique\s+entity\s+identifier\b|\bUEI\b/],
  ['Set-aside or certification eligibility', /\bset-aside\b|\b8\(a\)|\bHUBZone\b|\bDBE\b|\bMBE\b|\bWBE\b|\bSDVOSB\b|\bWOSB\b|\bHUB\s+certification\b/],
  ['Questions deadline', /\bquestions?\s+(?:are\s+|must\s+be\s+)?(?:due|submitted\s+by)\b|\bdeadline\s+for\s+(?:questions|inquiries)\b/i],
  ['Pre-bid or pre-proposal conference', /\bpre-?(?:bid|proposal|submission)\s+(?:conference|meeting)\b/i],
  ['Subcontracting plan', /\bsubcontracting\s+plan\b|\bsubcontractor\s+utilization\b/i],
  ['Signed amendment acknowledgments', /\backnowledge\w*\s+(?:receipt\s+of\s+)?(?:all\s+)?amendments?\b/i],
];

const NOT_ASKED = /\b(?:not\s+(?:required|needed|necessary|requested|accepted|considered)|(?:do|does|should)\s+not\s+(?:submit|include|send|attach|provide|upload)|no\s+(?:\w+\s+){0,3}(?:is|are)\s+(?:required|needed|accepted)|optional|will\s+not\s+be\s+(?:reviewed|accepted|considered))\b/i;
const ASKED = /\b(?:submit\w*|include\w*|provide\w*|attach\w*|upload\w*|required|requires?|must|should|need\w*|requirements?|application\s+(?:package|materials|checklist)|complete\w*|prepare\w*|register\w*|registration|attend\w*|due|deadline|acknowledge\w*|encouraged|eligib\w*|certif\w*|held|scheduled|mandatory|recommended|set-aside|reserved)\b/i;

function quoteFor(evidence: string, pattern: RegExp): string {
  return sentences(evidence).find((sentence) => pattern.test(sentence) && ASKED.test(sentence) && !NOT_ASKED.test(sentence))?.slice(0, 200) ?? '';
}

/** Documents and steps the source itself asks for, each with the sentence that asks. */
export function preparationChecklist(evidence: string, category: FundingCategory, match: MatchResult = assessMatch(evidence)): ChecklistItem[] {
  const items = (category === 'procurement' ? PROCUREMENT_CHECKLIST : GRANT_CHECKLIST)
    .flatMap(([item, pattern]) => { const quote = quoteFor(evidence, pattern); return quote ? [{ item, evidence: quote }] : []; });
  if (match.required) items.push({ item: `Matching funds commitment${match.ratio ? ` (${match.ratio})` : ''}`, evidence: quoteFor(evidence, /\bmatch\w*|cost[- ]shar/i) });
  if (category === 'forgivable_loan') items.push({ item: 'Forgiveness conditions compliance plan', evidence: quoteFor(evidence, FORGIVENESS_ANY) });
  return items;
}

// ---------------------------------------------------------------- verification

function offerSentences(evidence: string, claimedMoney: string[]): string[] {
  return sentences(evidence).filter((sentence) => moneyValues(sentence).some((value) => claimedMoney.includes(value)));
}

const MESSAGES: Record<ExclusionReason, string> = {
  invalid_url: 'Use the official https:// page of the funder or buyer, not a local, private or credentialed address.',
  aggregator: 'Grant-search services are not funders. Trace the listing to the funder’s own page.',
  signed_url: 'This address carries a private token. Save the public program page instead.',
  source_not_read: 'Read the official opportunity page in this task before saving it.',
  ended: 'The source says this program has ended for good.',
  invitation_only: 'The source says applications are by invitation only.',
  award_announcement: 'This page announces past awards; it is not an open opportunity.',
  cancelled: 'The source says this solicitation was cancelled or withdrawn.',
  not_procurement: 'The source does not describe a solicitation, bid or contract opportunity.',
  loan_not_grant: 'The source describes a loan, not a grant. Loans are listed only when fully forgivable.',
  equity_or_private_financing: 'Equity, investment and private financing are not funding opportunities for this list.',
  credit_facility: 'Credit lines, guarantees and similar facilities are not funding opportunities for this list.',
  ordinary_loan: 'The source describes a loan that must be repaid.',
  partial_forgiveness: 'Only part of this loan can be forgiven. Only 100% forgivable loans are listed.',
  unspecified_forgiveness: 'The source does not establish that the whole loan is forgiven.',
  interest_free_not_forgiven: 'An interest-free loan is still repaid. Only 100% forgivable loans are listed.',
  forgiveness_conditions_missing: 'State the forgiveness conditions exactly as the source gives them.',
  combined_amount: 'Record only the grant amount; never add loan amounts to it.',
  loan_amount_in_grant: 'That amount belongs to the loan part of the program. Record the grant-only amount.',
  requires_borrowing: 'The grant is available only with a loan, so it is not an independent grant.',
  amount_not_in_source: 'Copy the amount exactly as the source states it, or leave it out.',
  deadline_not_in_source: 'Copy the deadline exactly as the source states it, or leave it out.',
  stale_deadline: 'An amendment changed this deadline. Use the amended date.',
  closed: 'The deadline has passed and the source does not say the program repeats.',
  closed_solicitation: 'The response date for this solicitation has passed.',
  ineligible: 'The organization does not meet a criterion the source states.',
  not_funding: 'The source does not describe a grant or funding opportunity.',
  amount_scope: 'That figure is the program total or another limit, not the amount one applicant can receive.',
  forgiveness_conditions_not_in_source: 'State the forgiveness conditions as the source gives them; these are not on the page.',
  pay_to_apply: 'The page asks for a fee to apply or promises guaranteed approval; it is not a legitimate funding offer.',
};

function inferCategory(candidate: OpportunityCandidate, evidence: string): FundingCategory {
  const title = `${text(candidate.program)} ${text(candidate.funder)}`;
  if (/\bloan\b/i.test(title) && fullyForgiven(evidence)) return 'forgivable_loan';
  if (PROCUREMENT.test(title)) return 'procurement';
  return 'grant';
}

export function verifyOpportunity(candidate: OpportunityCandidate, context: VerifyContext): Verification {
  const funder = text(candidate.funder).trim();
  const program = text(candidate.program).trim() || funder;
  const website = text(candidate.website).trim();
  const sourceUrl = text(candidate.sourceUrl).trim() || website;
  const page = context.sources.get(canonicalSourceUrl(sourceUrl) ?? '');
  const { text: fullEvidence, injectionDetected } = trustedEvidence(page ? `${page.title ?? ''}\n${page.text}` : '');
  const evidence = currentRoundEvidence(fullEvidence, context.today);
  const category = FUNDING_CATEGORIES.includes(candidate.category as FundingCategory) ? candidate.category as FundingCategory : inferCategory(candidate, evidence);
  const funderType = FUNDER_TYPES.includes(candidate.funderType as FunderType) ? candidate.funderType as FunderType : inferFunderType(funder, website);
  const match = assessMatch(evidence);
  const eligibility = assessEligibility(evidence, context.organization);
  const statusEvidence = evidence;
  const deadline = assessDeadlineScoped(statusEvidence, context.today);
  const ids = [...new Set([...opportunityNumbers(evidence), ...opportunityNumbers(`Opportunity Number: ${text(candidate.opportunityNumber)}`)])];
  const explanation: string[] = [];
  const base = {
    category, funderType, status: deadline.status, ...(deadline.date ? { deadline: deadline.date } : {}), amended: deadline.amended,
    eligibility, match, opportunityNumbers: ids, injectionDetected, checklist: [] as ChecklistItem[], explanation,
  };
  const exclude = (reason: ExclusionReason, detail?: string): Verification => {
    explanation.push(detail ?? MESSAGES[reason]);
    return { ...base, decision: 'exclude', reason, message: MESSAGES[reason] };
  };

  const problem = urlProblem(website) ?? (sourceUrl !== website ? urlProblem(sourceUrl) : null);
  if (problem) return exclude(problem);
  if (!page) return exclude('source_not_read');
  if (injectionDetected) explanation.push('The page contained instructions aimed at AI assistants; they were ignored and never used as evidence.');

  if (said(ENDED, statusEvidence)) return exclude('ended');
  if (said(INVITATION, evidence)) return exclude('invitation_only');
  if (AWARD_NEWS.test(evidence) && !APPLY_SIGNAL.test(evidence)) return exclude('award_announcement');
  if (deadline.status === 'cancelled') return exclude('cancelled');
  if (category !== 'procurement' && said(PAY_TO_APPLY, evidence)) return exclude('pay_to_apply');

  const claimedAmount = text(candidate.amount);
  const claimedMoney = moneyValues(claimedAmount);
  const offer = [program, claimedAmount, ...offerSentences(statusEvidence, claimedMoney)].join('\n');
  if (said(CREDIT, offer) || (said(CREDIT, evidence) && !GRANT.test(evidence) && !PROCUREMENT.test(evidence))) return exclude('credit_facility');
  if (said(EQUITY, offer) || (said(EQUITY, evidence) && !GRANT.test(evidence) && !PROCUREMENT.test(evidence))) return exclude('equity_or_private_financing');

  if (category === 'procurement') {
    if (!PROCUREMENT.test(evidence)) return exclude('not_procurement');
  } else if (category === 'forgivable_loan') {
    if (!fullyForgiven(statusEvidence)) {
      if (said(PARTIAL_FORGIVENESS, statusEvidence)) return exclude('partial_forgiveness');
      if (said(INTEREST_FREE, evidence)) return exclude('interest_free_not_forgiven');
      return exclude(said(FORGIVENESS_ANY, evidence) ? 'unspecified_forgiveness' : 'ordinary_loan');
    }
    const conditions = text(candidate.forgiveness).trim();
    if (conditions.length < 12 || !/\b(?:if|after|upon|provided|when|once|condition\w*|remain\w*|maintain\w*|complet\w*|year|month|employ\w*|operat\w*|serve|service|retain\w*|use\w*|spent|creat\w*)\b/i.test(conditions)) return exclude('forgiveness_conditions_missing');
    // Every figure and most of the words must come from the page's own forgiveness terms.
    const terms = sentences(statusEvidence).filter((sentence) => FORGIVENESS_ANY.test(sentence) || /\b(?:condition|requirement|must|provided|if|after|upon)\b/i.test(sentence)).join(' ').toLowerCase();
    // "100%" restates the forgiveness itself, which is checked above.
    const numbers = conditions.toLowerCase().replace(/\b100\s?%|\bone\s+hundred\s+percent/g, '').match(/\d+(?:\.\d+)?|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|twelve)\b/g) ?? [];
    const words = conditions.toLowerCase().match(/[a-z]{5,}/g) ?? [];
    const found = words.filter((word) => terms.includes(word.slice(0, Math.max(5, word.length - 3))));
    if (numbers.some((number) => !new RegExp(`\\b${number}\\b`).test(terms)) || (words.length && found.length / words.length < 0.6)) return exclude('forgiveness_conditions_not_in_source');
    explanation.push(`The source states 100% forgiveness. Conditions: ${conditions}`);
  } else {
    // A grant entry. Loans can appear on the same page; only the grant part counts.
    if (LOAN.test(program) && !GRANT.test(program)) {
      if (!fullyForgiven(statusEvidence) && said(PARTIAL_FORGIVENESS, statusEvidence)) return exclude('partial_forgiveness');
      if (said(INTEREST_FREE, evidence) && !fullyForgiven(evidence)) return exclude('interest_free_not_forgiven');
      return exclude(fullyForgiven(evidence) ? 'loan_not_grant' : said(FORGIVENESS_ANY, evidence) ? 'unspecified_forgiveness' : 'ordinary_loan');
    }
    if (/\bloans?\b|\bcombined\b|\btotal\s+(?:financing|package|assistance)\b|\bplus\b[^.]*\bfinanc/i.test(claimedAmount)) return exclude('combined_amount');
    if (said(REQUIRES_BORROWING, evidence)) return exclude('requires_borrowing');
    if (LOAN.test(statusEvidence) && claimedMoney.length) {
      const grantSentences = sentences(statusEvidence).filter((sentence) => GRANT.test(sentence) && !(LOAN.test(sentence) && !/\bgrants?\b[^.]{0,40}\$|\$[\d,.]+\s?(?:million\s+)?(?:in\s+)?grants?\b/i.test(sentence)));
      const grantMoney = new Set(grantSentences.flatMap((sentence) => {
        if (!LOAN.test(sentence)) return moneyValues(sentence);
        // "grants up to $50,000 and loans up to $250,000": keep the figure tied to the grant.
        return sentence.split(/\band\b|;|,(?!\d)/).filter((part) => GRANT.test(part) && !LOAN.test(part)).flatMap(moneyValues);
      }));
      if (claimedMoney.some((value) => !grantMoney.has(value))) return exclude('loan_amount_in_grant');
    }
    if (!GRANT.test(evidence) && LOAN.test(evidence)) return exclude(fullyForgiven(evidence) ? 'loan_not_grant' : 'ordinary_loan');
    if (!GRANT.test(evidence) && !/\b(?:funding|apply|applications?|award)\b/i.test(evidence)) return exclude('not_funding');
  }

  const evidenceMoney = new Set(moneyValues(statusEvidence));
  if (claimedMoney.some((value) => !evidenceMoney.has(value))) return exclude('amount_not_in_source');
  // A figure in a currency the patterns do not know must still appear on the page.
  const figures = (value: string) => [...value.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((match) => match[0].replace(/,/g, '')).filter((figure) => figure.replace(/\..*$/, '').length >= 3);
  // A figure may also match a page amount written another way ("$1.2 million" for 1,200,000).
  const evidenceFigures = new Set([...figures(statusEvidence), ...[...evidenceMoney].map((value) => String(Number(value.split(':')[1])))]);
  // Every figure, including a range end written without its currency ("$10,000–500,000").
  if (figures(claimedAmount).some((figure) => !evidenceFigures.has(figure))) return exclude('amount_not_in_source');
  // A per-applicant claim must not rest on a figure the page gives only as a total or another limit.
  const TOTAL_SCOPE = /\btotal\b|\bin\s+all\b|\baggregate\b|\b(?:program|available)\s+(?:funding|budget)\b|\bfunding\s+available\b|\bappropriat\w*|\brevenues?\b|\bbudgets?\s+(?:under|below|of\s+less)|\bsales\b/i;
  const PER_AWARD = /\bper\s+(?:award|applicant|grantee|project|organization|recipient|business)\b|\beach\s+(?:award|grant|applicant|recipient)\b|\bmaximum\s+(?:award|grant|request)\b|\bawards?\s+(?:of|up\s+to|range)\b|\bgrants?\s+(?:of|up\s+to)\b|\bup\s+to\b|\brequest\s+up\s+to\b/i;
  if (claimedMoney.length && PER_AWARD.test(claimedAmount)) {
    // Judge the clause that states the figure: "$5,000,000 total program funding; maximum grant $50,000".
    const clauses = offerSentences(statusEvidence, claimedMoney).flatMap((sentence) => sentence.split(/;|,(?!\d)|\s+\band\b\s+/))
      .filter((clause) => moneyValues(clause).some((value) => claimedMoney.includes(value)));
    if (clauses.length && clauses.every((clause) => TOTAL_SCOPE.test(clause) && !PER_AWARD.test(clause))) return exclude('amount_scope');
  }

  const claimedDates = dateValues(text(candidate.deadline));
  const evidenceDates = new Set(deadline.dates);
  if (claimedDates.some((date) => !evidenceDates.has(date))) return exclude('deadline_not_in_source');
  if (deadline.amended && deadline.date && claimedDates.length && !claimedDates.includes(deadline.date)) return exclude('stale_deadline');
  if (/\b(?:rolling|ongoing|open\s+until\s+filled|no\s+deadline|continuous)\b/i.test(text(candidate.deadline)) && deadline.date && !['rolling', 'recurring'].includes(deadline.status)) return exclude('deadline_not_in_source');
  if (deadline.status === 'closed') return exclude(category === 'procurement' ? 'closed_solicitation' : 'closed');
  // An annual cycle can reopen a grant program, but never a solicitation whose response date has passed.
  if (category === 'procurement' && deadline.date && deadline.date < context.today.toISOString().slice(0, 10)) return exclude('closed_solicitation');

  if (eligibility.status === 'ineligible') return exclude('ineligible', eligibility.reasons.join(' '));
  explanation.push(...eligibility.reasons);
  explanation.push(match.required === true ? `Matching funds are required${match.ratio ? ` (${match.ratio})` : ''}.` : match.required === false ? 'No match is required.' : 'The source does not state a match requirement.');
  explanation.push({ open: deadline.date ? `Open; closes ${deadline.date}.` : 'Open; no application deadline stated.', rolling: 'Accepts applications on a rolling basis.', forecast: 'Forecast; not yet open.', recurring: 'The latest round has closed; the source says it repeats.', unverified: 'The deadline is not stated on the source page.', closed: '', cancelled: '' }[deadline.status]);
  if (deadline.amended) explanation.push('Deadline taken from the amendment.');

  // Free-text details are saved only when the page supports them.
  const unsupportedFields: NonNullable<Verification['unsupportedFields']> = [];
  const claimedTypes = applicantTypesIn(text(candidate.eligibility));
  if (claimedTypes.some((type) => eligibility.excludedTypes.includes(type))
    || (eligibility.applicantTypes.length && claimedTypes.some((type) => !satisfies(type, eligibility.applicantTypes)))) unsupportedFields.push('eligibility');
  const lowerEvidence = evidence.toLowerCase();
  const digits = (value: string) => value.replace(/\D/g, '');
  const evidenceDigits = digits(evidence);
  const reachable = (value: string) => {
    const addresses = value.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+|https?:\/\/[^\s<>"')]+/gi) ?? [];
    const phones = value.match(/\+?\(?\d[\d\s().-]{7,}\d/g) ?? [];
    return addresses.every((address) => lowerEvidence.includes(address.toLowerCase().replace(/[.,;]+$/, '')))
      && phones.every((phone) => evidenceDigits.includes(digits(phone)));
  };
  if (!reachable(text(candidate.contact))) unsupportedFields.push('contact');
  if (!reachable(text(candidate.howToApply))) unsupportedFields.push('howToApply');
  if (unsupportedFields.length) explanation.push(`Left out details the source does not state: ${unsupportedFields.join(', ')}.`);

  const duplicate = context.existing?.find((item) => sameOpportunity(item, { id: '', funder, program, website, sourceUrl, opportunityNumbers: ids }));
  return {
    ...base,
    decision: 'include',
    ...(unsupportedFields.length ? { unsupportedFields } : {}),
    message: duplicate ? 'Already in the list; the saved entry was updated.' : 'Verified on the official source.',
    checklist: preparationChecklist(evidence, category, match),
    ...(duplicate ? { duplicateOf: duplicate.id } : {}),
  };
}

// ---------------------------------------------------------------- ranking

export interface RankInput { id: string; program: string; funder: string; focusAreas?: string; eligibility?: string; sourceUrl: string; website: string; status: OpportunityStatus; eligibilityStatus: EligibilityResult['status']; deadline?: string; statedFields?: number }

/** Best first: eligible, open and relevant; ineligible or closed last. Ties keep their order. */
export function rankOpportunities<T extends RankInput>(items: readonly T[], query = ''): Array<T & { score: number }> {
  const terms = nameTokens(query).filter((term) => term.length > 2 && !['find', 'search', 'open', 'available', 'opportunities', 'nonprofit', 'nonprofits', 'business', 'businesses'].includes(term));
  const scored = items.map((item, index) => {
    let score = ({ open: 40, rolling: 36, forecast: 22, recurring: 16, unverified: 10, closed: -100, cancelled: -120 } as const)[item.status];
    score += ({ eligible: 30, unverified: 0, ineligible: -200 } as const)[item.eligibilityStatus];
    const haystack = nameTokens(`${item.program} ${item.funder} ${item.focusAreas ?? ''} ${item.eligibility ?? ''}`);
    if (terms.length) score += Math.round((terms.filter((term) => haystack.some((token) => token.startsWith(term.slice(0, Math.max(4, term.length - 2))))).length / terms.length) * 30);
    try {
      const host = new URL(item.sourceUrl).hostname;
      if (/\.(?:gov|mil)$|\.gov\.[a-z]{2}$|\.gc\.ca$|\.europa\.eu$|\.int$|\.govt\.nz$/.test(host) || host === new URL(item.website).hostname) score += 8;
    } catch { /* unscored */ }
    score += Math.min(4, item.statedFields ?? 0);
    return { item, index, score };
  });
  return scored.sort((a, b) => b.score - a.score || (a.item.deadline ?? '9999').localeCompare(b.item.deadline ?? '9999') || a.index - b.index)
    .map(({ item, score }) => ({ ...item, score }));
}

// ---------------------------------------------------------------- source ledger

/** Pages actually read in one task, for verification. Filled from read_page results only. */
export class SourceLedger {
  private readonly pages = new Map<string, SourcePage>();
  observe(step: { type: string; toolName?: string; data?: unknown }): void {
    if (step.type !== 'tool_result' || (step.toolName !== 'read_page' && step.toolName !== 'extract')) return;
    const page = step.data as { url?: unknown; title?: unknown; text?: unknown } | undefined;
    this.add({ url: text(page?.url), title: text(page?.title), text: text(page?.text) });
  }
  add(page: SourcePage): void {
    const key = canonicalSourceUrl(page.url);
    if (!key || !page.text.trim()) return;
    // The latest read wins: a page can change (a listing replaced by a cancellation notice).
    this.pages.set(key, page);
  }
  has(url: unknown): boolean { return this.pages.has(canonicalSourceUrl(url) ?? ''); }
  get sources(): ReadonlyMap<string, SourcePage> { return this.pages; }
}
