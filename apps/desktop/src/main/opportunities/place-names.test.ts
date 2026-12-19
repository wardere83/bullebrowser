import { describe, expect, it } from 'vitest';
import { countryKey, usStateCode } from './place-names.js';

describe('countryKey', () => {
  it('reads the United States however it is written', () => {
    for (const value of ['US', 'us', ' U.S. ', 'USA', 'u.s.a.', 'United States', 'united states of america', 'America']) {
      expect(countryKey(value), value).toBe('us');
    }
  });

  it('reads other countries by name or code, and keeps what it cannot tell as written', () => {
    expect(countryKey('United Kingdom')).toBe('gb');
    expect(countryKey('UK')).toBe('gb');
    expect(countryKey('Canada')).toBe('ca');
    expect(countryKey('CA')).toBe('ca');
    expect(countryKey('Kenya')).toBe('ke');
    expect(countryKey('Brasil do Norte')).toBe('brasil do norte');
    expect(countryKey('')).toBe('');
    expect(countryKey('  ')).toBe('');
  });
});

describe('usStateCode', () => {
  it('gives a state’s code from its name or its code', () => {
    expect(usStateCode('Washington')).toBe('WA');
    expect(usStateCode('washington state')).toBe('WA');
    expect(usStateCode('WA')).toBe('WA');
    expect(usStateCode('california')).toBe('CA');
    expect(usStateCode('New York')).toBe('NY');
    expect(usStateCode('District of Columbia')).toBe('DC');
  });

  it('gives nothing for a place that is not a US state', () => {
    expect(usStateCode('Ontario')).toBe('');
    expect(usStateCode('Western Australia')).toBe('');
    expect(usStateCode('')).toBe('');
  });
});
