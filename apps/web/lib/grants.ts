// The grant listings behind /grants. The dataset is written at build time by
// scripts/fetch-grants.mjs (Grants.gov and the California Grants Portal). This
// module reads it in the browser, removes anything that has closed by the
// visitor's own date, and computes the breakdowns the dashboard shows.

import { asset } from '@/lib/asset';
import { isGrantInstrument } from '@/lib/grant-instruments.mjs';

export type Audience = 'business' | 'nonprofit';

export interface Grant {
  id: string;
  source: 'grants-gov' | 'ca-grants-portal';
  title: string;
  funder: string;
  funderLevel: 'federal' | 'state';
  state: string | null;
  location: string;
  audiences: Audience[];
  instrument: string;
  categories: string[];
  amountMin: number | null;
  amountMax: number | null;
  amountText: string;
  deadline: string | null;
  deadlineText: string;
  rolling: boolean;
  status: 'open' | 'forecast';
  archiveDate: string | null;
  number: string;
  url: string;
  /** Structured source applicant categories; older snapshots may lack these. */
  eligibleApplicants?: string[];
  eligibility: string;
  fetchedAt: string;
}

export interface SourceStatus {
  id: string;
  name: string;
  url: string;
  status: 'refreshed' | 'partial' | 'carried';
  listed: number;
  found?: number;
  carriedDetails?: number;
  error?: string;
}

export interface GrantDataset {
  generatedAt: string;
  today: string;
  count: number;
  sources: SourceStatus[];
  grants: Grant[];
}

export const AMOUNT_BANDS = [
  { id: 'under25', label: 'Under $25,000', test: (n: number) => n < 25_000 },
  { id: '25to100', label: '$25,000 to $99,999', test: (n: number) => n >= 25_000 && n < 100_000 },
  {
    id: '100to500',
    label: '$100,000 to $499,999',
    test: (n: number) => n >= 100_000 && n < 500_000,
  },
  {
    id: '500to1m',
    label: '$500,000 to $999,999',
    test: (n: number) => n >= 500_000 && n < 1_000_000,
  },
  { id: 'over1m', label: '$1 million or more', test: (n: number) => n >= 1_000_000 },
] as const;

export type AmountBand = (typeof AMOUNT_BANDS)[number]['id'] | 'unstated';

export function amountBand(grant: Grant): AmountBand {
  const n = grant.amountMax ?? grant.amountMin;
  if (n === null || n === undefined) return 'unstated';
  return AMOUNT_BANDS.find((b) => b.test(n))?.id ?? 'unstated';
}

/** Today's date in the visitor's own zone, as YYYY-MM-DD. */
export function localToday(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Whole days from `today` to `date`; negative when it has passed. */
export function daysBetween(today: string, date: string): number {
  const toUtc = (iso: string) => {
    const [y = 0, m = 1, d = 1] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(date) - toUtc(today)) / 86_400_000);
}

export function formatDate(iso: string): string {
  const [y = 1970, m = 1, d = 1] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatMoney(n: number): string {
  return n.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  });
}

/** Removes anything whose closing date, or archive date, is before `today`. */
/** Listings open on `today`: posted, not past their deadline, not archived. Forecasts are excluded. */
export function openOnly(grants: Grant[], today: string): Grant[] {
  return grants.filter(
    (g) =>
      isGrantInstrument(g.instrument) &&
      g.status === 'open' &&
      (!g.deadline || g.deadline >= today) &&
      (!g.archiveDate || g.archiveDate >= today),
  );
}

export function forAudience(grants: Grant[], audience: Audience): Grant[] {
  return grants.filter((g) => g.audiences.includes(audience));
}

export interface Filters {
  query: string;
  location: string; // 'all' | 'federal' | a state name
  funder: string; // 'all' | funder name
  amount: 'all' | AmountBand;
  closing: 'all' | '30' | '90';
  sort: 'closing' | 'largest';
}

export const DEFAULT_FILTERS: Filters = {
  query: '',
  location: 'all',
  funder: 'all',
  amount: 'all',
  closing: 'all',
  sort: 'closing',
};

export function applyFilters(grants: Grant[], f: Filters, today: string): Grant[] {
  const q = f.query.trim().toLowerCase();
  const out = grants.filter((g) => {
    if (f.location === 'federal' && g.funderLevel !== 'federal') return false;
    if (f.location !== 'all' && f.location !== 'federal' && g.state !== f.location) return false;
    if (f.funder !== 'all' && g.funder !== f.funder) return false;
    if (f.amount !== 'all' && amountBand(g) !== f.amount) return false;
    if (f.closing !== 'all') {
      if (g.rolling || !g.deadline) return false;
      const left = daysBetween(today, g.deadline);
      if (left < 0 || left > Number(f.closing)) return false;
    }
    if (q) {
      const hay =
        `${g.title} ${g.funder} ${g.location} ${g.categories.join(' ')} ${g.number}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  out.sort((a, b) => {
    if (f.sort === 'largest')
      return (b.amountMax ?? -1) - (a.amountMax ?? -1) || a.title.localeCompare(b.title);
    const ad = a.deadline ?? '9999-12-31';
    const bd = b.deadline ?? '9999-12-31';
    return ad.localeCompare(bd) || a.title.localeCompare(b.title);
  });
  return out;
}

export interface Bar {
  label: string;
  count: number;
  share: number; // 0 to 1 of the largest bar, for drawing
}

function bars(entries: [string, number][], limit?: number): Bar[] {
  const sorted = entries.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const shown = limit ? sorted.slice(0, limit) : sorted;
  const max = Math.max(1, ...shown.map((e) => e[1]));
  return shown.map(([label, count]) => ({ label, count, share: count / max }));
}

export function breakdownByLocation(grants: Grant[]): Bar[] {
  const counts = new Map<string, number>();
  for (const g of grants) {
    const key = g.funderLevel === 'federal' ? 'Federal (United States)' : (g.state ?? 'State');
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return bars([...counts.entries()]);
}

export function breakdownByFunder(grants: Grant[], limit = 8): Bar[] {
  const counts = new Map<string, number>();
  for (const g of grants) counts.set(g.funder, (counts.get(g.funder) ?? 0) + 1);
  return bars([...counts.entries()], limit);
}

export function breakdownByAmount(grants: Grant[]): Bar[] {
  const counts = new Map<string, number>();
  for (const g of grants) {
    const band = amountBand(g);
    const label =
      band === 'unstated'
        ? 'Amount not stated'
        : (AMOUNT_BANDS.find((b) => b.id === band)?.label ?? '');
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const order = [...AMOUNT_BANDS.map((b) => b.label), 'Amount not stated'];
  return order
    .filter((label) => counts.has(label))
    .map((label) => ({
      label,
      count: counts.get(label) ?? 0,
      share: (counts.get(label) ?? 0) / Math.max(...counts.values()),
    }));
}

export function breakdownByCategory(grants: Grant[], limit = 8): Bar[] {
  const counts = new Map<string, number>();
  for (const g of grants) for (const c of g.categories) counts.set(c, (counts.get(c) ?? 0) + 1);
  return bars([...counts.entries()], limit);
}

export function breakdownByClosing(grants: Grant[], today: string): Bar[] {
  const buckets = { '30': 0, '90': 0, later: 0, rolling: 0 };
  for (const g of grants) {
    if (g.rolling || !g.deadline) buckets.rolling += 1;
    else {
      const left = daysBetween(today, g.deadline);
      if (left <= 30) buckets['30'] += 1;
      else if (left <= 90) buckets['90'] += 1;
      else buckets.later += 1;
    }
  }
  const entries: [string, number][] = [
    ['Closing within 30 days', buckets['30']],
    ['Closing in 31 to 90 days', buckets['90']],
    ['Closing after 90 days', buckets.later],
    ['Rolling or no closing date', buckets.rolling],
  ];
  const max = Math.max(1, ...entries.map((e) => e[1]));
  return entries.map(([label, count]) => ({ label, count, share: count / max }));
}

export function uniqueFunders(grants: Grant[]): string[] {
  return [...new Set(grants.map((g) => g.funder))].sort((a, b) => a.localeCompare(b));
}

export function uniqueStates(grants: Grant[]): string[] {
  return [...new Set(grants.map((g) => g.state).filter((s): s is string => Boolean(s)))].sort();
}

export async function loadGrants(): Promise<GrantDataset> {
  const res = await fetch(asset('/data/grants.json'), { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Grant data unavailable (${res.status})`);
  return (await res.json()) as GrantDataset;
}
