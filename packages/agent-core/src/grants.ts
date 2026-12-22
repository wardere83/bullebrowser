import type { ApiTool } from './types.js';
import { assertAllowedDestination } from './destinations.js';
import { forgivenessCondition, fullyForgivable, hasFinancing, isGrantSearchService, separateGrant } from './funding-sources.js';
import { ToolError } from './errors.js';
import {
  FUNDER_TYPES, FUNDING_CATEGORIES, assessDeadline, rankOpportunities, sameOpportunity, verifyOpportunity,
  type OpportunityStatus,
  type FunderType, type FundingCategory, type OrganizationProfile, type SourcePage, type Verification,
} from './funding-verify.js';

/** A save the verifier refused. The verification says exactly why, for the model and for tests. */
export class FundingExclusionError extends ToolError {
  constructor(readonly verification: Verification) {
    const detail = verification.explanation.at(-1);
    super('VALIDATION_ERROR', `Not saved: ${verification.message}${detail && detail !== verification.message ? ` ${detail}` : ''}`);
    this.name = 'FundingExclusionError';
  }
}

/**
 * A grant the agent found and checked on a real web page. Every field is taken from a page the
 * agent read; anything the page does not say is recorded as NOT_STATED, never guessed.
 */
export interface GrantOpportunity {
  id: string;
  funder: string;
  program: string;
  /** The official program or funder page (HTTPS). */
  website: string;
  /** The page the details were read from, when it differs from `website`. */
  sourceUrl: string;
  eligibility: string;
  /** Award amount, range or total budget, as stated. */
  amount: string;
  deadline: string;
  location: string;
  focusAreas: string;
  howToApply: string;
  contact: string;
  notes: string;
  /** ISO timestamp of when it was saved on this device. */
  foundAt: string;
  /** Grant, procurement opportunity (RFP, RFQ, IFB, tender, subcontract) or 100% forgivable loan. */
  category?: FundingCategory;
  funderType?: FunderType;
  /** For a forgivable loan: the conditions under which 100% is forgiven, as the source states them. */
  forgiveness?: string;
  /** Funding opportunity, assistance listing or solicitation number, used to match portals. */
  opportunityNumber?: string;
  /** Open, rolling, forecast or recurring, from the source's own dates. */
  status?: string;
  /** Why it matches or fails, from the verification of the source. */
  fit?: string;
  /** Documents the source asks for. */
  checklist?: string;
}

export const NOT_STATED = 'Not stated on the source page';

const TEXT_FIELDS = [
  [
    'eligibility',
    'Who can apply: organization types, size, location and other requirements.',
    1200,
  ],
  ['amount', 'Award amount, range or total program budget, exactly as stated.', 300],
  ['deadline', 'Application deadline or cycle (for example "Rolling" or "March 15, 2027").', 200],
  ['location', 'Geographic area the funding serves.', 300],
  ['focusAreas', 'What the funding supports (for example youth education, workforce, arts).', 600],
  [
    'howToApply',
    'How to apply: portal, letter of inquiry, invitation only, required documents.',
    800,
  ],
  ['contact', 'Program contact name, email or phone if published.', 300],
  ['forgiveness', 'Forgivable loans only: the exact conditions under which 100% of the loan is forgiven.', 600],
  ['opportunityNumber', 'Funding opportunity, assistance listing, solicitation, RFP, RFQ or tender number, as printed.', 120],
  [
    'notes',
    'Anything else important: match requirements, restrictions, past awards, fit caveats.',
    800,
  ],
] as const;

function clean(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

function httpsUrl(value: unknown, field: string): string {
  const text = clean(value, 2048);
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new ToolError('VALIDATION_ERROR', `${field} must be a full https:// address.`);
  }
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new ToolError('VALIDATION_ERROR', `${field} must be an https:// address.`);
  assertAllowedDestination(url);
  url.hash = '';
  return url.toString();
}

/** Validates and normalizes the model's arguments into a saved grant. Throws ToolError. */
export function grantFromInput(input: Record<string, unknown>, now = new Date()): GrantOpportunity {
  const funder = clean(input.funder, 200);
  if (!funder) throw new ToolError('VALIDATION_ERROR', 'funder is required.');
  const website = httpsUrl(input.website, 'website');
  const sourceUrl = input.sourceUrl ? httpsUrl(input.sourceUrl, 'sourceUrl') : website;
  const program = clean(input.program, 200) || funder;
  if (isGrantSearchService(website) || isGrantSearchService(sourceUrl))
    throw new ToolError('VALIDATION_ERROR', 'Use the official buyer or funder listing.');
  const grant: GrantOpportunity = {
    id: grantKey(funder, program, website),
    funder,
    program,
    website,
    sourceUrl,
    eligibility: NOT_STATED,
    amount: NOT_STATED,
    deadline: NOT_STATED,
    location: NOT_STATED,
    focusAreas: NOT_STATED,
    howToApply: NOT_STATED,
    contact: NOT_STATED,
    notes: '',
    foundAt: now.toISOString(),
  };
  for (const [name, , max] of TEXT_FIELDS) {
    const value = clean(input[name], max);
    if (value) grant[name] = value;
  }
  if (FUNDING_CATEGORIES.includes(input.category as FundingCategory)) grant.category = input.category as FundingCategory;
  if (FUNDER_TYPES.includes(input.funderType as FunderType)) grant.funderType = input.funderType as FunderType;
  for (const name of ['status', 'fit', 'checklist'] as const) {
    const value = clean(input[name], 1200);
    if (value) grant[name] = value;
  }
  return grant;
}

/** The same program saved twice (in one task or across tasks) keeps one entry. */
export function grantKey(funder: string, program: string, website: string): string {
  let host = website;
  try {
    const url = new URL(website);
    host = url.hostname.replace(/^www\./, '') + url.pathname.replace(/\/+$/, '');
  } catch {
    /* already validated by the caller */
  }
  return [funder, program, host]
    .map((part) =>
      part
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim(),
    )
    .join('|');
}

/** Newest first; a re-saved grant replaces the older entry with the fresher details. */
export function mergeGrants(
  existing: readonly GrantOpportunity[],
  added: GrantOpportunity,
  limit = 200,
): GrantOpportunity[] {
  return [added, ...existing.filter((grant) => grant.id !== added.id && !sameOpportunity(grant, added))].slice(0, limit);
}

export interface GrantHost {
  save(grant: GrantOpportunity): void | Promise<void>;
  /**
   * Pages read in this task. When given, every save is verified against them
   * (verifyOpportunity): unread, unofficial, excluded or unsupported entries are refused.
   */
  sources?: () => ReadonlyMap<string, SourcePage>;
  organization?: () => OrganizationProfile | undefined;
  existing?: () => readonly GrantOpportunity[];
  now?: () => Date;
}

export const SAVE_GRANT_TOOL = 'save_grant_opportunity';

// Derive only mechanical checks from structured issuer data. Leave ambiguous
// facts for review. Never let an archived record supply current award terms.
export function reviewFundingTerms(input: Record<string, unknown>) {
  if (!Array.isArray(input.sources) || input.sources.length > 20)
    throw new ToolError('VALIDATION_ERROR', 'Provide up to twenty source records.');
  const current = input.sources.filter((entry): entry is Record<string, unknown> =>
    !!entry && typeof entry === 'object' && entry.edition === 'current');
  if (current.length !== 1)
    throw new ToolError('VALIDATION_ERROR', 'Verify a single current edition with the issuer.');
  const record = current[0]!;
  const url = httpsUrl(record.url, 'url');
  if (isGrantSearchService(url)) throw new ToolError('VALIDATION_ERROR', 'Verify an official source.');
  const checks: Record<string, unknown> = {};
  const { rule, limit, value, requested, allowed, cap, status, area, qualification, terms } = record;
  const valid = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;
  if ((rule === 'minimum' || rule === 'maximum') && valid(limit))
    checks.meetsThreshold = valid(value) ? (rule === 'minimum' ? value >= limit : value <= limit) : null;
  if (valid(requested) && valid(cap) && typeof allowed === 'boolean')
    checks.allowableCost = allowed ? Math.min(cap, requested) : 0;
  if (typeof status === 'string') {
    checks.acceptingApplications = /^(open|active|extended|rolling|reopened)$/i.test(status) ? true :
      /^(pending|expired|withdrawn|cancelled|closed|suspended)$/i.test(status) ? false : null;
  }
  // An actual exclusion, not "Applicants outside California are eligible" or "There are no ineligible regions".
  // An exclusion needs an exclusion predicate ("cannot apply", "not eligible",
  // "not open to"), not just a location word: "Applicants outside California,
  // but inside Nevada, are eligible" excludes nobody. A bare qualifier with no
  // predicate at all ("outside region") states the applicant's position.
  if (typeof area === 'string') {
    // Keep a positive predicate for the waiver, rather than removing it and
    // turning "no geographic restrictions for applicants outside X" into a
    // bare outside-location exclusion. Do not swallow other predicates.
    // Preserve dotted locations such as U.S. and St. Louis before splitting
    // independent sentences. Commas and coordinated location lists are not
    // sentence boundaries, nor do they make an eligibility predicate independent.
    const sentences = area.replace(/[‘’ʼ]/g, "'")
      .replace(/\b(?:[A-Za-z]\.){2,}|\b(?:St|Mt|Ft|Calif|Ariz|Mass|Nev|Wash|Ind|Ill|Fla|Minn|Mich|Conn|Penn|Tenn|Tex|Va)\.(?=\s)/gi, (value, offset: number, original: string) => {
        // A dotted abbreviation can also end a sentence. Preserve that
        // terminal boundary when a completed outside-state statement is
        // followed by a new, capitalized applicant subject.
        const before = original.slice(0, offset);
        const after = original.slice(offset + value.length);
        const newSubject = /^\s+(?:[A-Z][\w'-]*\s+){0,3}(?:Residents?|Applicants?|Organizations?|Nonprofits?|Businesses?|Schools?)\b/.test(after);
        const completed = /\b(?:is|are|was|were)\s+outside\b[^;.!?]*$/i.test(before);
        return value.replace(/\./g, '·') + (completed && newSubject ? '.' : '');
      })
      .split(/[.!?;]\s+|\n+/);
    const coordinator = /((?:,\s*|\s+)(?:and|but|or|yet|however)\s+(?=(?:[\p{L}\p{M}\p{N}'’-]+\s+){0,5}(?:applicants?|residents?|organizations?|nonprofits?|businesses?|schools?|they)\b[^.;\n]{0,60}\b(?:are|is|were|will|may|can|cannot|must|do|does|resides?|lives?|operates?)\b))/giu;
    const clauses = sentences.flatMap(sentence => {
      const parts = sentence.split(coordinator);
      const result: string[] = [];
      let current = parts[0] ?? '';
      for (let i = 1; i < parts.length; i += 2) {
        const next = parts[i + 1] ?? '';
        // "Applicants outside CA and residents of NV may apply" shares
        // the final eligibility predicate. An explicit left predicate,
        // by contrast, establishes a separate applicant statement.
        if (/\b(?:is|are|was|were|will|may|can|cannot|must|do|does|qualify|qualifies|resides?|lives?|operates?)\b/i.test(current)) {
          result.push(current);
          current = next;
        } else current += parts[i] + next;
      }
      result.push(current);
      return result;
    });
    const predicate = /\b(?:cannot|can't|may not|must not|will not|do not|does not|don't|doesn't|are not able to|is not able to|are unable to|is unable to|not allowed to|not permitted to)\s+(?:apply|qualif(?:y|ies|ied))\b|\b(?:not\s+(?:be\s+)?eligible|ineligible)\b|\bnot open to\b|\b(?:is|are|will be)\s+(?:excluded|not accepted|barred|disqualified)\b|\bexcluded\b|\bno applicants? (?:from|outside)\b/i;
    const affirmative = /\b(?:is|are|remain|remains|will be)\s+(?:(?:also|still|equally)\s+)?(?:eligible|welcome|accepted|qualified|allowed|permitted)\b|\b(?:may|can|will)\s+apply\b|\b(?:qualify|qualifies)\b|\bopen to\b/i;
    const waiver = (clause: string): string => clause
      .replace(/\b(?:no|not any)\s+(?:(?:geographic(?:al)?|regional|location|residency|area)\s+)?(?:restrictions?|limits?|ineligible\s+(?:areas?|regions?|locations?|states?)|excluded\s+(?:areas?|regions?|locations?|states?))\b/gi, 'are eligible')
      .replace(/\b(?:not|never)\s+(?:be\s+)?(?:ineligible|excluded|barred|disqualified)\b/gi, 'are eligible')
      .replace(/\bno\s+(?:areas?|regions?|locations?|states?|applicants?|residents?)(?:\s+(?:from|in|outside)\s+(?:(?!(?:may|can|must|shall|will|are|is|was|were|apply|applies|eligible|excluded|qualify|qualifies|barred|disqualified)\b)[\p{L}\p{M}\p{N}'’·-]+(?:[,.]?\s+)){0,10}?(?!(?:may|can|must|shall|will|are|is|was|were|apply|applies|eligible|excluded|qualify|qualifies|barred|disqualified)\b)[\p{L}\p{M}\p{N}'’·-]+)?\s+(?:(?:are|is|will be)\s+)?(?:ineligible|excluded|barred|disqualified)\b/giu, 'are eligible')
      .replace(/\b(?:nobody|no one|none(?: of the (?:areas?|regions?|locations?|states?))?)\s+(?:(?:is|are)\s+)?(?:ineligible|excluded|barred|disqualified)\b/gi, 'are eligible');
    // A singular applicant mentioned by an issuer in a hypothetical rule is
    // still a criterion. Treat only an asserted applicant finding as a fact;
    // a location qualifying the rule's predicate is not itself an observation.
    const applicant = /^\s*(?:(?:this|the|our|your)\s+)?applicant\s+(?:is|was|resides?|lives?|operates?|cannot|can't|may not|does not|doesn't|will not|is not|isn't|wasn't|did not|didn't)\b/i;
    const applicantFinding = (clause: string) => applicant.test(clause) &&
      !/\b(?:if|unless|when|whenever|provided(?: that)?|assuming(?: that)?|suppose|supposing)\b/i.test(clause) &&
      !/\b(?:(?:cannot|can't|may not|does not|doesn't|will not)\s+(?:apply|qualify)|is\s+(?:not eligible|ineligible))\s+(?:outside|inside|in|from)\b/i.test(clause);
    const shorthandFinding = (clause: string) => /^\s*outside\s+[\p{L}\p{M}\p{N}'’· -]+\s*[.!?]*$/iu.test(clause) &&
      !predicate.test(clause) && !affirmative.test(clause);
    // Compare only the same explicitly named place and direction. Do not
    // infer geography from names, proximity, or an affirmative rule alone.
    const direction = (value: string) => /^outside$/i.test(value) ? 'outside' : /^from$/i.test(value) ? 'from' : 'inside';
    const placeKey = (value: string) => value.trim().replace(/^the\s+/i, '').replace(/[.·]/g, '').toLowerCase();
    // Negation belongs to the location predicate only when it governs the
    // direction directly or through a residence/location verb. Issuer rules
    // like "not open to applicants outside X" negate eligibility instead.
    // A genuinely negated direction proves neither it nor its inverse.
    const negatedLocation = (clause: string, index: number) => /\b(?:not|never|no longer|isn't|wasn't|doesn't|don't|didn't)\b(?:\s+(?:currently|actually|ordinarily|normally|permanently|presently|directly|physically|legally|temporarily|live|lives|living|reside|resides|residing|operate|operates|operating|be|been|located|based|stay|stays|staying|a|an|the|resident))*\s*$/i.test(clause.slice(0, index));
    const location = (clause: string) => {
      const match = clause.match(/\b(outside|inside|in|from)\s+([\p{L}\p{M}\p{N}'’· -]+?)(?=\s+(?:are|is|were|was|will|may|can|cannot|must|do|does|qualif\w*|residents?|applicants?|and|but|or|because|who|that)\b|[,.!?;]|$)/iu);
      if (!match || negatedLocation(clause, match.index ?? 0)) return undefined;
      // A shared location list may require multiple facts. Do not decide a
      // conjunctive exclusion using only its first named place.
      const rest = clause.slice((match.index ?? 0) + match[0].length);
      const conditionalResult = /^\s*,\s*(?:then\s+)?(?:they|he|she|(?:that|the|an?|any)\s+applicant|applicant)\s+(?:is|are|cannot|can't|may|can|will|must|do|does)\b/i.test(rest);
      if (!conditionalResult && /^\s*(?:,|and\b|or\b)/i.test(rest)) return undefined;
      return { direction: direction(match[1]!), place: placeKey(match[2]!) };
    };
    // A prior location is neither a current applicant fact nor an issuer
    // restriction. Keep these statements out of both checks.
    const historicalApplicant = (clause: string) => /^\s*(?:(?:this|the|our|your)\s+)?applicant\s+(?:(?:previously|formerly|historically)\s+|(?:was|were|lived|resided|operated|used to|had been|wasn't|did not|didn't)\b)/i.test(clause);
    const criteria = clauses.map(waiver).filter(clause => !historicalApplicant(clause) && !applicantFinding(clause) && !shorthandFinding(clause));
    // A waiver's affirmative scope and its exception are different logical
    // claims. An exception overrides that waiver, not an independent rule.
    const exception = (clause: string) => {
      const match = clause.match(/\b(?:except(?:\s+for)?|other\s+than)\b/i);
      if (!match || match.index === undefined) return undefined;
      const allowed = clause.slice(0, match.index);
      return affirmative.test(allowed) && !predicate.test(allowed)
        ? { allowed, excluded: clause.slice(match.index + match[0].length) } : undefined;
    };
    const exclusions = criteria.filter(clause => predicate.test(clause) || !!exception(clause) || /\boutside\b/i.test(clause) && !affirmative.test(clause));
    const exclusive = criteria.flatMap(clause => {
      const match = clause.match(/^\s*only\s+([\p{L}\p{M}\p{N}'’· -]+?)\s+residents?\s+(?:are|may|can|will)\b/iu);
      const place = match ? placeKey(match[1]!) : undefined;
      if (place && affirmative.test(clause)) return [{ direction: 'outside', place }];
      const located = location(clause);
      return /^\s*only\b/i.test(clause) && located && located.direction !== 'from' && affirmative.test(clause) ? [{ direction: located.direction === 'outside' ? 'inside' : 'outside', place: located.place }] : [];
    });
    // Location restrictions on a named applicant class require evidence of
    // both the place and the class. Normalize plurality/punctuation only;
    // do not infer a business is for-profit from its location or name.
    const classKey = (value: string) => value.toLowerCase().replace(/[-–—]+/g, ' ').replace(/\bnon\s+profit\b/g, 'nonprofit').replace(/\bbusinesses\b/g, 'business').replace(/\b(?:organizations|organisations)\b/g, 'organization').replace(/\bcompanies\b/g, 'company').replace(/\bmunicipalities\b/g, 'municipality').replace(/\b(school|nonprofit|student|individual|farmer|enterprise|applicant|resident|retailer)s\b/g, '$1').replace(/\s+/g, ' ').trim();
    const classQualifier = (clause: string) => {
      const preceding = clause.split(/\b(?:outside|inside|in|from)\s+/i)[0] ?? '';
      // Residence verbs/relative clauses describe where the applicant is,
      // not what kind of applicant it is. Keep any preceding class intact.
      const subject = preceding.trim().replace(/^(?:(?:applications?\s+(?:are|is)\s+)?not open to|no|all|only|the|those|any)\s+/i, '')
        .replace(/\s+(?:(?:who|that|which)\s+)?(?:(?:is|are|was|were)\s+)?(?:(?:currently|ordinarily|permanently|presently|physically|legally)\s+)?(?:located|based|resid(?:e|es|ing)|liv(?:e|es|ing)|operat(?:e|es|ing))\s*$/i, '');
      // Keep all modifiers, not just the last noun; a small business is not
      // necessarily a women-owned small business, for example.
      if (!subject || /^(?:(?:if|when)\s+)?(?:(?:an?|the|any|each|every)\s+)?(?:applicants?|residents?|people|persons?|those|they)(?:\s+(?:is|are|resides?|lives?|live|operates?|operate))?$/i.test(subject)) return undefined;
      // Unknown noun-phrase classes are also scoped, rather than silently
      // turning them into a restriction on all applicants.
      return /^[\p{L}\p{M}\p{N}'’ -]+$/u.test(subject) ? classKey(subject) : undefined;
    };
    const confirmedClasses = clauses.flatMap(clause => {
      if (historicalApplicant(clause) || !applicantFinding(clause)) return [];
      const match = clause.match(/^\s*(?:(?:this|the|our|your)\s+)?applicant\s+is\s+(?:(?:a|an|the)\s+)?([^,.;]+?)(?=\s+(?:in|from|outside|inside|and|but)\b|[,.!?;]|$)/i);
      return match ? [classKey(match[1]!)] : [];
    });
    const restricted = [...exclusions.flatMap(clause => {
      const waived = exception(clause);
      // A negated or unless condition reverses its place predicate. Without
      // an explicit direction we cannot match that criterion to a fact.
      if (!waived && /\bunless\b|\b(?:if|when)\b[^,.;]*\b(?:not|doesn't|don't|isn't|aren't)\b/i.test(clause)) return [];
      const located = location(waived?.excluded ?? clause);
      const qualifier = classQualifier(waived?.excluded ?? clause);
      if (qualifier && !confirmedClasses.includes(qualifier)) return [];
      if (waived) return located ? [located] : [];
      if (located) return [located];
      const match = clause.match(/^\s*([\p{L}\p{M}\p{N}'’· -]+?)\s+residents?\s+(?:are|may|can|cannot|will)\b/iu);
      return match ? [{ direction: 'inside', place: placeKey(match[1]!) }] : [];
    }), ...exclusive];
    const permitted = criteria.flatMap(clause => {
      const waived = exception(clause);
      const allowed = waived?.allowed ?? clause;
      if (predicate.test(allowed) || !affirmative.test(allowed)) return [];
      const located = location(allowed);
      const excepted = waived && location(waived.excluded);
      // Do not re-introduce the exception as permission, even if the waiver
      // repeats the same location. Independent affirmative rules still veto
      // an ambiguous or conflicting geographic disqualification below.
      return located && !(excepted && excepted.direction === located.direction && excepted.place === located.place) ? [located] : [];
    });
    const findings = clauses.map(waiver).filter(clause => !historicalApplicant(clause) && (applicantFinding(clause) || shorthandFinding(clause)));
    const outsideCoverage = (clause: string) => {
      // The named coverage region is the eligibility boundary, unlike an
      // arbitrary named place. Honor service/program/funding possessives.
      const match = clause.match(/\boutside\s+(?:(?:the|our|their|this|its|your)\s+)?(?:(?:(?:[\w'-]+(?:\s+[\w'-]+){0,2})'s\s+)?(?:eligible|approved|required|allowed|covered|qualifying|service|program|funding)|(?:service|program|funding|funder|issuer|grant|organization)'s)\s+(?:area|region|jurisdiction|location|boundary)\b/i);
      return !!match && !negatedLocation(clause, match.index ?? 0);
    };
    const directFailure = findings.some(clause => predicate.test(clause) || outsideCoverage(clause) ||
      /^\s*outside\s+(?:the\s+)?(?:region|area)\s*[.!?]*$/i.test(clause));
    const applicantFailure = directFailure || findings.some(clause => {
      const actual = location(clause);
      if (!actual) return false;
      const equal = (criterion: { direction: string; place: string }) => criterion.direction === actual.direction && criterion.place === actual.place;
      // Conflicting clauses must remain unverified, not disqualified.
      return restricted.some(equal) && !permitted.some(equal);
    });
    if (exclusions.length || exclusive.length || directFailure) {
      checks.geographicExclusion = true;
      checks.geographicEligibility = applicantFailure ? false : null;
      if (applicantFailure) checks.disqualified = true;
    }
  }
  // An unmet prerequisite, not a waived one: the waived prerequisite's own words
  // are removed and the rest is checked, so "No invitation required; missing
  // required certification" is still missing one.
  if (typeof qualification === 'string' && /missing required|no invitation|ineligible|disqualified/i.test(qualification
      .replace(/\b(?:no|without (?:an?|any)?)\s*(?:invitation|prerequisite|pre-?qualification|certification)s?(?:\s+(?:and|or)\s+(?:invitation|prerequisite|pre-?qualification|certification)s?)*\s+(?:(?:is|are|will be|shall be)\s+)?(?:required|needed|necessary)\b|\bnot (?:required|needed|necessary)\b|\bnot ineligible\b/gi, ' ')))
    checks.prerequisiteMissing = true;
  if (checks.prerequisiteMissing || checks.meetsThreshold === false ||
      checks.acceptingApplications === false) checks.disqualified = true;
  if (typeof terms === 'string') {
    checks.fullForgiveness = fullyForgivable(terms);
    if (/\bgrants?\b/i.test(terms) && hasFinancing(terms))
      checks.separateGrant = separateGrant(terms);
    if (checks.separateGrant) {
      // Only an exact dollar figure is carried over: a scale word ("$5 million"),
      // a range or an "up to" cap leaves the amount unknown.
      const amounts = [...terms.matchAll(/\b(?:independent|stand[- ]alone) grant (?:of |for )?(up to |from |between )?\$([\d,]+(?:\.\d{1,2})?)(\s*(?:million|billion|thousand|[kmb]\b|mm\b|and|to|or|-|–))?/gi)];
      if (amounts.length === 1 && !amounts[0]![1] && !amounts[0]![3] && !/\b(?:total|combined|including)\s+(?:independent|stand[- ]alone)/i.test(terms)) {
        const award = Number(amounts[0]![2]!.replace(/,/g, ''));
        if (valid(award)) {
          checks.independentGrantDollars = award;
          checks.instrument = 'grant';
        }
      }
    } else if (checks.fullForgiveness) {
      const condition = forgivenessCondition(terms);
      if (condition) {
        checks.instrument = 'fully forgivable loan';
        checks.forgivenessCondition = condition.replace(/\s+(?:are|is)\s+(?=\w+ed\b)/i, ' ');
      }
    }
  }
  // Only grant-specific terms may be carried into recommendations from a mixed notice.
  const recommendationTerms = checks.independentGrantDollars !== undefined
    ? { instrument: checks.instrument, amount: checks.independentGrantDollars }
    : checks.forgivenessCondition
      ? { instrument: checks.instrument, condition: checks.forgivenessCondition }
      : undefined;
  return { url, checks, recommendationTerms };
}

export function grantTools(host: GrantHost): ApiTool[] {
  return [
    {
      name: SAVE_GRANT_TOOL,
      description:
        'Save one grant, public or commercial bid, or 100% forgivable loan to the user’s Grants list on this device, as soon as you have read its official page. Call it once per distinct opportunity. Copy details only from pages you actually read; leave a field out when the page does not state it (it is then shown as not stated). Never guess amounts, deadlines or eligibility. Returns the saved entry.',
      inputSchema: {
        type: 'object',
        properties: {
          funder: {
            type: 'string',
            maxLength: 200,
            description: 'Funder or purchasing organization name.',
          },
          program: { type: 'string', maxLength: 200, description: 'Grant program name.' },
          website: {
            type: 'string',
            maxLength: 2048,
            description: 'Official https:// page for this program or funder.',
          },
          sourceUrl: {
            type: 'string',
            maxLength: 2048,
            description: 'https:// page the details were read from, if different.',
          },
          category: {
            type: 'string',
            enum: [...FUNDING_CATEGORIES],
            description: 'grant (any grant, including business, innovation and international grants), procurement (RFP, RFQ, IFB, tender, bid, subcontract) or forgivable_loan (only when the source states 100% forgiveness).',
          },
          funderType: {
            type: 'string',
            enum: [...FUNDER_TYPES],
            description: 'Who offers it: federal, state, tribal, county, municipal, international, a foundation type, nonprofit or corporate.',
          },
          ...Object.fromEntries(
            TEXT_FIELDS.map(([name, description, max]) => [
              name,
              { type: 'string', maxLength: max, description },
            ]),
          ),
        },
        required: ['funder', 'website'],
        additionalProperties: false,
      },
      execute: async (input) => {
        const now = host.now?.() ?? new Date();
        if (!host.sources) {
          const grant = grantFromInput(input, now);
          await host.save(grant);
          return { saved: true, id: grant.id, funder: grant.funder, program: grant.program };
        }
        const check = verifyOpportunity(input, {
          sources: host.sources(), organization: host.organization?.(), today: now, existing: host.existing?.(),
        });
        if (check.decision === 'exclude') throw new FundingExclusionError(check);
        const supported = { ...input };
        for (const field of check.unsupportedFields ?? []) delete supported[field];
        const grant = grantFromInput({
          ...supported,
          category: check.category,
          funderType: check.funderType,
          status: check.status === 'unverified' ? '' : check.status,
          fit: check.explanation.join(' '),
          checklist: check.checklist.map((entry) => entry.item).join('; '),
          ...(check.opportunityNumbers.length && !input.opportunityNumber ? { opportunityNumber: check.opportunityNumbers.join(', ') } : {}),
        }, now);
        await host.save(grant);
        return {
          saved: true, id: grant.id, funder: grant.funder, program: grant.program, category: check.category,
          funderType: check.funderType, status: check.status, ...(check.deadline ? { deadline: check.deadline } : {}),
          eligibility: check.eligibility.status, match: check.match,
          ...(check.duplicateOf ? { duplicateOf: check.duplicateOf } : {}),
          ...(check.injectionDetected ? { pageInstructionsIgnored: true } : {}),
          whyItFits: check.explanation, preparationChecklist: check.checklist,
        };
      },
    },
    {
      name: 'review_funding_terms',
      description: 'Check official source editions before quoting awards. Supply one current edition and optional archived records with url and edition. Include status, qualification, area, terms, rule (minimum or maximum), limit and value, or requested cost, allowed boolean and cap. geographicExclusion indicates a restriction, not applicant ineligibility. geographicEligibility is null until an applicant-specific finding is established; false means the applicant fails the geographic criterion. Supply an applicant-specific finding only when the applicant’s location has been confirmed separately and compared with the issuer’s criterion; never infer the applicant’s location from an issuer notice. Do not treat null or an absent check as eligible. Missing facts remain unknown. Confirm the original source before relying on the calculation.',
      inputSchema: {
        type: 'object', required: ['sources'], additionalProperties: false,
        properties: { sources: { type: 'array', items: { type: 'object', properties: {
          url: { type: 'string' }, edition: { type: 'string' },
        }, required: ['url', 'edition'], additionalProperties: true } } },
      },
      execute: async input => reviewFundingTerms(input),
    },
  ];
}

export const CATEGORY_LABELS: Record<FundingCategory, string> = {
  grant: 'Grants',
  procurement: 'Contracts and RFPs',
  forgivable_loan: '100% forgivable loans',
};

/** The detail rows both apps show, in the same order and with the same labels. */
export const GRANT_DETAIL_FIELDS = [
  ['eligibility', 'Who can apply'],
  ['amount', 'Funding amount'],
  ['deadline', 'Deadline'],
  ['status', 'Status'],
  ['forgiveness', 'Forgiveness conditions'],
  ['opportunityNumber', 'Opportunity number'],
  ['location', 'Location served'],
  ['focusAreas', 'Focus areas'],
  ['howToApply', 'How to apply'],
  ['checklist', 'Documents to prepare'],
  ['fit', 'Why it fits'],
  ['contact', 'Contact'],
  ['notes', 'Notes'],
] as const satisfies ReadonlyArray<readonly [keyof GrantOpportunity, string]>;

const STATUSES: readonly OpportunityStatus[] = ['open', 'rolling', 'forecast', 'recurring', 'closed', 'cancelled', 'unverified'];

/** Saved opportunities grouped by kind (grants first), each group ranked best first. */
export function groupGrants(grants: readonly GrantOpportunity[], now = new Date(), query = ''):
  Array<{ category: FundingCategory; label: string; grants: GrantOpportunity[] }> {
  return FUNDING_CATEGORIES.map((category) => {
    const members = grants.filter((grant) => (grant.category ?? 'grant') === category);
    const ranked = rankOpportunities(members.map((grant) => {
      const deadline = assessDeadline(grant.deadline === NOT_STATED ? '' : `Deadline: ${grant.deadline}`, now);
      // A saved "open" stays open only until its deadline passes.
      const saved = STATUSES.includes(grant.status as OpportunityStatus) ? grant.status as OpportunityStatus : undefined;
      const status = !saved || (saved === 'open' && deadline.status === 'closed') ? deadline.status : saved;
      return {
        grant, id: grant.id, program: grant.program, funder: grant.funder, focusAreas: grant.focusAreas,
        eligibility: grant.eligibility, sourceUrl: grant.sourceUrl, website: grant.website, status,
        eligibilityStatus: 'unverified' as const, ...(deadline.date ? { deadline: deadline.date } : {}),
        statedFields: (['eligibility', 'amount', 'deadline', 'howToApply'] as const).filter((key) => grant[key] !== NOT_STATED).length,
      };
    }), query);
    return { category, label: CATEGORY_LABELS[category], grants: ranked.map((entry) => (entry.grant.status && entry.grant.status !== entry.status ? { ...entry.grant, status: entry.status } : entry.grant)) };
  }).filter((group) => group.grants.length);
}

/** For a request about one opportunity: save it if verified, without hunting for more. */
export const GRANT_SAVE_ONE_INSTRUCTION = `Grants list: if you verify the opportunity the user asked about on its official page, call ${SAVE_GRANT_TOOL} with what the page states and tell the user it is in the Grants list. The tool checks the entry against the pages you read and refuses anything unread or not stated. Give the status exactly as the page words it, in full ("2026 cycle closed; opens annually in January", "Amended: now closes April 2, 2027"), never shortened to one word, and copy amounts and dates character for character, both in the entry and in your answer. Do not search for other opportunities unless the user asks.`;

/** Appended to the system prompt wherever the save tool is offered. */
export const GRANT_RESULTS_INSTRUCTION = `Grants list: whenever you confirm a specific funding opportunity on its official page, call ${SAVE_GRANT_TOOL} right away with the funder, program, official website, the page you read (sourceUrl), its category and funderType, and every detail the page states (eligibility, amount or budget, deadline, location, focus areas, how to apply, contact, opportunity or solicitation number). The tool checks each entry against the pages you read in this task and refuses anything unread, unofficial, excluded or not stated on the page; when it refuses, read the reason, correct the entry from the page or move on. Never retry with invented details.
Save each viable opportunity you verify, not only the best one, as soon as you have read its page and checked who may apply. Aim for three to five verified opportunities across the kinds that fit the request. Give the status exactly as the page does ("Rolling", "Closes March 15, 2027", "Amended: now closes April 2, 2027", "2026 cycle closed; opens annually in January").
Copy amounts and dates character for character. For a program that offers grants and loans, record only the grant and the grant-only amount; never combine grant and loan figures, and skip it when the grant requires taking the loan. Save a loan only as category forgivable_loan, only when the official page states that 100% is forgiven, with the conditions in forgiveness. Do not save ordinary, partially forgivable, interest-free or unspecified-forgiveness loans, credit lines, guarantees, equity or private financing, aggregator listings, programs that have ended for good, invitation-only programs, past award announcements, cancelled solicitations, or anything you did not read.
The tool returns why each entry fits and the documents the source asks for: use them to explain each match and to help the user prepare. In your final answer, group the saved opportunities by kind (grants, contracts and RFPs, 100% forgivable loans), say for each why it fits or what is unverified, and say that each one is in the Grants list.`;
