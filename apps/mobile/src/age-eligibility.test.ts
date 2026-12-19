import { describe, expect, it } from 'vitest';
import { isAdultEligible } from './age-eligibility';
import type { AgeEligibility } from './native';

describe('adult eligibility boundary', () => {
  it('unlocks only an affirmative native result from a known supported method', () => {
    expect(isAdultEligible({ status: 'eligible', method: 'apple' })).toBe(true);
    expect(isAdultEligible({ status: 'eligible', method: 'selfDeclaration' })).toBe(true);
    expect(isAdultEligible({ status: 'eligible', method: 'unknown' })).toBe(false);
    expect(isAdultEligible(null)).toBe(false);
    expect(isAdultEligible({ status: 'eligible' } as AgeEligibility)).toBe(false);
  });
  it.each([
    'required',
    'selfDeclarationRequired',
    'notEligible',
    'declined',
    'unavailable',
  ] as const)('keeps browsing and AI locked for %s', (status) => {
    expect(isAdultEligible({ status, method: 'apple' })).toBe(false);
    expect(isAdultEligible({ status, method: 'selfDeclaration' })).toBe(false);
  });
});
