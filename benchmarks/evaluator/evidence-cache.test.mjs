import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evidenceKey, reusableResults } from './evidence-cache.mjs';

const dataset = { version: 'v', tasks: [{ id: 'a' }, { id: 'b' }], programs: [] };
const base = { revision: 'a'.repeat(40), platform: 'desktop', provider: 'openai', model: 'gpt-4o', dataset };

test('keys change with any revision, platform, provider, model or dataset change', () => {
  const key = evidenceKey(base);
  for (const change of [{ revision: 'b'.repeat(40) }, { platform: 'mobile' }, { provider: 'anthropic' }, { model: 'gpt-4o-mini' }, { dataset: { ...dataset, version: 'w' } }]) {
    assert.notEqual(evidenceKey({ ...base, ...change }), key);
  }
  assert.throws(() => evidenceKey({ ...base, revision: 'main' }), /exact/);
});

test('only passing, executed results with the same key are reused; a later failure revokes reuse', () => {
  const key = evidenceKey(base);
  const file = join(mkdtempSync(join(tmpdir(), 'cache-')), 'results.jsonl');
  writeFileSync(file, [
    { id: 'a', evidenceKey: key, executed: true, success: true },
    { id: 'b', evidenceKey: key, executed: true, success: false },
    { id: 'c', evidenceKey: 'other', executed: true, success: true },
    { id: 'd', evidenceKey: key, executed: true, success: true, cached: true },
    { id: 'e', evidenceKey: key, executed: true, success: true },
    { id: 'e', evidenceKey: key, executed: true, success: false },
  ].map((record) => JSON.stringify(record)).join('\n') + '\nnot json\n');
  assert.deepEqual([...reusableResults(file, key).keys()], ['a', 'd']);
  assert.equal(reusableResults(join(tmpdir(), 'missing.jsonl'), key).size, 0);
});
