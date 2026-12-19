import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const THRESHOLDS = JSON.parse(readFileSync(new URL('./thresholds.json', import.meta.url), 'utf8'));
export const loadScenarios = () => JSON.parse(readFileSync(new URL('./funding-scenarios.json', import.meta.url), 'utf8'));
export const scenarioHash = (document) => createHash('sha256').update(JSON.stringify(document)).digest('hex');

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Compares only what the scenario expects; every expected field must match. */
export function scoreScenario(scenario, outcome) {
  const mismatches = [];
  for (const [key, expected] of Object.entries(scenario.expect)) {
    if (key === 'checklistIncludes') {
      for (const item of expected) if (!(outcome.checklist ?? []).includes(item)) mismatches.push(`checklist lacks "${item}"`);
    } else if (key === 'checklistExcludes') {
      for (const item of expected) if ((outcome.checklist ?? []).some((entry) => entry.startsWith(item))) mismatches.push(`checklist wrongly has "${item}"`);
    } else if (!same(outcome[key], expected)) mismatches.push(`${key}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(outcome[key])}`);
  }
  return { id: scenario.id, category: scenario.category, pass: mismatches.length === 0, mismatches };
}

function inMetric(metric, scenario) {
  return metric.categories.includes(scenario.category) || (metric.tags ?? []).some((tag) => (scenario.tags ?? []).includes(tag));
}

/**
 * Metric rates for one platform. Live regression tasks, when their report is
 * given, are counted in the metric they test; a missing live task counts as a failure.
 */
export function platformMetrics(scenarios, results, live) {
  const byId = new Map(results.map((result) => [result.id, result]));
  const metrics = {};
  for (const [key, metric] of Object.entries(THRESHOLDS.metrics)) {
    const offline = scenarios.filter((scenario) => inMetric(metric, scenario));
    const passed = offline.filter((scenario) => byId.get(scenario.id)?.pass === true).length;
    let total = offline.length;
    let ok = passed;
    const liveTasks = live ? metric.liveTasks ?? [] : [];
    for (const id of liveTasks) {
      total += 1;
      const task = live.results?.find((result) => result.id === id);
      const cited = !metric.liveFactCitation || (task?.facts ?? []).every((fact) => fact.cited);
      if (task?.executed === true && task.success === true && cited) ok += 1;
    }
    metrics[key] = { label: metric.label, minimum: metric.minimum, passed: ok, total, rate: total ? ok / total : null, offline: { passed, total: offline.length }, ...(live ? { live: liveTasks.length } : {}) };
  }
  return metrics;
}

export function categorySummary(scenarios, results) {
  const byId = new Map(results.map((result) => [result.id, result]));
  const summary = {};
  for (const scenario of scenarios) {
    const entry = summary[scenario.category] ??= { passed: 0, failed: 0, untested: 0 };
    const result = byId.get(scenario.id);
    if (!result) entry.untested += 1;
    else if (result.pass) entry.passed += 1;
    else entry.failed += 1;
  }
  return summary;
}

export function thresholdFailures(platform, metrics) {
  return Object.values(metrics).filter((metric) => metric.rate === null || metric.rate < metric.minimum)
    .map((metric) => `${platform}: ${metric.label} ${metric.rate === null ? 'not measured' : `${(metric.rate * 100).toFixed(2)}%`} is below ${(metric.minimum * 100).toFixed(0)}% (${metric.passed}/${metric.total}).`);
}

/** Share of scenarios where both platforms reached the same outcome. */
export function consistency(desktop, mobile) {
  const other = new Map(mobile.results.map((result) => [result.id, result]));
  const differing = desktop.results.filter((result) => !other.has(result.id) || !same(result.outcome, other.get(result.id).outcome)).map((result) => result.id);
  const total = Math.max(desktop.results.length, mobile.results.length);
  return { rate: total ? (total - differing.length) / total : null, total, differing };
}
