import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MODEL,
  GRANT_RESULTS_INSTRUCTION,
  grantTools,
  runAgent,
  SAVE_GRANT_TOOL,
  type GrantOpportunity,
} from '@bullebrowser/agent-core';
import { nativeModelFetch } from './transport';
import type { NativeMobile } from './native';
import { MobileRuntime } from './runtime';

function sse(events: Record<string, unknown>[]) {
  return events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
}
function turn(content: Record<string, unknown>[], stop: string) {
  const events: Record<string, unknown>[] = [
    {
      type: 'message_start',
      message: {
        id: `msg_${stop}`,
        type: 'message',
        role: 'assistant',
        model: DEFAULT_MODEL,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 5, output_tokens: 1 },
      },
    },
  ];
  content.forEach((block, index) => {
    if (block.type === 'tool_use') {
      events.push({ type: 'content_block_start', index, content_block: { ...block, input: {} } });
      events.push({
        type: 'content_block_delta',
        index,
        delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) },
      });
    } else {
      events.push({
        type: 'content_block_start',
        index,
        content_block: { type: 'text', text: '' },
      });
      events.push({
        type: 'content_block_delta',
        index,
        delta: { type: 'text_delta', text: block.text },
      });
    }
    events.push({ type: 'content_block_stop', index });
  });
  events.push({ type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 6 } });
  events.push({ type: 'message_stop' });
  return { status: 200, body: sse(events), headers: { 'content-type': 'text/event-stream' } };
}

describe('grant results through the real agent loop and native transport', () => {
  it('saves a grant the model reports, with every stated detail, then finishes', async () => {
    const replies = [
      turn(
        [
          {
            type: 'tool_use',
            id: 'toolu_1',
            name: SAVE_GRANT_TOOL,
            input: {
              funder: 'Seattle Foundation',
              program: 'Youth Opportunity Fund',
              website: 'https://www.seattlefoundation.org/youth',
              eligibility: 'King County nonprofits serving youth.',
              amount: '$25,000–$75,000',
              deadline: 'March 15, 2027',
            },
          },
        ],
        'tool_use',
      ),
      turn([{ type: 'text', text: 'I saved 1 grant to your Grants list.' }], 'end_turn'),
    ];
    const requestModel = vi.fn(async () => replies.shift()!);
    const native = { requestModel, cancelModel: vi.fn() } as unknown as NativeMobile;
    const saved: GrantOpportunity[] = [];
    const signal = new AbortController().signal;
    const result = await runAgent({
      model: DEFAULT_MODEL,
      apiKey: 'native-vault-managed',
      modelFetch: nativeModelFetch(native, () => true, { route: 'included' }),
      history: [],
      systemPrompt: GRANT_RESULTS_INSTRUCTION,
      userMessage: 'Save the grant you already verified.',
      pageContext: false,
      strategyPanel: false,
      extraTools: grantTools({ save: (grant) => void saved.push(grant) }),
      context: {
        activeTabId: '',
        signal,
        runtime: new MobileRuntime(
          native,
          async () => false,
          signal,
          async () => {},
        ),
      },
      onStep: () => {},
    });
    expect(result).toContain('Grants list');
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      funder: 'Seattle Foundation',
      website: 'https://www.seattlefoundation.org/youth',
      amount: '$25,000–$75,000',
      howToApply: 'Not stated on the source page',
    });
    const firstRequest = JSON.parse(
      (requestModel.mock.calls[0] as unknown as [{ body: string }])[0].body,
    ) as { tools: { name: string }[] };
    expect(firstRequest.tools.map((tool) => tool.name)).toContain(SAVE_GRANT_TOOL);
  });
});
