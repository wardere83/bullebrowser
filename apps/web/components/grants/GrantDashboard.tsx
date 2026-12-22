'use client';

import Link from 'next/link';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { product } from '@bullebrowser/brand-tokens';
import {
  AMOUNT_BANDS,
  DEFAULT_FILTERS,
  applyFilters,
  breakdownByAmount,
  breakdownByCategory,
  breakdownByClosing,
  breakdownByFunder,
  breakdownByLocation,
  daysBetween,
  forAudience,
  formatDate,
  formatMoney,
  loadGrants,
  localToday,
  openOnly,
  uniqueFunders,
  uniqueStates,
  type Audience,
  type Bar,
  type Filters,
  type Grant,
  type GrantDataset,
} from '@/lib/grants';

type Tab = 'overview' | 'grants' | 'access';
type TextSize = 'standard' | 'large' | 'largest';

const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'grants', label: 'Grant listings' },
  { id: 'access', label: 'Accessibility' },
];

const TEXT_SIZES: Record<TextSize, { label: string; scale: string }> = {
  standard: { label: 'Standard text', scale: '100%' },
  large: { label: 'Large text', scale: '117%' },
  largest: { label: 'Largest text', scale: '133%' },
};

const PAGE_SIZE = 12;
const ACCESS_KEY = 'bb-grants-access';

const AUDIENCE_COPY: Record<
  Audience,
  { other: string; otherHref: string; otherLabel: string; who: string }
> = {
  business: {
    other: 'Nonprofit organizations can see grants written for them in the Nonprofits dashboard.',
    otherHref: '/grants/nonprofits/',
    otherLabel: 'Open the Nonprofits dashboard',
    who: 'Listings open to small businesses and for profit companies, plus listings open to any type of applicant.',
  },
  nonprofit: {
    other: 'Businesses can see grants written for them in the Businesses dashboard.',
    otherHref: '/grants/businesses/',
    otherLabel: 'Open the Businesses dashboard',
    who: 'Listings open to 501(c)(3) and other nonprofit organizations, plus listings open to any type of applicant.',
  },
};

interface Access {
  textSize: TextSize;
  highContrast: boolean;
  reduceMotion: boolean;
}

const DEFAULT_ACCESS: Access = { textSize: 'standard', highContrast: false, reduceMotion: false };

export function GrantDashboard({
  audience,
  title,
  intro,
}: {
  audience: Audience;
  title: string;
  intro: string;
}) {
  const [data, setData] = useState<GrantDataset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [today, setToday] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [shown, setShown] = useState(PAGE_SIZE);
  const [access, setAccess] = useState<Access>(DEFAULT_ACCESS);
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({
    overview: null,
    grants: null,
    access: null,
  });
  const uid = useId();

  useEffect(() => {
    const syncDate = () => setToday(localToday());
    syncDate();
    const timer = window.setInterval(syncDate, 60_000);
    document.addEventListener('visibilitychange', syncDate);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', syncDate);
    };
  }, []);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(ACCESS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<Record<keyof Access, unknown>>;
        setAccess({
          textSize:
            parsed.textSize === 'large' || parsed.textSize === 'largest'
              ? parsed.textSize
              : 'standard',
          highContrast: parsed.highContrast === true,
          reduceMotion: parsed.reduceMotion === true,
        });
      }
    } catch {
      // Storage can be blocked; the defaults still work.
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setAccess((a) => ({ ...a, reduceMotion: true }));
    }
    loadGrants()
      .then(setData)
      .catch((e: unknown) =>
        setError(e instanceof Error ? e.message : 'Grant data could not be loaded.'),
      );
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(ACCESS_KEY, JSON.stringify(access));
    } catch {
      // Ignored: the settings still apply for this visit.
    }
  }, [access]);

  const audienceGrants = useMemo(
    () => (data ? forAudience(data.grants, audience) : []),
    [data, audience],
  );
  const openGrants = useMemo(
    () => (today ? openOnly(audienceGrants, today) : []),
    [audienceGrants, today],
  );
  const filtered = useMemo(
    () => (today ? applyFilters(openGrants, filters, today) : []),
    [openGrants, filters, today],
  );
  const funders = useMemo(() => uniqueFunders(openGrants), [openGrants]);
  const states = useMemo(() => uniqueStates(openGrants), [openGrants]);

  const stats = useMemo(() => {
    const closing30 = filtered.filter(
      (g) => !g.rolling && g.deadline && daysBetween(today, g.deadline) <= 30,
    ).length;
    const federal = filtered.filter((g) => g.funderLevel === 'federal').length;
    const state = filtered.length - federal;
    const combined = filtered.reduce((sum, g) => sum + (g.amountMax ?? 0), 0);
    const stated = filtered.filter((g) => g.amountMax !== null).length;
    return { closing30, federal, state, combined, stated };
  }, [filtered, today]);

  const closingSoonest = useMemo(
    () =>
      filtered
        .filter((g) => !g.rolling && g.deadline)
        .sort((a, b) => (a.deadline as string).localeCompare(b.deadline as string))
        .slice(0, 5),
    [filtered],
  );

  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    let next = index;
    if (e.key === 'ArrowRight') next = (index + 1) % TABS.length;
    if (e.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = TABS.length - 1;
    const target = TABS[next]?.id ?? 'overview';
    setTab(target);
    tabRefs.current[target]?.focus();
  };

  const setFilter = <K extends keyof Filters>(key: K, value: Filters[K]) => {
    setShown(PAGE_SIZE);
    setFilters((f) => ({ ...f, [key]: value }));
  };

  const highContrast = access.highContrast;
  const surface = {
    '--bb-muted': highContrast ? '#191825' : '#4F5A68',
    '--bb-border': highContrast ? '#071422' : '#DCE9EC',
  } as CSSProperties;

  const copy = AUDIENCE_COPY[audience];
  const refreshed = data ? formatDate(data.generatedAt.slice(0, 10)) : '';
  const sourceProblems = data?.sources.filter((s) => s.status !== 'refreshed') ?? [];

  return (
    <div
      data-motion={access.reduceMotion ? 'reduced' : 'full'}
      data-contrast={highContrast ? 'high' : 'standard'}
      style={surface}
      className="min-h-screen bg-[#EFF7F8] text-[#191825]"
    >
      <header
        className="bg-[#071422] px-4 py-10 text-white sm:px-8 lg:px-12"
        style={{ zoom: TEXT_SIZES[access.textSize].scale }}
      >
        <div className="mx-auto max-w-7xl">
          <p className="text-xs font-semibold uppercase tracking-widest text-[#E8D833]">
            Grants dashboard
          </p>
          <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
          <p className="mt-4 max-w-3xl text-base leading-relaxed text-white">{intro}</p>
          <p className="mt-4 text-sm text-white">
            Listings are refreshed daily from official sources.{' '}
            {data ? `Last refreshed ${refreshed}.` : 'Loading listings.'} Expired listings are
            removed.
          </p>
          <p className="mt-3 text-sm">
            <Link
              href={copy.otherHref}
              className="font-semibold text-[#20BAD1] underline underline-offset-4 hover:text-white"
            >
              {copy.otherLabel}
            </Link>
            <span className="text-white"> · {copy.other}</span>
          </p>
        </div>
      </header>

      <div className="sticky top-20 z-20 border-b border-[var(--bb-border)] bg-white shadow-sm">
        <div
          className="mx-auto max-w-7xl px-4 sm:px-8 lg:px-12"
          style={{ zoom: TEXT_SIZES[access.textSize].scale }}
        >
          <div
            role="tablist"
            aria-label="Dashboard sections"
            className="flex gap-1 overflow-x-auto"
          >
            {TABS.map((t, i) => {
              const selected = tab === t.id;
              return (
                <button
                  key={t.id}
                  ref={(el) => {
                    tabRefs.current[t.id] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`${uid}-tab-${t.id}`}
                  aria-selected={selected}
                  aria-controls={`${uid}-panel-${t.id}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setTab(t.id)}
                  onKeyDown={(e) => onTabKey(e, i)}
                  className={`min-h-[48px] shrink-0 border-b-4 px-4 text-sm font-semibold transition-colors sm:px-6 ${
                    selected
                      ? 'border-[#20BAD1] text-[#071422]'
                      : 'border-transparent text-[#191825] hover:border-[#BFD4D9] hover:bg-[#EFF7F8]'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div
        className="mx-auto max-w-7xl px-4 py-8 sm:px-8 lg:px-12"
        style={{ zoom: TEXT_SIZES[access.textSize].scale }}
      >
        {error && (
          <div
            role="alert"
            className="mb-6 rounded-xl border border-[#EF4444] bg-white p-5 text-[#191825]"
          >
            <p className="font-semibold">Listings could not be loaded.</p>
            <p className="mt-1">
              {error} Try again in a few minutes, or see the official sources listed under
              Accessibility.
            </p>
          </div>
        )}

        {sourceProblems.length > 0 && (
          <div className="mb-6 rounded-xl border border-[#E8D833] bg-white p-4 text-sm">
            <p className="font-semibold">
              {sourceProblems.map((s) => s.name).join(', ')} did not refresh in full in the latest
              update. The listings shown are from the last successful update.
            </p>
          </div>
        )}

        {tab !== 'access' && (
          <p className="mb-4 text-sm text-[var(--bb-muted)]">
            Listings and totals include grants and cooperative agreements, not loans, bonds,
            procurement contracts or mixed instruments with unverified grant amounts. Applicant
            categories may have additional qualifications on the official listing.
          </p>
        )}

        {tab !== 'access' && (
          <FilterBar
            filters={filters}
            setFilter={setFilter}
            funders={funders}
            states={states}
            resultCount={filtered.length}
            totalCount={openGrants.length}
            loaded={Boolean(data)}
            onClear={() => {
              setShown(PAGE_SIZE);
              setFilters(DEFAULT_FILTERS);
            }}
          />
        )}

        {tab === 'overview' && (
          <section
            role="tabpanel"
            id={`${uid}-panel-overview`}
            aria-labelledby={`${uid}-tab-overview`}
            className="mt-8"
          >
            <h2 className="sr-only">Overview</h2>
            {!data && !error && <Loading />}
            {data && (
              <>
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <Kpi
                    label="Open grants"
                    value={stats.federal + stats.state}
                    hint={`Out of ${openGrants.length} open in total`}
                  />
                  <Kpi
                    label="Closing within 30 days"
                    value={stats.closing30}
                    hint="Set a reminder for these first"
                  />
                  <Kpi label="Federal" value={stats.federal} hint="Grants.gov, all agencies" />
                  <Kpi
                    label="State"
                    value={stats.state}
                    hint={states.length ? `${states.join(', ')}` : 'California Grants Portal'}
                  />
                </div>
                <p className="mt-4 text-sm text-[var(--bb-muted)]">
                  Largest awards combined: {formatMoney(stats.combined)} across {stats.stated}{' '}
                  listings that state an amount. This adds up the most each award may be. It is not
                  money you can expect to receive.
                </p>

                <div className="mt-8 grid gap-6 lg:grid-cols-2">
                  <Panel title="By location">
                    <BarList
                      bars={breakdownByLocation(filtered)}
                      empty="No listings match the current filters."
                    />
                  </Panel>
                  <Panel title="By closing date">
                    <BarList
                      bars={breakdownByClosing(filtered, today)}
                      empty="No listings match the current filters."
                    />
                  </Panel>
                  <Panel title="By amount (largest award)">
                    <BarList
                      bars={breakdownByAmount(filtered)}
                      empty="No listings match the current filters."
                    />
                  </Panel>
                  <Panel title="By funder (top 8)">
                    <BarList
                      bars={breakdownByFunder(filtered)}
                      empty="No listings match the current filters."
                    />
                  </Panel>
                  <Panel title="By category (top 8)" className="lg:col-span-2">
                    <BarList
                      bars={breakdownByCategory(filtered)}
                      empty="No listings match the current filters."
                    />
                  </Panel>
                </div>

                <Panel title="Closing soonest" className="mt-6">
                  <ul className="divide-y divide-[var(--bb-border)]">
                    {closingSoonest.map((g) => (
                      <li
                        key={g.id}
                        className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <span className="font-semibold">{g.title}</span>
                        <span className="text-sm text-[var(--bb-muted)]">
                          {formatDate(g.deadline as string)} ·{' '}
                          {daysLabel(today, g.deadline as string)}
                        </span>
                      </li>
                    ))}
                    {filtered.filter((g) => !g.rolling && g.deadline).length === 0 && (
                      <li className="py-3 text-[var(--bb-muted)]">
                        No dated listings match the current filters.
                      </li>
                    )}
                  </ul>
                </Panel>
              </>
            )}
          </section>
        )}

        {tab === 'grants' && (
          <section
            role="tabpanel"
            id={`${uid}-panel-grants`}
            aria-labelledby={`${uid}-tab-grants`}
            className="mt-8"
          >
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-xl font-bold">Grant listings</h2>
              <label className="flex items-center gap-2 text-sm font-semibold">
                Sort by
                <select
                  value={filters.sort}
                  onChange={(e) => setFilter('sort', e.target.value as Filters['sort'])}
                  className="min-h-[44px] rounded-lg border border-[var(--bb-border)] bg-white px-3 text-sm"
                >
                  <option value="closing">Closing soonest</option>
                  <option value="largest">Largest award</option>
                </select>
              </label>
            </div>
            {!data && !error && <Loading />}
            {data && filtered.length === 0 && (
              <p className="rounded-xl border border-[var(--bb-border)] bg-white p-6">
                No open listings match these filters. Clear a filter to see more.
              </p>
            )}
            <ul id={`${uid}-list`} className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filtered.slice(0, shown).map((g) => (
                <li key={g.id}>
                  <GrantCard grant={g} today={today} />
                </li>
              ))}
            </ul>
            {filtered.length > shown && (
              <div className="mt-6 flex justify-center">
                <button
                  type="button"
                  aria-controls={`${uid}-list`}
                  onClick={() => setShown((n) => n + PAGE_SIZE)}
                  className="min-h-[48px] rounded-lg bg-[#20BAD1] px-6 text-sm font-semibold text-[#071422] hover:bg-[#1A9BAE]"
                >
                  Show more ({filtered.length - shown} left)
                </button>
              </div>
            )}
          </section>
        )}

        {tab === 'access' && (
          <section
            role="tabpanel"
            id={`${uid}-panel-access`}
            aria-labelledby={`${uid}-tab-access`}
            className="mt-2 grid gap-6 lg:grid-cols-2"
          >
            <h2 className="sr-only">Accessibility</h2>
            <Panel title="Display settings" className="lg:col-span-2">
              <p className="text-sm text-[var(--bb-muted)]">
                These settings apply to this dashboard and are remembered on this device.
              </p>
              <fieldset className="mt-5">
                <legend className="text-sm font-semibold">Text size</legend>
                <div className="mt-2 flex flex-wrap gap-2">
                  {(Object.keys(TEXT_SIZES) as TextSize[]).map((size) => (
                    <button
                      key={size}
                      type="button"
                      aria-pressed={access.textSize === size}
                      onClick={() => setAccess((a) => ({ ...a, textSize: size }))}
                      className={`min-h-[48px] rounded-lg border-2 px-4 text-sm font-semibold ${
                        access.textSize === size
                          ? 'border-[#071422] bg-[#20BAD1] text-[#071422]'
                          : 'border-[var(--bb-border)] bg-white text-[#191825]'
                      }`}
                    >
                      {TEXT_SIZES[size].label}
                    </button>
                  ))}
                </div>
              </fieldset>
              <div className="mt-6 flex flex-col gap-4 sm:flex-row sm:gap-8">
                <ToggleRow
                  label="High contrast"
                  description="Darker text and stronger borders."
                  checked={access.highContrast}
                  onChange={(v) => setAccess((a) => ({ ...a, highContrast: v }))}
                />
                <ToggleRow
                  label="Reduce motion"
                  description="Turns off transitions and animation."
                  checked={access.reduceMotion}
                  onChange={(v) => setAccess((a) => ({ ...a, reduceMotion: v }))}
                />
              </div>
            </Panel>

            <Panel title="Using the dashboard with a keyboard or screen reader">
              <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed">
                <li>Press Tab to move between controls. Each control has a visible focus ring.</li>
                <li>
                  In the tab bar, the left and right arrow keys switch between Overview, Grant
                  listings and Accessibility.
                </li>
                <li>
                  Filters are plain form fields. Changing one updates the results, and the result
                  count is announced.
                </li>
                <li>
                  Every chart is also written out as a text list with its count, so nothing depends
                  on color.
                </li>
                <li>
                  Each listing has a button to its official source. It opens in a new tab and says
                  so.
                </li>
                <li>
                  Who can apply opens inside each listing, so source applicant categories and notes are
                  available.
                </li>
              </ul>
            </Panel>

            <Panel title="Our accessibility commitment">
              <p className="text-sm leading-relaxed">
                We design this dashboard to meet the Web Content Accessibility Guidelines (WCAG) 2.2
                at Level AA. It works with a keyboard, reads well with screen readers, keeps text
                readable at larger sizes, and does not rely on color alone.
              </p>
              <p className="mt-3 text-sm leading-relaxed">
                We have not had an independent audit of this dashboard yet. If something blocks you,
                tell us at{' '}
                <a
                  href={`mailto:${product.contactEmail}`}
                  className="font-semibold text-[#071422] underline underline-offset-4 hover:text-[#1A9BAE]"
                >
                  {product.contactEmail}
                </a>{' '}
                and we will fix it or give you the same information another way.
              </p>
            </Panel>

            <Panel title="About the listings">
              <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed">
                <li>
                  Federal listings come from Grants.gov. State listings come from the California
                  Grants Portal.
                </li>
                <li>Each listing shows the source it came from and links to the official page.</li>
                <li>
                  Expired listings are removed on each refresh and are hidden in your browser on the
                  day they close.
                </li>
                <li>
                  Amounts are the figures each source states. A single figure is the most an award
                  may be.
                </li>
                <li>
                  Always confirm the deadline and eligibility on the official listing before you
                  apply.
                </li>
              </ul>
            </Panel>
          </section>
        )}
      </div>
    </div>
  );
}

// --- pieces ------------------------------------------------------------

function FilterBar({
  filters,
  setFilter,
  funders,
  states,
  resultCount,
  totalCount,
  loaded,
  onClear,
}: {
  filters: Filters;
  setFilter: <K extends keyof Filters>(key: K, value: Filters[K]) => void;
  funders: string[];
  states: string[];
  resultCount: number;
  totalCount: number;
  loaded: boolean;
  onClear: () => void;
}) {
  const id = useId();
  const field =
    'mt-1 min-h-[44px] w-full rounded-lg border border-[var(--bb-border)] bg-white px-3 text-sm text-[#191825]';
  const label = 'text-sm font-semibold';
  const changed = JSON.stringify(filters) !== JSON.stringify(DEFAULT_FILTERS);
  return (
    <section
      aria-labelledby={`${id}-filters`}
      className="rounded-2xl border border-[var(--bb-border)] bg-white p-4 sm:p-5"
    >
      <h2 id={`${id}-filters`} className="text-base font-bold">
        Filter grants
      </h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
        <div className="sm:col-span-2 lg:col-span-2">
          <label htmlFor={`${id}-q`} className={label}>
            Search by title, funder or category
          </label>
          <input
            id={`${id}-q`}
            type="search"
            value={filters.query}
            onChange={(e) => setFilter('query', e.target.value)}
            placeholder="For example: health, workforce, arts"
            className={field}
          />
        </div>
        <div>
          <label htmlFor={`${id}-loc`} className={label}>
            Location
          </label>
          <select
            id={`${id}-loc`}
            value={filters.location}
            onChange={(e) => setFilter('location', e.target.value)}
            className={field}
          >
            <option value="all">All locations</option>
            <option value="federal">Federal (United States)</option>
            {states.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-funder`} className={label}>
            Funder
          </label>
          <select
            id={`${id}-funder`}
            value={filters.funder}
            onChange={(e) => setFilter('funder', e.target.value)}
            className={field}
          >
            <option value="all">All funders</option>
            {funders.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-amt`} className={label}>
            Amount
          </label>
          <select
            id={`${id}-amt`}
            value={filters.amount}
            onChange={(e) => setFilter('amount', e.target.value as Filters['amount'])}
            className={field}
          >
            <option value="all">Any amount</option>
            {AMOUNT_BANDS.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
            <option value="unstated">Amount not stated</option>
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-close`} className={label}>
            Closing
          </label>
          <select
            id={`${id}-close`}
            value={filters.closing}
            onChange={(e) => setFilter('closing', e.target.value as Filters['closing'])}
            className={field}
          >
            <option value="all">Any time</option>
            <option value="30">Within 30 days</option>
            <option value="90">Within 90 days</option>
          </select>
        </div>
      </div>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p role="status" aria-live="polite" className="text-sm font-semibold">
          {loaded ? `Showing ${resultCount} of ${totalCount} open listings` : 'Loading listings'}
        </p>
        <button
          type="button"
          onClick={onClear}
          disabled={!changed}
          className="min-h-[44px] rounded-lg border-2 border-[#071422] bg-white px-4 text-sm font-semibold text-[#071422] disabled:cursor-not-allowed disabled:opacity-50"
        >
          Clear filters
        </button>
      </div>
    </section>
  );
}

function Kpi({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div className="rounded-2xl border border-[var(--bb-border)] bg-white p-5">
      <p className="text-sm font-semibold text-[var(--bb-muted)]">{label}</p>
      <p className="mt-2 text-3xl font-bold text-[#071422]">{value.toLocaleString('en-US')}</p>
      <p className="mt-1 text-xs text-[var(--bb-muted)]">{hint}</p>
    </div>
  );
}

function Panel({
  title,
  children,
  className = '',
}: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-2xl border border-[var(--bb-border)] bg-white p-5 sm:p-6 ${className}`}
    >
      <h2 className="text-lg font-bold">{title}</h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function BarList({ bars, empty }: { bars: Bar[]; empty: string }) {
  if (!bars.length) return <p className="text-sm text-[var(--bb-muted)]">{empty}</p>;
  return (
    <ul className="space-y-3">
      {bars.map((b) => (
        <li key={b.label}>
          <div className="flex items-start justify-between gap-4 text-sm">
            <span className="font-semibold">{b.label}</span>
            <span className="shrink-0 font-semibold tabular-nums">
              {b.count.toLocaleString('en-US')}
            </span>
          </div>
          <div
            aria-hidden="true"
            className="mt-1 h-3 w-full overflow-hidden rounded-full bg-[#EFF7F8]"
          >
            <div
              className="h-full rounded-full bg-[#20BAD1]"
              style={{ width: `${Math.max(3, b.share * 100)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

function daysLabel(today: string, deadline: string): string {
  const left = daysBetween(today, deadline);
  if (left === 0) return 'closes today';
  if (left === 1) return '1 day left';
  return `${left} days left`;
}

function GrantCard({ grant, today }: { grant: Grant; today: string }) {
  const urgent =
    !grant.rolling && grant.deadline !== null && daysBetween(today, grant.deadline) <= 30;
  return (
    <article
      aria-labelledby={`${grant.id}-title`}
      className="flex h-full flex-col rounded-2xl border border-[var(--bb-border)] bg-white p-5"
    >
      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
        <span className="rounded-md bg-[#EFF7F8] px-2 py-1 text-[#071422]">
          {grant.funderLevel === 'federal' ? 'Federal' : 'State'}
        </span>
        <span className="rounded-md bg-[#EFF7F8] px-2 py-1 text-[#071422]">{grant.instrument}</span>
        {grant.status === 'forecast' && (
          <span className="rounded-md border border-[#071422] px-2 py-1 text-[#071422]">
            Forecast
          </span>
        )}
        {urgent && (
          <span className="rounded-md bg-[#E8D833] px-2 py-1 text-[#071422]">Closing soon</span>
        )}
      </div>
      <h3 id={`${grant.id}-title`} className="mt-3 text-base font-bold leading-snug">
        {grant.title}
      </h3>
      <p className="mt-2 text-sm text-[var(--bb-muted)]">{grant.funder}</p>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="font-semibold text-[var(--bb-muted)]">Amount</dt>
          <dd className="font-semibold">{grant.amountText}</dd>
        </div>
        <div>
          <dt className="font-semibold text-[var(--bb-muted)]">Deadline</dt>
          <dd className="font-semibold">
            {grant.deadline
              ? `${formatDate(grant.deadline)} (${daysLabel(today, grant.deadline)})`
              : grant.deadlineText || 'Rolling or no closing date'}
          </dd>
        </div>
        <div className="col-span-2">
          <dt className="font-semibold text-[var(--bb-muted)]">Location</dt>
          <dd>{grant.location}</dd>
        </div>
      </dl>
      {grant.categories.length > 0 && (
        <ul className="mt-4 flex flex-wrap gap-2" aria-label="Categories">
          {grant.categories.slice(0, 3).map((c) => (
            <li
              key={c}
              className="rounded-full border border-[var(--bb-border)] px-2.5 py-1 text-xs font-semibold"
            >
              {c}
            </li>
          ))}
        </ul>
      )}
      <details className="mt-4 rounded-lg bg-[#EFF7F8] p-3 text-sm">
        <summary className="cursor-pointer font-semibold">Who can apply</summary>
        {grant.eligibleApplicants?.length ? (
          <div className="mt-2">
            <p className="font-semibold">Eligible applicant categories on the source</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 leading-relaxed">
              {grant.eligibleApplicants.map((type) => <li key={type}>{type}</li>)}
            </ul>
          </div>
        ) : (
          <p className="mt-2 leading-relaxed">
            The source applicant list is not stored in this copy. Check the official listing for
            the full list.
          </p>
        )}
        {grant.eligibility && (
          <div className="mt-3 leading-relaxed">
            <p className="font-semibold">Additional eligibility information from the source</p>
            <p>{grant.eligibility}</p>
          </div>
        )}
        <p className="mt-3 leading-relaxed">Confirm all eligibility requirements on the official listing.</p>
      </details>
      <div className="mt-auto flex flex-col gap-2 pt-5 sm:flex-row sm:items-center sm:justify-between">
        <span className="text-xs text-[var(--bb-muted)]">
          Source: {grant.source === 'grants-gov' ? 'Grants.gov' : 'California Grants Portal'}
        </span>
        <a
          href={grant.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#20BAD1] px-4 text-sm font-semibold text-[#071422] hover:bg-[#1A9BAE]"
        >
          View official listing <span className="sr-only">(opens in a new tab)</span>
        </a>
      </div>
    </article>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-7 w-12 shrink-0 rounded-full border-2 border-[#071422] transition-colors ${
          checked ? 'bg-[#20BAD1]' : 'bg-white'
        }`}
      >
        <span
          aria-hidden="true"
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-[#071422] transition-all ${checked ? 'left-6' : 'left-1'}`}
        />
      </button>
      <div>
        <label htmlFor={id} className="text-sm font-semibold">
          {label}: {checked ? 'on' : 'off'}
        </label>
        <p className="text-sm text-[var(--bb-muted)]">{description}</p>
      </div>
    </div>
  );
}

function Loading() {
  return (
    <p role="status" className="rounded-xl border border-[var(--bb-border)] bg-white p-6 text-sm">
      Loading grant listings.
    </p>
  );
}
