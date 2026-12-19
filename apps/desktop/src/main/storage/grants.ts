import { grantFromInput, mergeGrants, qualifiesAsGrant, type GrantOpportunity } from '@bullebrowser/agent-core';
import { grantSourceUrl, SAVED_SOURCE_NOTE } from '../../shared/grant-sources.js';
import { createStore } from './store.js';

interface GrantsSchema extends Record<string, unknown> {
  entries: GrantOpportunity[];
}

// This library is device-local and independent of conversation history.
const store = createStore<GrantsSchema>('saved-grants', { entries: [] });

function list(): GrantOpportunity[] {
  const saved = store.get('entries');
  if (!Array.isArray(saved)) return [];
  return saved.slice(0, 200).flatMap((entry) => {
    try {
      if (!entry || typeof entry.id !== 'string' || typeof entry.foundAt !== 'string') return [];
      const sourceEvidence = qualifiesAsGrant(entry.program, entry.notes) ? entry.notes : undefined;
      const normalized = grantFromInput({
        ...entry,
        ...(sourceEvidence ? { sourceEvidence } : {}),
      }, new Date(entry.foundAt));
      return normalized.id === entry.id && grantSourceUrl(normalized.website) && grantSourceUrl(normalized.sourceUrl)
        ? [normalized] : [];
    } catch {
      return [];
    }
  });
}

export const savedGrants = {
  list,
  save(grant: GrantOpportunity): void {
    const entries = list().filter((entry) => !(entry.notes === SAVED_SOURCE_NOTE && (entry.website === grant.website || entry.website === grant.sourceUrl)));
    store.set('entries', mergeGrants(entries, grant));
  },
  remove(id: string): GrantOpportunity[] {
    const entries = list().filter((grant) => grant.id !== id);
    store.set('entries', entries);
    return entries;
  },
};
