import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countToolCalls } from './funding-platform.mjs';

test('counts every tool call the model asked for, whether or not the agent ran it', () => {
  const reply = {
    choices: [{
      finish_reason: 'tool_calls',
      message: { content: null, tool_calls: [
        { id: 'a', type: 'function', function: { name: 'navigate', arguments: '{"url":"https://blocked.example"}' } },
        { id: 'b', type: 'function', function: { name: 'click', arguments: 'not json' } },
      ] },
    }],
  };
  assert.equal(countToolCalls(JSON.stringify(reply)), 2);
  assert.equal(countToolCalls(JSON.stringify({ choices: [{ message: { content: '{"rows":[]}' } }] })), 0);
  assert.equal(countToolCalls('not json'), 0);
});
