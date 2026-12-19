import { beforeEach, expect, it, vi } from 'vitest';
import { SAVED_SOURCE_NOTE } from '../../shared/grant-sources.js';
import { grantFromInput, type GrantOpportunity } from '@bullebrowser/agent-core';

const db = vi.hoisted(() => ({ entries: [] as GrantOpportunity[] }));
vi.mock('./store.js', () => ({
  createStore: () => ({
    get: () => structuredClone(db.entries),
    set: (_key: string, value: GrantOpportunity[]) => { db.entries = structuredClone(value); },
  }),
}));

const { savedGrants } = await import('./grants.js');
beforeEach(() => { db.entries = []; });

it('persists, replaces repeated opportunities and removes only the selected item', async () => {
  const first = grantFromInput({ funder: 'City', program: 'Arts Grants', website: 'https://city.gov/grants/arts' });
  const second = grantFromInput({ funder: 'City', program: 'Youth Grants', website: 'https://city.gov/grants/youth' });
  savedGrants.save(first);
  savedGrants.save(second);
  savedGrants.save({ ...first, deadline: 'January 25, 2027' });
  vi.resetModules();
  const reopened = (await import('./grants.js')).savedGrants;
  expect(reopened.list().map(({ program, deadline }) => [program, deadline])).toEqual([
    ['Arts Grants', 'January 25, 2027'], ['Youth Grants', second.deadline],
  ]);
  expect(reopened.remove(first.id)).toEqual([second]);
});

it('replaces a manual source with its verified opportunity and drops unsafe saved records', () => {
  const manual = grantFromInput({ funder: 'city.gov', program: 'The Grant Page', website: 'https://city.gov/grants', notes: SAVED_SOURCE_NOTE });
  const verified = grantFromInput({ funder: 'City', program: 'Youth Grants', website: 'https://city.gov/grants/youth', sourceUrl: manual.website });
  savedGrants.save(manual);
  savedGrants.save(verified);
  db.entries.push({ ...manual, website: 'javascript:alert(1)' });
  expect(savedGrants.list()).toEqual([verified]);
});

it('retains independently verified mixed-grant evidence when reloading saved entries', () => {
  const sourceEvidence = 'Youth Opportunity Fund offers grant funding separately from its loan program.';
  const mixed = grantFromInput({
    funder: 'Seattle Foundation',
    program: 'Youth Opportunity Fund',
    website: 'https://www.seattlefoundation.org/youth',
    sourceUrl: 'https://www.seattlefoundation.org/youth',
    sourceEvidence,
    notes: sourceEvidence,
  });
  savedGrants.save(mixed);
  expect(savedGrants.list()).toEqual([mixed]);
});
