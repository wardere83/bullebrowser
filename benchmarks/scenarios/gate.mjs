// Release gate for funding discovery. Reads each platform's scenario report and,
// when given, each platform's live regression report (the eight evaluator
// tasks), then checks every mandatory threshold per platform and the
// consistency between platforms. Exits nonzero on any failure.
//   node benchmarks/scenarios/gate.mjs --desktop D.json --mobile M.json
//        [--desktop-live funding-report.json --mobile-live mobile-funding-report.json]
//        [--require-live] [--revision SHA] [--output gate.json]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { THRESHOLDS, consistency, loadScenarios, platformMetrics, scenarioHash, thresholdFailures } from './score.mjs';

const read = (file) => (file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined);

export function fundingGate({ desktop, mobile, desktopLive, mobileLive, requireLive = false, revision }) {
  const document = loadScenarios();
  const hash = scenarioHash(document);
  const failures = [];
  const platforms = {};
  for (const [name, report, live] of [['desktop', desktop, desktopLive], ['mobile', mobile, mobileLive]]) {
    if (!report) { failures.push(`${name}: scenario report is missing.`); continue; }
    if (report.scenarioSetHash !== hash || report.scenarios !== document.scenarios.length) failures.push(`${name}: scenario report was measured on a different scenario set.`);
    if (revision && report.revision !== revision) failures.push(`${name}: scenario report is for ${report.revision}, not ${revision}.`);
    if (requireLive && !live) failures.push(`${name}: live regression evidence (eight evaluator tasks) is required.`);
    if (live) {
      if (live.status !== 'measured' || live.expectedTasks !== 8 || live.tasks !== 8) failures.push(`${name}: live regression evidence must be a complete measured run of the eight tasks.`);
      if (revision && live.revision !== revision) failures.push(`${name}: live regression evidence is for ${live.revision}, not ${revision}.`);
      for (const failure of live.validation?.failures ?? []) failures.push(`${name} live: ${failure}`);
    }
    const metrics = platformMetrics(document.scenarios, report.results, live);
    failures.push(...thresholdFailures(name, metrics));
    platforms[name] = { revision: report.revision, passed: report.passed, failed: report.failed, skipped: report.skipped ?? 0, untested: report.untested ?? 0, categories: report.categories, metrics, live: live ? { status: live.status, successRate: live.successRate, citationAccuracy: live.citationAccuracy, provider: live.provider ?? null } : null };
  }
  let agreement = null;
  if (desktop && mobile) {
    agreement = consistency(desktop, mobile);
    if (agreement.rate === null || agreement.rate < THRESHOLDS.consistency.minimum) failures.push(`Mobile/desktop consistency ${(agreement.rate * 100).toFixed(2)}% is below ${THRESHOLDS.consistency.minimum * 100}% (differs on ${agreement.differing.slice(0, 10).join(', ')}).`);
  }
  return { schemaVersion: 1, suite: 'bulle-funding-release-gate', scenarioSetHash: hash, revision: revision ?? null, checkedAt: new Date().toISOString(), liveIncluded: !!(desktopLive || mobileLive), platforms, consistency: agreement, passed: failures.length === 0, failures };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const option = (name) => { const index = args.indexOf(`--${name}`); return index >= 0 ? args[index + 1] : undefined; };
  const result = fundingGate({
    desktop: read(option('desktop')), mobile: read(option('mobile')),
    desktopLive: read(option('desktop-live')), mobileLive: read(option('mobile-live')),
    requireLive: args.includes('--require-live'), revision: option('revision'),
  });
  if (option('output')) writeFileSync(option('output'), JSON.stringify(result, null, 1) + '\n');
  for (const [name, platform] of Object.entries(result.platforms)) {
    console.log(`${name}: ${platform.passed} passed, ${platform.failed} failed, ${platform.skipped} skipped, ${platform.untested} untested`);
    for (const metric of Object.values(platform.metrics)) console.log(`  ${metric.label}: ${metric.passed}/${metric.total} (${metric.rate === null ? 'n/a' : (metric.rate * 100).toFixed(2) + '%'}; minimum ${metric.minimum * 100}%)`);
  }
  if (result.consistency) console.log(`Mobile/desktop consistency: ${((result.consistency.rate ?? 0) * 100).toFixed(2)}% of ${result.consistency.total}`);
  if (result.passed) console.log('All funding release thresholds passed.');
  else { for (const failure of result.failures) console.error(failure); process.exitCode = 1; }
}
