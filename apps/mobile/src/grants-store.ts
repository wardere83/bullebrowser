import { mergeGrants, type GrantOpportunity } from '@bullebrowser/agent-core';

const KEY = 'bullebrowser.mobile.grants.v1';
const FIELDS = [
  'id',
  'funder',
  'program',
  'website',
  'sourceUrl',
  'eligibility',
  'amount',
  'deadline',
  'location',
  'focusAreas',
  'howToApply',
  'contact',
  'notes',
  'foundAt',
] as const;

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

function valid(entry: unknown): entry is GrantOpportunity {
  if (!entry || typeof entry !== 'object') return false;
  const record = entry as Record<string, unknown>;
  return (
    FIELDS.every((field) => typeof record[field] === 'string') &&
    /^https:\/\//.test(record.website as string) &&
    /^https:\/\//.test(record.sourceUrl as string)
  );
}

/** Saved grants stay on this device only. Damaged entries are dropped, never shown. */
export function loadGrants(
  storage: Storage | undefined = globalThis.localStorage,
): GrantOpportunity[] {
  try {
    const saved: unknown = JSON.parse(storage?.getItem(KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter(valid) : [];
  } catch {
    return [];
  }
}

export function storeGrants(
  grants: readonly GrantOpportunity[],
  storage: Storage | undefined = globalThis.localStorage,
): void {
  try {
    if (grants.length) storage?.setItem(KEY, JSON.stringify(grants));
    else storage?.removeItem(KEY);
  } catch {
    /* Storage full or unavailable: the list still works for this session. */
  }
}

export function addGrant(
  grant: GrantOpportunity,
  storage: Storage | undefined = globalThis.localStorage,
): GrantOpportunity[] {
  const next = mergeGrants(loadGrants(storage), grant);
  storeGrants(next, storage);
  return next;
}

/** Plain-text summary for Share / Copy. */
export function grantText(grant: GrantOpportunity): string {
  return [
    `${grant.funder}${grant.program !== grant.funder ? ` — ${grant.program}` : ''}`,
    `Website: ${grant.website}`,
    `Eligibility: ${grant.eligibility}`,
    `Funding amount / budget: ${grant.amount}`,
    `Deadline: ${grant.deadline}`,
    `Location: ${grant.location}`,
    `Focus areas: ${grant.focusAreas}`,
    grant.category && grant.category !== 'grant' ? `Kind: ${grant.category === 'procurement' ? 'Contract or RFP' : '100% forgivable loan'}` : '',
    grant.forgiveness ? `Forgiveness conditions: ${grant.forgiveness}` : '',
    grant.opportunityNumber ? `Opportunity number: ${grant.opportunityNumber}` : '',
    grant.status ? `Status: ${grant.status}` : '',
    grant.checklist ? `Documents to prepare: ${grant.checklist}` : '',
    grant.fit ? `Why it fits: ${grant.fit}` : '',
    `How to apply: ${grant.howToApply}`,
    `Contact: ${grant.contact}`,
    grant.notes ? `Notes: ${grant.notes}` : '',
    grant.sourceUrl !== grant.website ? `Source: ${grant.sourceUrl}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
