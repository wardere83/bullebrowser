import type { ApiTool } from './types.js';
import { assertAllowedDestination } from './destinations.js';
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
  ];
}

/** Appended to the system prompt wherever the save tool is offered. */
export const GRANT_RESULTS_INSTRUCTION = `Grants list: whenever you confirm a specific grant or funding opportunity on its official page, call ${SAVE_GRANT_TOOL} right away with the funder, program, official website and every detail the page states (eligibility, amount or budget, deadline, location, focus areas, how to apply, contact). The user opens these saved entries after the task, so save each viable opportunity you verify, not only the best one, and save it as soon as you have read its page and checked who may apply, rather than at the end. Save open, rolling and recurring programs, and say the status in deadline exactly as the page gives it (for example "Rolling", "Closes March 15, 2027" or "2026 cycle closed; opens annually in January"). Aim for three to five verified opportunities. Do not save aggregator listings you could not trace to the funder, programs that have ended for good, invitation-only programs, awards reserved for a named recipient, or anything you did not read. In your final answer, summarize the saved opportunities and say that each one is in the Grants list.`;
