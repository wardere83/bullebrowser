import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MODEL,
  GRANT_RESULTS_INSTRUCTION,
  grantTools,
  normalizeGrantSourceUrl,
  runAgent,
  SAVE_GRANT_TOOL,
  sourceEvidenceMatches,
  type GrantOpportunity,
} from '@bullebrowser/agent-core';
import { nativeModelFetch } from './transport';
import type { NativeMobile } from './native';
import { MobileRuntime } from './runtime';
import { mobileSearchTool } from './search';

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
  it.each([true, false])('registers keyless search and respects browser permission (allowed: %s)', async (allowed) => {
    const source = 'https://tea.texas.gov/example-grant';
    const query = 'youth education grants Texas';
    const replies = [
      turn([{ type: 'tool_use', id: 'search_1', name: 'web_search', input: { query } }], 'tool_use'),
      ...(allowed
        ? [turn([{ type: 'tool_use', id: 'open_1', name: 'navigate', input: { url: source } }], 'tool_use'),
           turn([{ type: 'tool_use', id: 'read_1', name: 'read_page', input: {} }], 'tool_use')]
        : []),
      turn([{ type: 'text', text: allowed ? 'I read the source.' : 'Browser access was declined.' }], 'end_turn'),
    ];
    const requestModel = vi.fn(async (_input: { body: string }) => replies.shift()!);
    const tab = { id: 'tab', active: true, title: 'Google', url: 'https://www.google.com/' };
    const browser = vi.fn(async (input: { action: string; url?: string; script?: string }) => {
      if (input.action === 'list') return { tabs: [{ ...tab }] };
      if (input.action === 'navigate') {
        tab.url = input.url!;
        return { tab: { ...tab } };
      }
      if (input.action === 'evaluate') {
        return input.script?.includes('A search engine')
          ? { value: [{ text: 'Texas Education Agency', href: source }] }
          : { value: { text: tab.url === source ? 'Official Texas youth education grant details.' : 'Search results' } };
      }
      throw new Error('Unexpected browser action: ' + input.action);
    });
    const native = { requestModel, browser, cancelModel: vi.fn() } as unknown as NativeMobile;
    const signal = new AbortController().signal;
    const runtime = new MobileRuntime(native, async () => false, signal, async () => {});
    runtime.activeTabId = tab.id;
    const requestBrowseAccess = vi.fn(async () => allowed);
    await runAgent({
      model: DEFAULT_MODEL,
      apiKey: 'native-vault-managed',
      modelFetch: nativeModelFetch(native, () => true, { route: 'included' }),
      history: [],
      systemPrompt: GRANT_RESULTS_INSTRUCTION,
      userMessage: 'Find youth education grants in Texas.',
      pageContext: false,
      strategyPanel: false,
      extraTools: [mobileSearchTool(runtime, signal)],
      context: { activeTabId: tab.id, signal, runtime },
      requestBrowseAccess,
      onStep: () => {},
    });
    const [first, second, , fourth] = requestModel.mock.calls.map(([input]) => JSON.parse(input.body));
    expect(first.tools.map((tool: { name: string }) => tool.name)).toContain('web_search');
    expect(requestBrowseAccess).toHaveBeenCalledOnce();
    expect(JSON.stringify(second)).not.toContain('Unknown tool');
    if (allowed) {
      expect(JSON.stringify(second)).toContain(source);
      expect(JSON.stringify(fourth)).toContain('Official Texas youth education grant details');
      const navigations = browser.mock.calls.filter(([input]) => input.action === 'navigate');
      expect(navigations.map(([input]) => new URL(input.url!).pathname)).toEqual(['/do/search', '/example-grant']);
      expect(new URL(navigations[0]![0].url!).searchParams.get('q')).toContain(query);
    } else {
      expect(JSON.stringify(second)).toContain('USER_DECLINED');
      expect(browser).not.toHaveBeenCalled();
    }
  });

  it('saves a grant the model reports, with every stated detail, then finishes', async () => {
    const source = 'https://www.seattlefoundation.org/youth';
    const sourceEvidence = 'Youth Opportunity Fund is a grant. King County nonprofits serving youth. Grant award: $25,000–$75,000. Deadline: March 15, 2027.';
    const replies = [
      turn([{ type: 'tool_use', id: 'navigate_1', name: 'navigate', input: { url: source } }], 'tool_use'),
      turn([{ type: 'tool_use', id: 'read_1', name: 'read_page', input: {} }], 'tool_use'),
      turn(
        [
          {
            type: 'tool_use',
            id: 'toolu_1',
            name: SAVE_GRANT_TOOL,
            input: {
              funder: 'Seattle Foundation',
              program: 'Youth Opportunity Fund',
              website: source,
              sourceUrl: source,
              sourceEvidence,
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
    const native = {
      requestModel,
      cancelModel: vi.fn(),
      browser: vi.fn(async ({ action }: { action: string }) => {
        if (action === 'list') {
          return { tabs: [{ id: 'tab', url: source, title: 'Youth Opportunity Fund' }] };
        }
        if (action === 'evaluate') return { value: { text: sourceEvidence } };
        return {};
      }),
    } as unknown as NativeMobile;
    const saved: GrantOpportunity[] = [];
    const signal = new AbortController().signal;
    const runtime = new MobileRuntime(
      native,
      async () => false,
      signal,
      async () => {},
    );
    runtime.activeTabId = 'tab';
    vi.spyOn(runtime, 'navigate').mockResolvedValue({ url: source, title: 'Youth Opportunity Fund' });
    const readGrantSources = new Map<string, string>();
    const result = await runAgent({
      model: DEFAULT_MODEL,
      apiKey: 'native-vault-managed',
      modelFetch: nativeModelFetch(native, () => true, { route: 'included' }),
      history: [],
      systemPrompt: GRANT_RESULTS_INSTRUCTION,
      userMessage: 'Save the grant you already verified.',
      pageContext: false,
      strategyPanel: false,
      extraTools: grantTools({
        save: (grant) => void saved.push(grant),
        verifyEvidence: (sourceUrl, evidence) => {
          let canonical: string;
          try {
            canonical = normalizeGrantSourceUrl(sourceUrl);
          } catch {
            return false;
          }
          const pageText = readGrantSources.get(canonical);
          return !!pageText && sourceEvidenceMatches(pageText, evidence);
        },
      }),
      context: {
        activeTabId: 'tab',
        signal,
        runtime,
      },
      requestBrowseAccess: async () => true,
      onStep: (step) => {
        if (step.type === 'tool_result' && step.toolName === 'read_page') {
          const page = step.data as { url?: unknown; text?: unknown } | undefined;
          if (typeof page?.url === 'string' && typeof page.text === 'string') {
            readGrantSources.set(normalizeGrantSourceUrl(page.url), page.text);
          }
        }
      },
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
