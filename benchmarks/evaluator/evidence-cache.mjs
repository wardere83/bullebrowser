import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { SCORER_REVISION, datasetHash } from './score.mjs';

/**
 * Identifies what a live result depends on. A passing task is reused only when
 * every part matches: exact commit, platform, provider, model, dataset and
 * scoring rules. Failed tasks are never reused, so a rerun pays only for them.
 */
export function evidenceKey({ revision, platform, provider, model, dataset }) {
  if (!/^[a-f0-9]{40}$/.test(revision ?? '')) throw new Error('Evidence reuse needs the exact 40-character revision.');
  return createHash('sha256').update(JSON.stringify({ revision, platform, provider, model, dataset: datasetHash(dataset), scorer: SCORER_REVISION })).digest('hex');
}

/** Passing records from an earlier run with the identical key, by task id. */
export function reusableResults(file, key) {
  const reusable = new Map();
  if (!file || !existsSync(file)) return reusable;
  for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    if (record.evidenceKey === key && record.executed === true && record.success === true) reusable.set(record.id, record);
    else if (record.evidenceKey === key && record.success !== true) reusable.delete(record.id);
  }
  return reusable;
}
