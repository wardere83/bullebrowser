// Place names as people and the assistant write them, reduced to the codes the
// sources state. A request may say "United States", "USA" or "U.S." and
// "Washington" or "WA"; a source says "US" and "WA". Compared as written, the
// two never meet, and a search for "United States" skipped every state and
// city source and treated federal funding as foreign.

const fold = (value: string): string => value.normalize('NFKC').trim().toLowerCase();

/** Letters only: "U.S.A." and "u s a" both become "usa". */
const letters = (value: string): string =>
  fold(value)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const COUNTRY_ALIASES: Record<string, string> = {
  us: 'us',
  usa: 'us',
  'u s': 'us',
  'u s a': 'us',
  america: 'us',
  'united states': 'us',
  'united states of america': 'us',
  'the united states': 'us',
  'the united states of america': 'us',
  uk: 'gb',
  'u k': 'gb',
  britain: 'gb',
  'great britain': 'gb',
  'united kingdom': 'gb',
  'the united kingdom': 'gb',
  england: 'gb',
  scotland: 'gb',
  wales: 'gb',
  'northern ireland': 'gb',
};

let namesToCodes: Map<string, string> | null = null;

/** Every region name the runtime knows, in English, to its two-letter code. */
function countryNames(): Map<string, string> {
  if (namesToCodes) return namesToCodes;
  const map = new Map<string, string>();
  try {
    const names = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
    const A = 'A'.charCodeAt(0);
    for (let first = 0; first < 26; first += 1) {
      for (let second = 0; second < 26; second += 1) {
        const code = String.fromCharCode(A + first, A + second);
        const name = names.of(code);
        if (name && name !== code) map.set(letters(name), code.toLowerCase());
      }
    }
  } catch {
    // Without region names, the aliases and plain codes still work.
  }
  namesToCodes = map;
  return map;
}

/**
 * The country as a lower-case two-letter code when it can be told ("United
 * States", "USA" and "us" all give "us"), otherwise the name folded as written.
 * An empty value stays empty.
 */
export function countryKey(value: string): string {
  const key = letters(value ?? '');
  if (!key) return '';
  const alias = COUNTRY_ALIASES[key];
  if (alias) return alias;
  if (/^[a-z]{2}$/.test(key)) return key;
  return countryNames().get(key) ?? key;
}

const US_STATES: Record<string, string> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO',
  connecticut: 'CT', delaware: 'DE', 'district of columbia': 'DC', 'washington dc': 'DC', 'washington d c': 'DC',
  florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA',
  kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA',
  michigan: 'MI', minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE',
  nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY',
  'new york state': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK',
  oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD',
  tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA',
  'washington state': 'WA', 'state of washington': 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY',
  'puerto rico': 'PR', guam: 'GU', 'u s virgin islands': 'VI', 'us virgin islands': 'VI',
  'american samoa': 'AS', 'northern mariana islands': 'MP',
};

const US_CODES = new Set(Object.values(US_STATES));

/**
 * A US state's two-letter code from its name or its code ("Washington", "wa"
 * and "WA" all give "WA"), or '' when the value is not a US state. Only used
 * where the country is the United States or was not given.
 */
export function usStateCode(value: string): string {
  const key = letters(value ?? '');
  if (!key) return '';
  const upper = key.toUpperCase();
  if (US_CODES.has(upper)) return upper;
  return US_STATES[key] ?? '';
}
