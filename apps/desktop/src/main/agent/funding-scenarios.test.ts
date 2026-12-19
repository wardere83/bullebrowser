// The 400 funding scenarios, run through the desktop's own save path and
// library storage. Thresholds are enforced per platform (benchmarks/scenarios).
import { expect, it, vi } from 'vitest';
import { SourceLedger, type GrantOpportunity } from '@bullebrowser/agent-core';
// @ts-expect-error the scenario runner is plain JS shared by both apps
import { runScenarios } from '../../../../../benchmarks/scenarios/runner.mjs';

const db = vi.hoisted(() => ({ entries: [] as GrantOpportunity[] }));
vi.mock('../storage/store.js', () => ({
  createStore: () => ({
    get: () => structuredClone(db.entries),
    set: (_key: string, value: GrantOpportunity[]) => { db.entries = structuredClone(value); },
  }),
}));
const { savedGrants } = await import('../storage/grants.js');
const { desktopGrantTools } = await import('./grant-saver.js');

interface Scenario { today: string; sources?: Array<{ url: string; title?: string; text: string }>; organization?: never }

it('meets every funding threshold on desktop', async () => {
  const report = await runScenarios('desktop', (scenario: Scenario) => {
    db.entries = [];
    const ledger = new SourceLedger();
    for (const source of scenario.sources ?? []) ledger.add(source);
    const [tool] = desktopGrantTools({
      sources: () => ledger.sources,
      list: () => savedGrants.list(),
      save: (grant) => savedGrants.save(grant),
      organization: () => scenario.organization,
      now: () => new Date(`${scenario.today}T12:00:00Z`),
    });
    return { tool, list: () => savedGrants.list() };
  });
  const failed = report.results.filter((result: { pass: boolean }) => !result.pass);
  expect(report.scenarios).toBe(400);
  expect(failed.map((result: { id: string; mismatches: string[] }) => `${result.id}: ${result.mismatches.join('; ')}`)).toEqual([]);
  expect(report.failures).toEqual([]);
}, 60_000);
