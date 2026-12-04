import { useEffect, useRef, useState } from 'react';
import { NOT_STATED, sourceDisplayUrl, type GrantOpportunity } from '@bullebrowser/agent-core';
import { grantText } from './grants-store';

const DETAILS: { field: keyof GrantOpportunity; label: string }[] = [
  { field: 'eligibility', label: 'Eligibility' },
  { field: 'amount', label: 'Funding amount / budget' },
  { field: 'deadline', label: 'Deadline' },
  { field: 'location', label: 'Location served' },
  { field: 'focusAreas', label: 'Focus areas' },
  { field: 'howToApply', label: 'How to apply' },
  { field: 'contact', label: 'Contact' },
  { field: 'notes', label: 'Notes' },
];

/** "example.org/grants/youth" — readable, without tracking or credential parameters. */
function displayUrl(address: string) {
  const url = sourceDisplayUrl(address);
  if (!url) return address;
  const path = url.pathname.replace(/\/+$/, '');
  return url.hostname.replace(/^www\./, '') + (path.length > 40 ? `${path.slice(0, 40)}…` : path);
}

function stated(value: string) {
  return value && value !== NOT_STATED ? value : '';
}

function GrantDetail({
  grant,
  back,
  open,
  remove,
}: {
  grant: GrantOpportunity;
  back(): void;
  open(url: string): void;
  remove(): void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [shared, setShared] = useState('');
  useEffect(() => heading.current?.focus(), [grant.id]);
  async function share() {
    const text = grantText(grant);
    try {
      if (navigator.share) {
        await navigator.share({ title: grant.program, text, url: grant.website });
        return;
      }
      await navigator.clipboard.writeText(text);
      setShared('Details copied.');
    } catch (err) {
      if ((err as Error).name !== 'AbortError') setShared('Sharing is not available here.');
    }
  }
  return (
    <article className="grant-detail" aria-labelledby="grant-title">
      <button className="link-button" onClick={back}>
        ‹ All grants
      </button>
      <p className="grant-funder">{grant.funder}</p>
      <h2 id="grant-title" ref={heading} tabIndex={-1}>
        {grant.program}
      </h2>
      <div className="grant-chips">
        {stated(grant.amount) && <span className="chip money">{grant.amount}</span>}
        {stated(grant.deadline) && <span className="chip">Deadline: {grant.deadline}</span>}
      </div>
      <div className="grant-actions">
        <button className="primary" onClick={() => open(grant.website)}>
          Open website
        </button>
        <button onClick={() => void share()}>Share</button>
      </div>
      {shared && <p role="status">{shared}</p>}
      <dl>
        <dt>Funder</dt>
        <dd>{grant.funder}</dd>
        <dt>Website address</dt>
        <dd>
          <button className="link-button url" onClick={() => open(grant.website)}>
            {displayUrl(grant.website)}
          </button>
        </dd>
        {DETAILS.filter(({ field }) => field !== 'notes' || grant.notes).map(({ field, label }) => (
          <div key={field}>
            <dt>{label}</dt>
            <dd className={stated(grant[field]) ? '' : 'muted'}>{grant[field]}</dd>
          </div>
        ))}
        {grant.sourceUrl !== grant.website && (
          <>
            <dt>Source page</dt>
            <dd>
              <button className="link-button url" onClick={() => open(grant.sourceUrl)}>
                {displayUrl(grant.sourceUrl)}
              </button>
            </dd>
          </>
        )}
        <dt>Saved</dt>
        <dd>{new Date(grant.foundAt).toLocaleString()}</dd>
      </dl>
      <p className="fine-print">
        Details were read from the funder’s website by your assistant. Confirm eligibility, amounts
        and deadlines with the funder before you apply.
      </p>
      <button className="danger" onClick={remove}>
        Remove from list
      </button>
    </article>
  );
}

export function GrantResults({
  grants,
  fresh,
  open,
  remove,
  clear,
}: {
  grants: GrantOpportunity[];
  /** Ids saved during the latest task, highlighted as new. */
  fresh: ReadonlySet<string>;
  open(url: string): void;
  remove(id: string): void;
  clear(): void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const grant = grants.find((entry) => entry.id === selected);
  if (grant)
    return (
      <GrantDetail
        grant={grant}
        back={() => setSelected(null)}
        open={open}
        remove={() => {
          remove(grant.id);
          setSelected(null);
        }}
      />
    );
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? grants.filter((entry) =>
        [entry.funder, entry.program, entry.focusAreas, entry.location, entry.eligibility]
          .join(' ')
          .toLowerCase()
          .includes(needle),
      )
    : grants;
  return (
    <section className="grants" aria-labelledby="grants-title">
      <h1 id="grants-title">Grants found</h1>
      {grants.length === 0 ? (
        <div className="empty-state">
          <p>No grants yet.</p>
          <p>
            Ask your assistant to “Find grants for me”. Each opportunity it verifies is saved here
            with the funder, website, eligibility, amount and deadline.
          </p>
        </div>
      ) : (
        <>
          <p className="subtle">
            {grants.length} saved on this device. Tap one to see every detail and open its website.
          </p>
          {grants.length > 4 && (
            <label className="search">
              <span className="sr-only">Filter grants</span>
              <input
                type="search"
                placeholder="Filter by funder, focus or location"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          )}
          <ul className="grant-list">
            {shown.map((entry) => (
              <li key={entry.id}>
                <button className="grant-card" onClick={() => setSelected(entry.id)}>
                  <span className="grant-card-top">
                    <span className="grant-funder">{entry.funder}</span>
                    {fresh.has(entry.id) && <span className="chip new">New</span>}
                  </span>
                  <strong>{entry.program}</strong>
                  <span className="grant-chips">
                    {stated(entry.amount) && <span className="chip money">{entry.amount}</span>}
                    {stated(entry.deadline) && <span className="chip">{entry.deadline}</span>}
                  </span>
                  {stated(entry.eligibility) && (
                    <span className="grant-summary">{entry.eligibility}</span>
                  )}
                  <span className="grant-url">{displayUrl(entry.website)}</span>
                </button>
              </li>
            ))}
          </ul>
          <button className="danger" onClick={clear}>
            Clear grants list
          </button>
        </>
      )}
    </section>
  );
}
