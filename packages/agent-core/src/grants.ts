import type { ApiTool } from './types.js';
import { assertAllowedDestination } from './destinations.js';
import { fullyForgivable, hasFinancing, isGrantSearchService, separateGrant } from './funding-sources.js';
import { ToolError } from './errors.js';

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
  const kind = input.opportunityType;
  const allowed = new Map([
    ['government_grant', 'Government grant'], ['philanthropic_grant', 'Philanthropic grant'],
    ['fully_forgivable_loan', '100% forgivable loan'], ['public_bid', 'Public procurement'], ['commercial_bid', 'Commercial procurement'],
  ]);
  if (kind !== undefined && (typeof kind !== 'string' || !allowed.has(kind)))
    throw new ToolError('VALIDATION_ERROR', 'Unsupported opportunity type.');
  const mixed = input.mixedSource === true;
  if (mixed && (kind === 'public_bid' || kind === 'commercial_bid' ||
      !separateGrant(clean(input.grantEvidence, 800))))
    throw new ToolError('VALIDATION_ERROR', 'Verify a separately available grant on the source page.');
  const terms = [program, ...TEXT_FIELDS.map(([name]) => input[name])].join(' ');
  const loan = kind === 'fully_forgivable_loan';
  const restored = kind === undefined && typeof input.id === 'string' &&
    clean(input.notes, 800).startsWith('100% forgivable loan · ');
  if (loan || restored) {
    const evidence = clean(input.notes, 800).replace(/^100% forgivable loan · /, '');
    if (mixed || !fullyForgivable(evidence) || !fullyForgivable(terms.split(NOT_STATED).join(' ')) ||
        !/\b(?:if|after|upon|provided|unconditional|without conditions)\b/i.test(evidence))
      throw new ToolError('VALIDATION_ERROR', 'Quote full loan forgiveness and its conditions in notes.');
  } else if (hasFinancing(terms))
    throw new ToolError('VALIDATION_ERROR', 'Exclude financing. Save only separately verified grant or bid terms.');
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
    if (mixed && name === 'amount' && value) {
      const evidence = clean(input.grantEvidence, 800);
      const verified = evidence.split(/[.!?]\s+/).some(sentence =>
        sentence.includes(value) && /\bgrants?\b/i.test(sentence) &&
        !hasFinancing(sentence) && !/\b(?:combined|blended|package)\b/i.test(sentence));
      if (!verified) continue;
    }
    if (value) grant[name] = value;
  }
  if (typeof kind === 'string') grant.notes = [allowed.get(kind), grant.notes].filter(Boolean).join(' · ').slice(0, 800);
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
  return [added, ...existing.filter((grant) => grant.id !== added.id)].slice(0, limit);
}

export interface GrantHost {
  save(grant: GrantOpportunity): void | Promise<void>;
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
  if (typeof area === 'string' && /outside|ineligible/i.test(area)) checks.geographicExclusion = true;
  if (typeof qualification === 'string' && /missing required|no invitation|ineligible|disqualified/i.test(qualification))
    checks.prerequisiteMissing = true;
  if (checks.geographicExclusion || checks.prerequisiteMissing || checks.meetsThreshold === false ||
      checks.acceptingApplications === false) checks.disqualified = true;
  if (typeof terms === 'string') {
    checks.fullForgiveness = fullyForgivable(terms);
    if (/\bgrants?\b/i.test(terms) && hasFinancing(terms))
      checks.separateGrant = separateGrant(terms);
    if (checks.separateGrant) {
      const amounts = [...terms.matchAll(/\b(?:independent|stand[- ]alone) grant (?:of |for )?\$([\d,]+(?:\.\d{1,2})?)\b/gi)];
      if (amounts.length === 1 && !/\b(?:total|combined|including)\s+(?:independent|stand[- ]alone)/i.test(terms)) {
        const award = Number(amounts[0]![1]!.replace(/,/g, ''));
        if (valid(award)) {
          checks.independentGrantDollars = award;
          checks.instrument = 'grant';
        }
      }
    } else if (checks.fullForgiveness) {
      const condition = terms.match(/\b(?:after|upon|if|provided that)\s+([^.;]+)/i)?.[1];
      if (condition) {
        checks.instrument = 'fully forgivable loan';
        checks.forgivenessCondition = condition.trim().replace(/\s+(?:are|is)\s+(?=\w+ed\b)/i, ' ');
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
        'Save one standalone 100% forgivable loan, government or philanthropic grant or public or commercial bid to the user’s Grants list on this device, as soon as you have read its official page. Call it once per distinct opportunity. Copy details only from pages you actually read; leave a field out when the page does not state it (it is then shown as not stated). Never guess amounts, deadlines or eligibility. Returns the saved entry.',
      inputSchema: {
        type: 'object',
        properties: {
          opportunityType: { type: 'string', enum: ['government_grant', 'philanthropic_grant', 'public_bid', 'commercial_bid', 'fully_forgivable_loan'] },
          mixedSource: { type: 'boolean', description: 'True if the source combines grant and loan programs.' },
          grantEvidence: { type: 'string', maxLength: 800, description: 'Exact official statement that the grant is available independently. Include the exact grant-specific award sentence for any amount.' },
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
        const grant = grantFromInput(input);
        await host.save(grant);
        return { saved: true, id: grant.id, funder: grant.funder, program: grant.program };
      },
    },
    {
      name: 'review_funding_terms',
      description: 'Check official source editions before quoting awards. Supply one current edition and optional archived records with url and edition. Include status, qualification, area, terms, rule (minimum or maximum), limit and value, or requested cost, allowed boolean and cap. Missing facts remain unknown. Confirm the original source before relying on the calculation.',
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

/** Appended to the system prompt wherever the save tool is offered. */
export const GRANT_RESULTS_INSTRUCTION = `Grants list: whenever you confirm a specific grant or public or commercial procurement bid on its official page, call ${SAVE_GRANT_TOOL} with opportunityType, the funder or buyer, program, official website and every detail the page states (eligibility, amount or budget, deadline, location, focus areas, how to apply, contact). For mixed sources set mixedSource and supply grantEvidence. Save only separately available grants and only their verified terms. Never include loan terms or combined amounts in a grant. For a standalone fully_forgivable_loan quote official full forgiveness and conditions in notes. Never call it a grant. The user opens these saved entries after the task, so save each viable opportunity you verify, not only the best one, and save it as soon as you have read its page and checked who may apply, rather than at the end. Save open, rolling and recurring programs, and say the status in deadline exactly as the page gives it (for example "Rolling", "Closes March 15, 2027" or "2026 cycle closed; opens annually in January"). Aim for three to five verified opportunities. Do not save aggregator listings you could not trace to the funder, programs that have ended for good, invitation-only programs, awards reserved for a named recipient, or anything you did not read. In your final answer, summarize the saved opportunities and say that each one is in the Grants list.`;
