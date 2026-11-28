// The directory of official funding portals: the human-facing pages of the
// bodies that publish funding, for the places and funders the app cannot
// search itself. An entry is shown as a link and never as a listing: it says
// where to look, not that anything is open.
//
// Each address was checked on the date it carries. `reachable: false` means
// the site turned an automated check away, which most often is a site that
// only answers a real browser, so those entries are kept.

import type { GeoLevel, OfficialPortal } from '../../shared/funding.js';
import { queryTerms } from './normalize.js';
import { countryKey, usStateCode } from './place-names.js';

// The data file is read through the bundler's file matcher, which builds it
// into the app like any import. A plain import would do the same, but the
// TypeScript project for this process does not list data files and refuses one.
const files = import.meta.glob('./data/official-portals.json', { eager: true, import: 'default' });
const directory: unknown = Object.values(files)[0];

export interface PortalFilter {
  level?: GeoLevel;
  /** ISO 3166-1 alpha-2. */
  country?: string;
  /** State, province or region code, e.g. "CA". */
  region?: string;
}

/** Nearest first: an organization looks to its own city before the wider world. */
const LEVEL_ORDER: readonly GeoLevel[] = ['city', 'county', 'state', 'federal', 'international'];

const fold = (value: string): string => value.normalize('NFKC').trim().toLowerCase();
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

/** True for an entry that is complete enough to show. */
function isPortal(value: unknown): value is OfficialPortal {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    isText(entry.id) &&
    isText(entry.name) &&
    isText(entry.operator) &&
    isText(entry.jurisdiction) &&
    LEVEL_ORDER.includes(entry.level as GeoLevel) &&
    typeof entry.country === 'string' &&
    /^(?:[A-Z]{2})?$/.test(entry.country) &&
    typeof entry.region === 'string' &&
    isText(entry.url) &&
    entry.url.startsWith('https://') &&
    isText(entry.checkedOn) &&
    typeof entry.reachable === 'boolean' &&
    typeof entry.notes === 'string'
  );
}

const compare = (a: string, b: string): number => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true });

const inOrder = (a: OfficialPortal, b: OfficialPortal): number =>
  LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level) ||
  compare(a.jurisdiction, b.jurisdiction) ||
  compare(a.name, b.name) ||
  compare(a.id, b.id);

// An entry that is not complete is left out rather than shown half-filled; the
// tests fail if the data file ever holds one.
const PORTALS: readonly OfficialPortal[] = (Array.isArray(directory) ? directory : []).filter(isPortal).sort(inOrder);

/** A filter value, or '' when none was given: an empty value does not narrow the list. */
const wanted = (value: unknown): string => (typeof value === 'string' ? fold(value) : '');

/**
 * The portals for a level, a country and a region, each of them optional,
 * compared without regard to case. Sorted by level (city first, international
 * last), then jurisdiction, then name.
 */
export function listPortals(filter: PortalFilter = {}): OfficialPortal[] {
  const level = wanted(filter?.level);
  const country = countryKey(wanted(filter?.country));
  const region = regionKey(wanted(filter?.region), country);
  return PORTALS.filter(
    (portal) =>
      (!level || portal.level === level) &&
      (!country || fold(portal.country) === country) &&
      (!region || fold(portal.region) === region),
  ).map((portal) => ({ ...portal }));
}

/** A region as the directory writes it: a US state named in full becomes its code. */
function regionKey(region: string, country: string): string {
  if (!region) return '';
  if (!country || country === 'us') return fold(usStateCode(region) || region);
  return fold(region);
}

const placeWords = (value: string): string =>
  fold(value)
    .replace(/\b(?:city|county|of|the)\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Words in nearly every portal's description, which say nothing about the topic. */
const COMMON_TOPIC_WORDS = new Set([
  'grant', 'grants', 'funding', 'fund', 'funds', 'program', 'programs', 'opportunity', 'opportunities',
  'financial', 'support', 'community', 'services', 'and', 'for', 'the', 'nonprofit', 'nonprofits',
]);

const MAX_NATIONAL_PORTALS = 3;

/** The most portals one request is pointed to. */
export const MAX_PORTALS_FOR_PLACE = 8;

/**
 * The official sites, beyond the sources the app searches itself, that the
 * user's place and topic point to: the state's, county's and city's own
 * funding pages first, then national pages whose description shares a word
 * with the topic (an SBIR request finds the SBIR topic sites). Each is a page
 * to open and read, never a listing.
 */
export function portalsForPlace(
  place: { country?: string; region?: string; county?: string; city?: string },
  topic = '',
): OfficialPortal[] {
  const country = countryKey(place.country ?? '');
  const region = regionKey(place.region ?? '', country);
  const county = placeWords(place.county ?? '');
  const city = placeWords(place.city ?? '');
  const local = region
    ? PORTALS.filter((portal) => {
        if (portal.level !== 'state' && portal.level !== 'county' && portal.level !== 'city') return false;
        if (country && fold(portal.country) !== country) return false;
        if (fold(portal.region) !== region) return false;
        if (portal.level === 'county' && county && placeWords(portal.jurisdiction) !== county) return false;
        if (portal.level === 'city' && placeWords(portal.jurisdiction) !== city) return false;
        return true;
      })
    : [];
  // Nearest first: the city, then the county, then the state.
  local.sort((a, b) => LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level));

  // National pages only for a known country, best match first: a page that
  // shares more of the topic's words, or shares one in its name, comes first.
  const terms = queryTerms(topic).filter((term) => term.length > 2 && !COMMON_TOPIC_WORDS.has(term));
  const national = terms.length && country
    ? PORTALS.filter((portal) => portal.level === 'federal' && fold(portal.country) === country)
        .map((portal, index) => {
          const named = new Set(queryTerms(portal.name));
          const words = new Set(queryTerms(`${portal.name} ${portal.notes}`));
          const score = terms.reduce((sum, term) => sum + (named.has(term) ? 2 : words.has(term) ? 1 : 0), 0);
          return { portal, index, score };
        })
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score || a.index - b.index)
        .slice(0, MAX_NATIONAL_PORTALS)
        .map((entry) => entry.portal)
    : [];
  return [...local, ...national].slice(0, MAX_PORTALS_FOR_PLACE).map((portal) => ({ ...portal }));
}
