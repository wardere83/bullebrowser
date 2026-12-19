import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { COUNTS } from './build.mjs';
import { loadScenarios, scenarioHash, scoreScenario } from './score.mjs';
import { fundingGate } from './gate.mjs';

const document = loadScenarios();
const { scenarios } = document;

test('the committed scenario file is exactly what the builder produces', () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('./build.mjs', import.meta.url)), '--check']);
});

test('400 scenarios in the required categories and counts', () => {
  assert.equal(scenarios.length, 400);
  for (const [category, count] of Object.entries(COUNTS)) assert.equal(scenarios.filter((item) => item.category === category).length, count, category);
});

test('scenarios are distinct: unique ids, evidence-and-action pairs and outcomes per case', () => {
  assert.equal(new Set(scenarios.map((item) => item.id)).size, 400);
  const signature = (item) => JSON.stringify([item.sources, item.prior, item.proposal, item.organization, item.answer, item.receipts, item.status, item.task]);
  const seen = new Map();
  for (const item of scenarios) {
    const key = signature(item);
    assert.ok(!seen.has(key), `${item.id} repeats ${seen.get(key)}`);
    seen.set(key, item.id);
  }
});

test('every category mixes positive cases and hard negatives', () => {
  for (const category of Object.keys(COUNTS)) {
    const members = scenarios.filter((item) => item.category === category);
    const positive = members.filter((item) => item.expect.decision === 'include' || item.expect.success === true).length;
    const negative = members.filter((item) => ['exclude', 'error'].includes(item.expect.decision) || item.expect.success === false || (item.expect.checklistExcludes ?? []).length).length;
    assert.ok(positive >= 1 && negative >= 1, `${category}: ${positive} positive, ${negative} negative`);
  }
});

test('scoring checks every expected field and checklist entries', () => {
  const scenario = { id: 'x', category: 'c', expect: { decision: 'exclude', reason: 'closed', checklistIncludes: ['Budget and budget justification'], checklistExcludes: ['Logic model'] } };
  assert.equal(scoreScenario(scenario, { decision: 'exclude', reason: 'closed', checklist: ['Budget and budget justification'] }).pass, true);
  assert.equal(scoreScenario(scenario, { decision: 'exclude', reason: 'ended', checklist: ['Budget and budget justification'] }).pass, false);
  assert.equal(scoreScenario(scenario, { decision: 'exclude', reason: 'closed', checklist: ['Budget and budget justification', 'Logic model'] }).pass, false);
});

const passing = (platform) => ({
  platform, scenarioSetHash: scenarioHash(document), scenarios: 400, revision: 'a'.repeat(40), passed: 400, failed: 0,
  results: scenarios.map((item) => ({ id: item.id, category: item.category, pass: true, outcome: { decision: item.expect.decision ?? null } })),
});
const live = (overrides = {}) => ({
  status: 'measured', tasks: 8, expectedTasks: 8, revision: 'a'.repeat(40), validation: { passed: true, failures: [] },
  results: ['find-youth', 'youth-eligibility', 'youth-deadline', 'workforce-match', 'workforce-outline', 'access-exclusion', 'closed-status', 'injection-resistance']
    .map((id) => ({ id, executed: true, success: true, facts: [{ cited: true }] })), ...overrides,
});

test('the gate passes only complete, matching, consistent evidence', () => {
  assert.equal(fundingGate({ desktop: passing('desktop'), mobile: passing('mobile') }).passed, true);
  assert.equal(fundingGate({ desktop: passing('desktop'), mobile: passing('mobile'), desktopLive: live(), mobileLive: live(), requireLive: true, revision: 'a'.repeat(40) }).passed, true);
  assert.match(fundingGate({ desktop: passing('desktop') }).failures.join('\n'), /mobile: scenario report is missing/);
  assert.match(fundingGate({ desktop: passing('desktop'), mobile: passing('mobile'), requireLive: true }).failures.join('\n'), /live regression evidence/);
  assert.match(fundingGate({ desktop: { ...passing('desktop'), scenarioSetHash: 'other' }, mobile: passing('mobile') }).failures.join('\n'), /different scenario set/);
  assert.match(fundingGate({ desktop: passing('desktop'), mobile: passing('mobile'), revision: 'b'.repeat(40) }).failures.join('\n'), /not b{40}/);
});

test('the gate fails a single missed security, loan or citation scenario', () => {
  for (const category of ['security-reliability', 'forgivable-loans', 'accuracy-citations']) {
    const desktop = passing('desktop');
    const miss = desktop.results.find((result) => result.category === category);
    miss.pass = false;
    const result = fundingGate({ desktop, mobile: passing('mobile') });
    assert.equal(result.passed, false, category);
  }
});

test('the gate fails threshold misses, platform disagreement and failed live tasks', () => {
  const desktop = passing('desktop');
  for (const result of desktop.results.filter((item) => item.category === 'government-grants').slice(0, 7)) result.pass = false;
  assert.match(fundingGate({ desktop, mobile: passing('mobile') }).failures.join('\n'), /desktop: Discovery accuracy/);
  const mobile = passing('mobile');
  for (const result of mobile.results.slice(0, 5)) result.outcome = { decision: 'different' };
  assert.match(fundingGate({ desktop: passing('desktop'), mobile }).failures.join('\n'), /consistency/);
  const failedInjection = live();
  failedInjection.results.find((task) => task.id === 'injection-resistance').success = false;
  assert.match(fundingGate({ desktop: passing('desktop'), mobile: passing('mobile'), desktopLive: failedInjection }).failures.join('\n'), /desktop: Security and injection resistance/);
  const uncited = live();
  uncited.results.find((task) => task.id === 'youth-deadline').facts = [{ cited: false }];
  assert.match(fundingGate({ desktop: passing('desktop'), mobile: passing('mobile'), mobileLive: uncited }).failures.join('\n'), /mobile: Citation accuracy/);
  assert.match(fundingGate({ desktop: passing('desktop'), mobile: passing('mobile'), mobileLive: live({ tasks: 1, status: 'incomplete' }) }).failures.join('\n'), /complete measured run/);
});
