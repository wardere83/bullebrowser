import { useEffect, useState } from 'react';
import type { GrantOpportunity } from '@bullebrowser/agent-core';
import type { ConversationDetail } from '../../shared/ipc.js';
import { readFundingSources, SAVED_SOURCE_NOTE } from '../../shared/grant-sources.js';

const fieldLabels = {
  eligibility: 'Who can apply',
  amount: 'Grant award amount',
  deadline: 'Deadline',
  location: 'Location',
  focusAreas: 'Focus areas',
  howToApply: 'How to apply',
  contact: 'Contact',
  notes: 'Notes',
} as const;

const action = 'rounded-md border border-line px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:bg-surface-muted disabled:opacity-60';

export function GrantsLibrary({ conversation }: { conversation: ConversationDetail | null }) {
  const [open, setOpen] = useState(false);
  const [grants, setGrants] = useState<GrantOpportunity[] | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const bridge = window.bullebrowser;
  useEffect(() => {
    let active = true;
    let version = 0;
    const reload = async () => {
      const request = ++version;
      try {
        const entries = await bridge.grants.list();
        if (active && request === version) {
          setGrants(entries);
        }
      } catch {
        if (active && request === version) setProblem('Could not load saved grants.');
      }
    };
    const off = bridge.grants.onChanged(() => void reload());
    void reload();
    return () => { active = false; off(); };
  }, [bridge, revision]);

  async function change(operation: () => Promise<unknown>, failure: string) {
    setProblem('');
    setBusy(true);
    try {
      await operation();
      setRevision((value) => value + 1);
    } catch {
      setProblem(failure);
    } finally {
      setBusy(false);
    }
  }

  const knownUrls = new Set(grants?.flatMap((grant) => [grant.website, grant.sourceUrl]));
  const sources = open && grants && conversation
    ? readFundingSources((conversation.taskRuns ?? []).flatMap((run) => run.steps))
        .filter((entry) => !knownUrls.has(entry.url)).reverse()
    : [];

  return (
    <div className="mb-3">
      <button
        className={`${action} ${open ? 'border-primary/50 bg-primary/10' : ''}`}
        type="button"
        aria-expanded={open}
        aria-controls="desktop-grants"
        onClick={() => { setOpen(!open); if (!open) { setProblem(''); setRevision((value) => value + 1); } }}
      >
        Grants{grants?.length ? ` · ${grants.length}` : ''}
      </button>
      <section id="desktop-grants" aria-label="Saved grants" hidden={!open} className="mt-2 max-h-[40vh] space-y-3 overflow-y-auto rounded-lg border border-line p-3 text-sm">
        {problem && <p role="alert" className="text-ink-primary">{problem}</p>}
        {grants === null
          ? !problem && <p className="text-ink-secondary">Loading saved grants…</p>
          : <p className="text-xs text-ink-secondary">{grants.length
            ? `${grants.length} saved on this device. Open a grant for details.`
            : 'No saved grants yet. Search for funding to get started.'}</p>}
        {grants?.map((grant) => (
          <details key={grant.id} className="rounded-md border border-line p-2.5">
            <summary className="cursor-pointer break-words font-medium text-ink-primary">
              {grant.program}
              <span className="mt-0.5 block pl-4 text-xs font-normal text-ink-secondary">{grant.funder} · {grant.notes === SAVED_SOURCE_NOTE ? 'Source only' : grant.deadline}</span>
            </summary>
            {grant.notes === SAVED_SOURCE_NOTE ? <p className="my-3 text-xs text-ink-secondary">{grant.notes}</p> : <dl className="my-3 space-y-2 text-xs">
              {Object.entries(fieldLabels).map(([key, label]) => {
                const value = grant[key as keyof typeof fieldLabels];
                return value && <div key={key}><dt className="font-medium text-ink-primary">{label}</dt><dd className="break-words text-ink-secondary">{value}</dd></div>;
              })}
            </dl>}
            <div className="flex flex-wrap gap-2">
              <button type="button" className={action} disabled={busy} onClick={() => void change(
                () => bridge.tabs.create(grant.website), 'Could not open the program website.',
              )}>Open website</button>
              {grant.sourceUrl !== grant.website && <button type="button" className={action} disabled={busy} onClick={() => void change(
                () => bridge.tabs.create(grant.sourceUrl), 'Could not open the source.',
              )}>Open source</button>}
              <button type="button" className={action} disabled={busy} aria-label={`Remove ${grant.program}`} onClick={() => void change(
                () => bridge.grants.remove(grant.id), 'Could not remove this grant.',
              )}>Remove</button>
            </div>
          </details>
        ))}
        {sources.length > 0 && conversation && <div className="space-y-2">
          <h3 className="text-xs font-semibold text-ink-primary">Funding pages read in this chat</h3>
          <p className="text-xs text-ink-secondary">Save a source to review later. Its application status and eligibility have not been verified.</p>
          {sources.map((source) => <div key={source.url} className="flex items-start justify-between gap-2">
            <span className="min-w-0 break-words text-xs text-ink-primary">{source.title}</span>
            <button type="button" className={`${action} shrink-0`} disabled={busy} aria-label={`Save ${source.title}`} onClick={() => void change(
              () => bridge.grants.saveSource(conversation.id, source.url), 'Could not save this source.',
            )}>Save source</button>
          </div>)}
        </div>}
      </section>
    </div>
  );
}
