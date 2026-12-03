import type { AgeEligibility } from './native';

/** Missing, declined, failed, and unknown native responses never unlock features. */
export function isAdultEligible(state: AgeEligibility | null): boolean {
  return (
    state?.status === 'eligible' && (state.method === 'apple' || state.method === 'selfDeclaration')
  );
}
