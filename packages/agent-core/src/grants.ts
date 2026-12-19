import type { ApiTool } from './types.js';
import { assertAllowedDestination } from './destinations.js';
import { ToolError } from './errors.js';
import { isGrantSearchService } from './funding-sources.js';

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
}

export const NOT_STATED = 'Not stated on the source page';

const FINANCING_TERMS = /\b(?:loans?|lending|lenders?|borrow(?:ing)?|credits?|debt|venture capital|private financing|repay(?:able|ment)?|forgivable|zero[-\s]?interest|interest[-\s]?free)\b|\b(?:equity\s+(?:financing|funding|investment|stake|capital|shares?)|(?:financing|funding|investment|stake|capital|shares?)\s+equity)\b|\btype of funding:\s*equity\b/i;
const INDEPENDENT_GRANT = /\b(?:independent(?:ly)?|separate(?:ly)?)\s+(?:available\s+)?grant(?:\s+(?:funding|award|program|application|component))?\b|\bgrant(?:\s+(?:funding|award|program|application|component))?\s+(?:(?:is\s+)?(?:available|offered|applied for|awarded)\s+)?(?:independently|separately)\b/i;
const NO_INDEPENDENT_GRANT = /\bno\s+(?:independent(?:ly)?|separate(?:ly)?)\s+(?:available\s+)?grant\b|\bgrant\b.{0,30}\b(?:not|never)\b.{0,30}\b(?:independent|separate)\b/i;
const MANDATORY_FINANCING = /\b(?:must|required|mandatory|condition(?:al)? on)\b.{0,80}\b(?:borrow|loan|credit|debt|equity|financing)\b|\b(?:borrow|loan|credit|debt|equity|financing)\b.{0,80}\b(?:must|required|mandatory)\b/i;
const DENIED_FINANCING = /\b(?:no|not|without|never|does not|doesn't|will not|won't)\s+(?:require(?:s|d)?\s+)?(?:a\s+|any\s+)?(?:loans?|lending|borrow(?:ing)?|credits?|equity|debt|venture capital|private financing|repay(?:able|ment)?|financing)\b|\bnot\s+(?:a\s+)?(?:loan|credit|equity|debt|financing)\b/gi;

function normalizedText(value: string): string {
  return value.normalize('NFKC').replace(/[\p{Cf}\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Whether official evidence establishes a grant, and separates it from any financing. */
export function qualifiesAsGrant(program: string, evidence: string): boolean {
  const text = normalizedText(evidence);
  const name = normalizedText(program);
  const financingText = text.replace(DENIED_FINANCING, ' ');
  if (!name || !text.includes(name) || !/\bgrants?\b/i.test(text) || MANDATORY_FINANCING.test(financingText)) return false;
  FINANCING_TERMS.lastIndex = 0;
  if (!FINANCING_TERMS.test(financingText)) return true;
  if (NO_INDEPENDENT_GRANT.test(text)) return false;
  INDEPENDENT_GRANT.lastIndex = 0;
  return INDEPENDENT_GRANT.test(text);
}

/** Exact excerpt check used to ensure a tool's evidence came from a page read this task. */
export function sourceEvidenceMatches(pageText: string, evidence: string): boolean {
  const excerpt = normalizedText(evidence);
  return excerpt.length >= 20 && normalizedText(pageText).includes(excerpt);
}

export function hasFinancingTerms(evidence: string): boolean {
  const financingText = normalizedText(evidence).replace(DENIED_FINANCING, ' ');
  FINANCING_TERMS.lastIndex = 0;
  return FINANCING_TERMS.test(financingText);
}

/** A grant listing mentioning financing is safe only when its evidence separates an independent grant. */
export function grantListingAllowed(program: string, evidence: string): boolean {
  return !hasFinancingTerms(evidence) || qualifiesAsGrant(program, evidence);
}

const TEXT_FIELDS = [
  [
    'eligibility',
    'Who can apply: organization types, size, location and other requirements.',
    1200,
  ],
  ['amount', 'Grant-specific award amount or range, exactly as stated; never a combined or total program budget.', 300],
  ['deadline', 'Application deadline or cycle (for example "Rolling" or "March 15, 2027").', 200],
  ['location', 'Geographic area the funding serves.', 300],
  ['focusAreas', 'What the funding supports (for example youth education, workforce, arts).', 600],
  [
    'howToApply',
    'How to apply: portal, letter of inquiry, invitation only, required documents.',
    800,
  ],
  ['contact', 'Program contact name, email or phone if published.', 300],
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
  if (isGrantSearchService(url))
    throw new ToolError('VALIDATION_ERROR', `${field} must link to the official funder, not a grant-search service.`);
  assertAllowedDestination(url);
  url.hash = '';
  return url.toString();
}

export function normalizeGrantSourceUrl(value: unknown): string {
  return httpsUrl(value, 'sourceUrl');
}

/** Validates and normalizes the model's arguments into a saved grant. Throws ToolError. */
export function grantFromInput(input: Record<string, unknown>, now = new Date()): GrantOpportunity {
  const funder = clean(input.funder, 200);
  if (!funder) throw new ToolError('VALIDATION_ERROR', 'funder is required.');
  const website = httpsUrl(input.website, 'website');
  const sourceUrl = input.sourceUrl ? httpsUrl(input.sourceUrl, 'sourceUrl') : website;
  const program = clean(input.program, 200) || funder;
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
  const evidence = typeof input.sourceEvidence === 'string' ? clean(input.sourceEvidence, 400) : '';
  if (evidence && !qualifiesAsGrant(program, evidence)) {
    throw new ToolError('VALIDATION_ERROR', 'The official page does not establish a grant independently available without mandatory borrowing.');
  }
  if (!evidence && hasFinancingTerms(`${program}\n${TEXT_FIELDS.map(([name]) => input[name] ?? '').join('\n')}`)) {
    throw new ToolError('VALIDATION_ERROR', 'Financing cannot be saved as a grant without verified independent grant evidence.');
  }
  for (const [name, , max] of TEXT_FIELDS) {
    const value = clean(input[name], max);
    if (value && (!evidence || sourceEvidenceSupportsField(evidence, name, value))) grant[name] = value;
  }
  return grant;
}

function sourceEvidenceSupportsField(evidence: string, field: string, value: string): boolean {
  const text = normalizedText(evidence);
  const stated = normalizedText(value);
  if (!stated || !text.includes(stated)) return false;
  if (field !== 'amount') return true;
  const at = text.indexOf(stated);
  const context = text.slice(Math.max(0, at - 100), at);
  return /\b(?:grant|award)\b/.test(context) &&
    !/\b(?:total|combined|overall|program)\b.{0,40}\b(?:funding|budget|amount)\b/.test(context);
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
  return [added, ...existing.filter((grant) => grant.id !== added.id)].slice(0, limit);
}

export interface GrantHost {
  save(grant: GrantOpportunity): void | Promise<void>;
  verifyEvidence(sourceUrl: string, evidence: string): boolean | Promise<boolean>;
}

export const SAVE_GRANT_TOOL = 'save_grant_opportunity';

export function grantTools(host: GrantHost): ApiTool[] {
  return [
    {
      name: SAVE_GRANT_TOOL,
      description:
        'Save one grant or funding opportunity to the user’s Grants list on this device, as soon as you have read its official page. Call it once per distinct opportunity. Copy details only from pages you actually read; leave a field out when the page does not state it (it is then shown as not stated). Never guess amounts, deadlines or eligibility. Returns the saved entry.',
      inputSchema: {
        type: 'object',
        properties: {
          funder: {
            type: 'string',
            maxLength: 200,
            description: 'Funder or grant-making organization name.',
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
            description: 'Official https:// page read during this task that contains the evidence excerpt.',
          },
          sourceEvidence: {
            type: 'string',
            maxLength: 400,
            description: 'An exact excerpt from the official page, including the program name, grant terms, and each detail supplied.',
          },
          ...Object.fromEntries(
            TEXT_FIELDS.map(([name, description, max]) => [
              name,
              { type: 'string', maxLength: max, description },
            ]),
          ),
        },
        required: ['funder', 'website', 'sourceUrl', 'sourceEvidence'],
        additionalProperties: false,
      },
      execute: async (input) => {
        const sourceUrl = httpsUrl(input.sourceUrl, 'sourceUrl');
        const sourceEvidence = clean(input.sourceEvidence, 400);
        const program = clean(input.program, 200) || clean(input.funder, 200);
        if (!qualifiesAsGrant(program, sourceEvidence) || !(await host.verifyEvidence(sourceUrl, sourceEvidence))) {
          throw new ToolError('VALIDATION_ERROR', 'Read official evidence that independently identifies this grant before saving it.');
        }
        const grant = grantFromInput({ ...input, sourceUrl, sourceEvidence });
        await host.save(grant);
        return { saved: true, id: grant.id, funder: grant.funder, program: grant.program };
      },
    },
  ];
}

/** Appended to the system prompt wherever the save tool is offered. */
export const GRANT_RESULTS_INSTRUCTION = `Research official government grants and philanthropic grants from family, community and corporate foundations for eligible nonprofits, community organizations and businesses. Also discover public B2G contracts and commercial B2B bids, RFPs and RFQs when requested; report procurement separately and never save a contract or bid as a grant. Save only an independently available grant, using ${SAVE_GRANT_TOOL} after reading its official page. Provide sourceUrl and an exact sourceEvidence excerpt (up to 400 characters) from that page containing the program name, grant terms and every detail supplied. If a program also mentions borrowing or financing, save it only when that official excerpt explicitly shows the grant is independently available; reject mandatory borrowing or unclear separation. Exclude all loans, including forgivable or zero-interest loans, credit, equity and private financing. Include only grant-specific award amounts, eligibility, deadlines, application steps and other details literally supported by the excerpt. Omit combined totals and any unverified field. Never guess or treat search results as verified evidence. Do not save aggregator listings you could not trace to the funder, programs that have ended for good, invitation-only programs, awards reserved for a named recipient, or anything you did not read.`;
