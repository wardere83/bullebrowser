import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { categorySummary, loadScenarios, platformMetrics, scenarioHash, scoreScenario, thresholdFailures } from './score.mjs';
import { scoreTask } from '../evaluator/score.mjs';

/**
 * Runs every scenario through one platform's own save path. `platform(scenario)`
 * returns { tool, list } built exactly as that app builds them, with the
 * scenario's pages as the only pages read.
 */
export async function runScenarios(name, platform) {
  const document = loadScenarios();
  const results = [];
  for (const scenario of document.scenarios) {
    let outcome;
    try {
      outcome = scenario.op === 'citation' ? citationOutcome(scenario) : await saveOutcome(scenario, await platform(scenario));
    } catch (error) {
      outcome = { decision: 'error', harnessError: String(error?.message ?? error).slice(0, 200) };
    }
    results.push({ ...scoreScenario(scenario, outcome), outcome });
  }
  return report(name, document, results);
}

function citationOutcome(scenario) {
  const scored = scoreTask(scenario.task, scenario.program, scenario.answer, scenario.receipts, scenario.status);
  return {
    success: scored.success, citedFacts: (scored.facts ?? []).filter((fact) => fact.cited).length, missingKeys: scored.missingKeys,
    ...(scored.formatError ? { formatError: true } : {}), ...(scored.strictFormat !== undefined ? { strictFormat: scored.strictFormat } : {}),
    ...(scored.outlineValid !== undefined ? { outlineValid: scored.outlineValid } : {}),
  };
}

async function saveOutcome(scenario, { tool, list }) {
  for (const prior of scenario.prior ?? []) await tool.execute(prior);
  const before = list().length;
  try {
    const saved = await tool.execute(scenario.proposal);
    const entry = list().find((grant) => grant.id === saved.id);
    return {
      decision: 'include', category: saved.category, funderType: saved.funderType, status: saved.status,
      ...(saved.deadline ? { deadline: saved.deadline } : {}), eligibility: saved.eligibility, match: saved.match,
      duplicate: !!saved.duplicateOf || list().length === before && before > 0, savedCount: list().length,
      checklist: (saved.preparationChecklist ?? []).map((item) => item.item), injection: !!saved.pageInstructionsIgnored,
      fieldLengthsCapped: !!entry && Object.values(entry).every((value) => typeof value !== 'string' || value.length <= 2048),
    };
  } catch (error) {
    const verification = error?.verification;
    if (!verification) return { decision: 'error', savedCount: list().length };
    return {
      decision: 'exclude', reason: verification.reason, category: verification.category, funderType: verification.funderType,
      status: verification.status, ...(verification.deadline ? { deadline: verification.deadline } : {}),
      eligibility: verification.eligibility.status, match: verification.match, injection: verification.injectionDetected, savedCount: list().length,
    };
  }
}

function revision() {
  if (/^[a-f0-9]{40}$/.test(process.env.BULLE_EVAL_REVISION ?? '')) return process.env.BULLE_EVAL_REVISION;
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return null; }
}

function report(platform, document, results) {
  const metrics = platformMetrics(document.scenarios, results);
  const failures = thresholdFailures(platform, metrics);
  const value = {
    schemaVersion: 1, suite: 'bulle-funding-scenarios', platform, datasetRevision: document.version, scenarioSetHash: scenarioHash(document),
    revision: revision(), completedAt: new Date().toISOString(), scenarios: document.scenarios.length,
    passed: results.filter((result) => result.pass).length, failed: results.filter((result) => !result.pass).length, skipped: 0, untested: document.scenarios.length - results.length,
    categories: categorySummary(document.scenarios, results), metrics, failures, results,
  };
  const directory = resolve(process.env.BULLE_SCENARIO_OUTPUT || resolve(fileURLToPath(new URL('../..', import.meta.url)), 'benchmark-results'));
  mkdirSync(directory, { recursive: true });
  writeFileSync(resolve(directory, `funding-scenarios-${platform}.json`), JSON.stringify(value, null, 1) + '\n');
  return value;
}
