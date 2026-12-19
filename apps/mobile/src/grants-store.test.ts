import { describe, expect, it } from 'vitest';
import { grantFromInput } from '@bullebrowser/agent-core';
import { addGrant, grantText, loadGrants, storeGrants } from './grants-store';

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}
const grant = grantFromInput({
  funder: 'Seattle Foundation',
  program: 'Youth Opportunity Fund',
  website: 'https://www.seattlefoundation.org/youth',
  amount: '$25,000',
  deadline: 'Rolling',
});

describe('saved grants', () => {
  it('persists, de-duplicates and reloads grants on this device', () => {
    const storage = memory();
    addGrant(grant, storage);
    addGrant({ ...grant, deadline: 'March 1' }, storage);
    const saved = loadGrants(storage);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.deadline).toBe('March 1');
    storeGrants([], storage);
    expect(loadGrants(storage)).toEqual([]);
  });
  it('drops damaged or unsafe entries', () => {
    const storage = memory();
    storage.setItem(
      'bullebrowser.mobile.grants.v1',
      JSON.stringify([grant, { ...grant, website: 'javascript:alert(1)' }, { funder: 'x' }, 7]),
    );
    expect(loadGrants(storage)).toHaveLength(1);
    storage.setItem('bullebrowser.mobile.grants.v1', '{oops');
    expect(loadGrants(storage)).toEqual([]);
  });
  it('does not display legacy saved loan or mixed-financing records', () => {
    const storage = memory();
    storage.setItem(
      'bullebrowser.mobile.grants.v1',
      JSON.stringify([
        grant,
        { ...grant, id: 'loan', program: 'Forgivable loan', amount: '$25,000' },
        { ...grant, id: 'mixed', notes: 'Grant and loan; repayment required.' },
      ]),
    );
    expect(loadGrants(storage).map((entry) => entry.id)).toEqual([grant.id]);
  });
  it('shares every detail as plain text', () => {
    const text = grantText(grant);
    expect(text).toContain('Seattle Foundation — Youth Opportunity Fund');
    expect(text).toContain('Website: https://www.seattlefoundation.org/youth');
    expect(text).toContain('Grant award amount: $25,000');
    expect(text).toContain('Eligibility: Not stated on the source page');
  });
});
