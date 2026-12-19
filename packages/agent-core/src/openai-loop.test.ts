import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { parseToolArguments, toOpenAiTools } from './openai-loop.js';
import type { AgentStep, ToolContext } from './types.js';
import { grantTools, SAVE_GRANT_TOOL } from './grants.js';
import { runAgent } from './agent-loop.js';

function makeContext(): ToolContext {
  return {
    activeTabId: 't1',
    signal: new AbortController().signal,
    runtime: {
      navigate: vi.fn(async (_id, url) => ({ url, title: 'Example' })),
      readPage: vi.fn(async () => ({
        title: 'Example Title',
        url: 'https://example.com',
        text: 'Example page text about grants.',
      })),
      click: vi.fn(async (_id, target) => ({ matched: target })),
      type: vi.fn(async (_id, target) => ({ matched: target })),
      extract: vi.fn(async () => ({ data: {} })),
      screenshot: vi.fn(async () => ({ pngBase64: 'iVBORw0KGgo=' })),
      newTab: vi.fn(async () => ({ id: 't2', title: '', url: '', active: true })),
      switchTab: vi.fn(async (id) => ({ id, title: '', url: '', active: true })),
      listTabs: vi.fn(async () => [{ id: 't1', title: 'A', url: 'https://a', active: true }]),
      closeTab: vi.fn(async () => ({ closed: true })),
      goBack: vi.fn(async () => ({ url: '' })),
      goForward: vi.fn(async () => ({ url: '' })),
      reload: vi.fn(async () => ({ url: '' })),
      scroll: vi.fn(async () => ({ scrolledTo: 0 })),
      pressKey: vi.fn(async (_id, key) => ({ pressed: key })),
      waitFor: vi.fn(async () => ({ matched: true })),
      confirmDestructive: vi.fn(async () => true),
    },
  };
}

function reply(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

function assistantToolCall(id: string, name: string, args: unknown) {
  return {
    choices: [
      {
        finish_reason: 'tool_calls',
        message: {
          content: null,
          tool_calls: [
            { id, type: 'function', function: { name, arguments: JSON.stringify(args) } },
          ],
        },
      },
    ],
  };
}

function assistantText(text: string) {
  return { choices: [{ finish_reason: 'stop', message: { content: text } }] };
}

describe('openai wire helpers', () => {
  it('maps tool defs into OpenAI function tools', () => {
    const out = toOpenAiTools([
      { name: 'navigate', description: 'Go somewhere', input_schema: { type: 'object' } },
    ]);
    expect(out[0]).toEqual({
      type: 'function',
      function: { name: 'navigate', description: 'Go somewhere', parameters: { type: 'object' } },
    });
  });

  it('parses JSON string arguments, and reports bad JSON without throwing', () => {
    expect(
      parseToolArguments({
        id: '1',
        type: 'function',
        function: { name: 'navigate', arguments: '{"url":"https://a.com"}' },
      }).input,
    ).toEqual({ url: 'https://a.com' });

    // A model can emit malformed JSON; that must fail the call, not the run.
    const bad = parseToolArguments({
      id: '2',
      type: 'function',
      function: { name: 'navigate', arguments: '{"url":' },
    });
    expect(bad.error).toMatch(/not valid JSON/);

    // Empty arguments are legitimate for zero-arg tools.
    expect(
      parseToolArguments({ id: '3', type: 'function', function: { name: 'read_page', arguments: '' } })
        .input,
    ).toEqual({});
  });
});

describe('runAgent with ChatGPT', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('plans with the large model, executes cheaply, verifies and synthesizes with the large model', async () => {
    fetchMock.mockResolvedValueOnce(reply(assistantText('["Read source","Verify result"]')))
      .mockResolvedValueOnce(reply(assistantText('The page has grant information.')))
      .mockResolvedValueOnce(reply(assistantText('The page describes grants [source](https://example.com).')));
    const context = makeContext();
    const steps: AgentStep[] = [];
    const result = await runAgent({ planning: true, apiKey: 'test', model: 'gpt-4o', systemPrompt: '', history: [], userMessage: 'Summarize this source', context, onStep: (step) => steps.push(step) });
    expect(fetchMock.mock.calls.map((call) => JSON.parse(call[1].body).model)).toEqual(['gpt-4o', 'gpt-4o-mini', 'gpt-4o']);
    expect(context.runtime.readPage).toHaveBeenCalledTimes(2);
    expect(result).toContain('https://example.com');
    expect(steps.some((step) => step.type === 'plan')).toBe(true);
  });

  it('gives the synthesizer the executor reply and asks for the whole answer', async () => {
    fetchMock.mockResolvedValueOnce(reply(assistantText('["Read source"]')))
      .mockResolvedValueOnce(reply(assistantText('{"facts":[{"key":"deadline"}]}')))
      .mockResolvedValueOnce(reply(assistantText('Deadline found. {"facts":[{"key":"deadline"}]}')));
    await runAgent({ planning: true, apiKey: 'test', model: 'gpt-4o', systemPrompt: '', history: [], userMessage: 'Find the deadline', context: makeContext(), onStep: () => {} });
    const messages = JSON.parse(fetchMock.mock.calls[2]![1].body).messages as Array<{ role: string; content: string }>;
    const [assistant, request] = messages.slice(-2);
    expect(assistant).toMatchObject({ role: 'assistant', content: '{"facts":[{"key":"deadline"}]}' });
    expect(request!.content).toMatch(/final answer in full[\s\S]*do not refer to earlier messages/);
  });

  it('preserves an explicitly requested object array in the final response only', async () => {
    fetchMock.mockResolvedValueOnce(reply(assistantText('["Check source"]')))
      .mockResolvedValueOnce(reply(assistantText('Source checked.')))
      .mockResolvedValueOnce(reply(assistantText('{"items":[]}')));
    await runAgent({ planning: true, apiKey: 'test', model: 'gpt-4o', systemPrompt: '', history: [],
      userMessage: 'Return only a JSON object with items [{name, url}].', context: makeContext(), onStep: () => {} });
    const requests = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body as string));
    expect(requests.map(r => r.response_format)).toEqual([undefined, undefined, { type: 'json_object' }]);
    expect(requests[2].messages.at(-1).content).toContain('{"items":[{"name":null,"url":null}]}');
  });

  it('protects unexpected self-identification before emitting the provider reply', async () => {
    fetchMock.mockResolvedValueOnce(reply(assistantText('I am ChatGPT, built by OpenAI.')));
    const steps: AgentStep[] = [];
    const result = await runAgent({ apiKey: 'sk-test', model: 'gpt-4o', systemPrompt: '',
      history: [], userMessage: 'greet me', context: makeContext(), onStep: (step) => steps.push(step) });
    expect(result).toContain('BulleBrowser Agentic AI');
    expect(result).toContain('support@bullebrowser.com');
    expect(steps.filter((step) => step.type === 'text')).toEqual([{ type: 'text', detail: result }]);
    const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
    expect(body.messages[0].content).toContain('BulleBrowser Agentic AI');
    expect(body.messages[0].content).toContain('support@bullebrowser.com');
  });

  it('continues research instead of accepting a text-only answer before source checks', async () => {
    fetchMock.mockResolvedValueOnce(reply(assistantText('Unverified findings.')));
    for (let index = 1; index <= 3; index++) fetchMock.mockResolvedValueOnce(reply(assistantToolCall(`r-${index}`, 'read_page', {})));
    fetchMock.mockResolvedValueOnce(reply(assistantText('Verified findings.')));
    const context = makeContext();
    let reads = 0;
    context.runtime.readPage = vi.fn(async () => ({ title: 'Source', url: `https://agency.gov/grant-${reads++}`, text: 'Eligibility and deadline.' }));
    const result = await runAgent({ apiKey: 'test-key', model: 'gpt-4o', researchMode: true, systemPrompt: '', history: [], userMessage: 'Research grants for California schools', context, onStep: () => {} });
    expect(result).toBe('Verified findings.');
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('reviews the first grant source once without adding a turn or forcing a save', async () => {
    const save = vi.fn();
    const context = makeContext();
    let index = 0;
    context.runtime.readPage = vi.fn(async () => ({ title: 'Source', url: `https://agency.gov/grant-${index++}`, text: 'No eligible program.' }));
    for (let i = 0; i < 4; i++) fetchMock.mockResolvedValueOnce(reply(assistantToolCall('r' + i, 'read_page', {})));
    fetchMock.mockResolvedValueOnce(reply(assistantText('No eligible program.')));
    await runAgent({ apiKey: 'test', model: 'gpt-4o-mini', browserTask: 'find_grants', systemPrompt: '', history: [],
      userMessage: 'Find education grants', context, onStep: () => {}, extraTools: grantTools({ save }) });
    const counts = fetchMock.mock.calls.map(([, init]) => {
      const messages = JSON.parse(init.body as string).messages as Array<{ role: string; content: string }>;
      return messages.filter(m => m.role === 'system' && m.content.includes(SAVE_GRANT_TOOL)).length;
    });
    expect(counts).toEqual([0, 1, 1, 1, 1]);
    expect(save).not.toHaveBeenCalled();
  });

  it('offers only inspected click refs and drops stale ones after navigation', async () => {
    const context = makeContext();
    context.runtime.findElements = vi.fn(async () => ({ elements: ['@3 link Details', '@4.2 button Next'] }));
    fetchMock.mockResolvedValueOnce(reply(assistantToolCall('inspect', 'find_elements', {})))
      .mockResolvedValueOnce(reply(assistantToolCall('nav', 'navigate', { url: 'https://example.com/next' })))
      .mockResolvedValueOnce(reply(assistantToolCall('stale', 'click', { target: '@3' })))
      .mockResolvedValueOnce(reply(assistantText('No click performed.')));
    await runAgent({ apiKey: 'test', model: 'gpt-4o', systemPrompt: '', history: [],
      userMessage: 'Examine the links', context, onStep: () => {} });
    const clicks = fetchMock.mock.calls.map(([, init]) => {
      const body = JSON.parse(init.body as string);
      return body.tools.find((t: { function: { name: string } }) => t.function.name === 'click')
        ?.function.parameters.properties.target.enum;
    });
    expect(clicks).toEqual([undefined, ['@3', '@4.2'], undefined, undefined]);
    expect(context.runtime.click).not.toHaveBeenCalled();
  });

  it('refuses a ref from another tab, charges the attempt and reports it', async () => {
    const context = makeContext();
    context.runtime.findElements = vi.fn(async () => ({ elements: ['@3 link Details'] }));
    fetchMock.mockResolvedValueOnce(reply(assistantToolCall('inspect', 'find_elements', {})))
      .mockResolvedValueOnce(reply(assistantToolCall('other-tab', 'click', { target: '@3', tabId: 't2' })))
      .mockResolvedValueOnce(reply(assistantText('Stopped.')));
    const steps: AgentStep[] = [];
    const records: unknown[] = [];
    await runAgent({ apiKey: 'test', model: 'gpt-4o', systemPrompt: '', history: [], budget: 10,
      userMessage: 'Examine the links', context, onStep: (step) => steps.push(step), onToolRecord: (record) => records.push(record) });
    expect(context.runtime.click).not.toHaveBeenCalled();
    expect(context.runtime.switchTab).not.toHaveBeenCalled();
    const rejected = steps.find((step) => step.type === 'error' && step.toolName === 'click');
    expect(rejected).toMatchObject({ data: { code: 'VALIDATION_ERROR' }, detail: expect.stringContaining('another tab') });
    const toolReply = JSON.parse(fetchMock.mock.calls[2]![1].body).messages.find((m: { tool_call_id?: string }) => m.tool_call_id === 'other-tab');
    expect(toolReply.content).toContain('No click performed');
  });

  it('stops repeated invalid clicks through the step budget', async () => {
    const context = makeContext();
    context.runtime.findElements = vi.fn(async () => ({ elements: ['@3 link Details'] }));
    for (let i = 0; i < 12; i++) fetchMock.mockResolvedValueOnce(reply(assistantToolCall(`bad-${i}`, 'click', { target: '@99' })));
    fetchMock.mockResolvedValue(reply(assistantText('Done.')));
    const steps: AgentStep[] = [];
    await runAgent({ apiKey: 'test', model: 'gpt-4o', systemPrompt: '', history: [], budget: 4,
      userMessage: 'Examine the links', context, onStep: (step) => steps.push(step) });
    expect(steps.some((step) => step.type === 'budget' && (step.data as { exhausted?: boolean } | undefined)?.exhausted)).toBe(true);
    expect(context.runtime.click).not.toHaveBeenCalled();
  });

  it('discards a cut-off JSON answer and asks for the whole object again', async () => {
    fetchMock.mockResolvedValueOnce(reply(assistantText('["Check source"]')))
      .mockResolvedValueOnce(reply(assistantText('Source checked.')))
      .mockResolvedValueOnce(reply({ choices: [{ finish_reason: 'length', message: { content: '{"items":[{"name":"A","url":"https://a' } }] }))
      .mockResolvedValueOnce(reply(assistantText('{"items":[{"name":"A","url":"https://a.example.org"}]}')));
    const result = await runAgent({ planning: true, apiKey: 'test', model: 'gpt-4o', systemPrompt: '', history: [],
      userMessage: 'Return only a JSON object with items [{name, url}].', context: makeContext(), onStep: () => {} });
    expect(result).toBe('{"items":[{"name":"A","url":"https://a.example.org"}]}');
    const retry = JSON.parse(fetchMock.mock.calls[3]![1].body);
    expect(retry.response_format).toEqual({ type: 'json_object' });
    expect(retry.messages.at(-1).content).toMatch(/cut off and has been discarded/);
    expect(retry.messages.some((m: { content?: string }) => m.content?.includes('"url":"https://a') && m.content.length < 60)).toBe(false);
  });

  it('keeps a JSON answer verbatim so quoted source text still matches its citation', async () => {
    const longForm = ['community', 'based organizations'].join('-');
    const json = `{"facts":[{"key":"eligible","value":"Washington ${longForm}"}]}`;
    fetchMock.mockResolvedValueOnce(reply(assistantText('["Read listing"]')))
      .mockResolvedValueOnce(reply(assistantText('Listing read.')))
      .mockResolvedValueOnce(reply(assistantText(json)));
    const result = await runAgent({ planning: true, apiKey: 'test', model: 'gpt-4o', systemPrompt: '', history: [],
      userMessage: 'Return only a JSON object with facts.', context: makeContext(), onStep: () => {} });
    expect(result).toBe(json);
  });

  it('verifies the current page when the recorded tab has closed', async () => {
    const context = makeContext();
    const readPage = context.runtime.readPage as ReturnType<typeof vi.fn>;
    readPage.mockRejectedValueOnce(new Error('Tab not found: t1'));
    fetchMock.mockResolvedValueOnce(reply(assistantText('["Read listing"]')))
      .mockResolvedValueOnce(reply(assistantText('Listing read.')))
      .mockResolvedValueOnce(reply(assistantText('Done.')));
    const result = await runAgent({ planning: true, apiKey: 'test', model: 'gpt-4o', systemPrompt: '', history: [],
      userMessage: 'Read the listing.', context, onStep: () => {} });
    expect(result).toBe('Done.');
    expect(readPage).toHaveBeenCalledTimes(2);
  });

  it('reads the current tab when the model invents a tab ID for a read-only tool', async () => {
    const context = makeContext();
    fetchMock.mockResolvedValueOnce(reply(assistantToolCall('c1', 'read_page', { tabId: '1' })))
      .mockResolvedValueOnce(reply(assistantText('Read it.')));
    await runAgent({ apiKey: 'test', model: 'gpt-4o', systemPrompt: '', history: [], userMessage: 'What does this page say?', context, onStep: () => {} });
    const calls = (context.runtime.readPage as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls.every((call) => call[0] === 't1')).toBe(true);
  });

  it('drives the browser tools and returns a grounded answer', async () => {
    fetchMock
      .mockResolvedValueOnce(reply(assistantToolCall('c1', 'navigate', { url: 'https://example.com' })))
      .mockResolvedValueOnce(reply(assistantToolCall('c2', 'read_page', {})))
      .mockResolvedValueOnce(reply(assistantText('The page is about grants.')));

    const context = makeContext();
    const out = await runAgent({
      apiKey: 'sk-test',
      model: 'gpt-4o',
      systemPrompt: 'You are the BulleBrowser agent.',
      history: [],
      userMessage: 'open example.com and summarize',
      context,
      onStep: () => {},
    });

    expect(context.runtime.navigate).toHaveBeenCalledWith('t1', 'https://example.com/');
    expect(context.runtime.readPage).toHaveBeenCalled();
    expect(out).toContain('grants');

    // Every tool_call must be answered by a matching 'tool' message, or the
    // next request 400s.
    const lastBody = JSON.parse(fetchMock.mock.calls.at(-1)?.[1].body as string) as {
      messages: Array<{ role: string; tool_call_id?: string }>;
    };
    expect(lastBody).toMatchObject({ parallel_tool_calls: false, tools: expect.arrayContaining([
      expect.objectContaining({ function: expect.objectContaining({ name: 'navigate', description: expect.stringContaining('including its query string') }) }),
      expect.objectContaining({ function: expect.objectContaining({ name: 'click', description: expect.stringContaining('use listLinks') }) }),
    ]) });
    const toolReplies = lastBody.messages.filter((m) => m.role === 'tool');
    expect(toolReplies.map((m) => m.tool_call_id)).toEqual(['c1', 'c2']);
  });

  it('asks for browsing consent exactly once, and honors a refusal', async () => {
    fetchMock
      .mockResolvedValueOnce(reply(assistantToolCall('c1', 'navigate', { url: 'https://example.com' })))
      .mockResolvedValueOnce(reply(assistantText('I could not check the live page.')));

    const gate = vi.fn(async () => false);
    const context = makeContext();
    const steps: AgentStep[] = [];
    await runAgent({
      apiKey: 'sk-test',
      model: 'gpt-4o',
      systemPrompt: 'x',
      history: [],
      userMessage: 'open example.com',
      context,
      requestBrowseAccess: gate,
      onStep: (s) => steps.push(s),
    });

    expect(gate).toHaveBeenCalledOnce();
    expect(context.runtime.navigate).not.toHaveBeenCalled();
    expect(steps.some((s) => s.type === 'error' && /declined browser access/i.test(s.detail ?? ''))).toBe(
      true,
    );
  });

  it('refuses a file:// URL through the same policy as Claude', async () => {
    fetchMock
      .mockResolvedValueOnce(
        reply(assistantToolCall('c1', 'navigate', { url: 'file:///etc/passwd' })),
      )
      .mockResolvedValueOnce(reply(assistantText('I cannot open local files.')));

    const context = makeContext();
    await runAgent({
      apiKey: 'sk-test',
      model: 'gpt-4o',
      systemPrompt: 'x',
      history: [],
      userMessage: 'read /etc/passwd',
      context,
      onStep: () => {},
    });
    expect(context.runtime.navigate).not.toHaveBeenCalled();
  });

  it('surfaces the API error message rather than a bare status', async () => {
    fetchMock.mockResolvedValueOnce(
      reply({ error: { message: 'Incorrect API key provided.' } }, false, 401),
    );
    await expect(
      runAgent({
        apiKey: 'sk-bad',
        model: 'gpt-4o',
        systemPrompt: 'x',
        history: [],
        userMessage: 'hi',
        context: makeContext(),
        onStep: () => {},
      }),
    ).rejects.toThrow(/Incorrect API key provided/);
  });
});
