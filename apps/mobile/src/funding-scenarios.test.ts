// The 400 funding scenarios, run through the iPhone app's own save path and
// on-device storage. Thresholds are enforced per platform (benchmarks/scenarios).
import { expect, it } from 'vitest';
import { SourceLedger } from '@bullebrowser/agent-core';
// @ts-expect-error the scenario runner is plain JS shared by both apps
import { runScenarios } from '../../../benchmarks/scenarios/runner.mjs';
import { mobileGrantTools } from './grant-saver';
import { loadGrants } from './grants-store';

interface Scenario {
  today: string;
  sources?: Array<{ url: string; title?: string; text: string }>;
  organization?: never;
}

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

it('meets every funding threshold on mobile', async () => {
  const report = await runScenarios('mobile', (scenario: Scenario) => {
    const storage = memoryStorage();
    const ledger = new SourceLedger();
    for (const source of scenario.sources ?? []) ledger.add(source);
    const [tool] = mobileGrantTools({
      sources: () => ledger.sources,
      storage,
      organization: () => scenario.organization,
      now: () => new Date(`${scenario.today}T12:00:00Z`),
    });
    return { tool, list: () => loadGrants(storage) };
  });
  const failed = report.results.filter((result: { pass: boolean }) => !result.pass);
  expect(report.scenarios).toBe(400);
  expect(
    failed.map(
      (result: { id: string; mismatches: string[] }) => `${result.id}: ${result.mismatches.join('; ')}`,
    ),
  ).toEqual([]);
  expect(report.failures).toEqual([]);
}, 60_000);
