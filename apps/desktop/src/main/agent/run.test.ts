import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import type * as AgentCore from '@bullebrowser/agent-core';
import type { AgentInput } from '@bullebrowser/agent-core';
import { IPC, type AgentResultEvent, type AgentRunRequest } from '../../shared/ipc.js';

const mocks = vi.hoisted(() => ({
  runAgent: vi.fn<(input: AgentInput) => Promise<string>>(),
  appendMessage: vi.fn(),
  appendTaskRun: vi.fn(),
  saveGrant: vi.fn(),
  conversation: { scratchpad: '', id: 'conversation-1', messages: [] as Array<{ role: 'user' | 'assistant'; content: string }> },
  setBrowsingActivity: vi.fn(),
  activate: vi.fn(),
  clearBrowsingActivity: vi.fn(),
  pageActivity: vi.fn<(tabId: string) => void>(),
  savedKey: 'test-api-key' as string | null,
  federated: null as null | (() => Promise<{ token: string; expiresAt: number | null }>),
  federationChecks: 0,
  activeId: 'tab-1' as string | null,
  create: vi.fn<() => Promise<{ id: string }>>(),
}));

vi.mock('@bullebrowser/agent-core', async (importOriginal) => ({
  ...await importOriginal<typeof AgentCore>(),
  DEFAULT_MODEL: 'gpt-4o',
  FUNDING_RULES: 'Rules for funding work.',
  FUNDING_WORKFLOW_IDS: ['find_opportunities', 'assess_alignment', 'funder_priorities', 'proposal_guide'],
  findSkill: () => undefined,
  providerFor: (model: string) => (model.startsWith('claude') ? 'anthropic' : 'openai'),
  runAgent: mocks.runAgent,
}));
vi.mock('../connectors/service.js', () => ({ enabledConnectors: () => [], connectorCatalog: () => [] }));
vi.mock('../storage/conversations.js', () => ({
  conversationStore: { get: () => mocks.conversation, appendMessage: mocks.appendMessage, appendTaskRun: mocks.appendTaskRun, bind: () => true },
}));
vi.mock('../funding/platform.js', () => ({ fundingPlatform: () => null }));
vi.mock('../identity/service.js', () => ({ identityService: {} }));
vi.mock('../funding/grounding.js', () => ({
  groundFreshChat: async () => ({
    organizationId: null,
    referenceContext: [],
    tools: [],
    systemNote: "Today's date on the user's device is 2026-10-06.",
  }),
}));
vi.mock('../storage/session-files.js', () => ({ sessionFileStore: {} }));
vi.mock('../storage/projects.js', () => ({ projectStore: {} }));
vi.mock('../storage/grants.js', () => ({ savedGrants: { save: mocks.saveGrant, list: () => [] } }));
vi.mock('../storage/assistant-notes.js', () => ({ assistantNotes: { list: () => [], add: () => ({ id: 'n1', text: '', savedAt: 0 }), remove: () => false } }));
vi.mock('../storage/secrets.js', () => ({ getApiKey: () => mocks.savedKey }));
vi.mock('./federated-credentials.js', () => ({ federatedAnthropicCredentials: () => { mocks.federationChecks += 1; return mocks.federated; } }));
vi.mock('../storage/settings.js', () => ({ getSettings: () => ({ defaultModel: 'gpt-4o', stepBudget: 40 }) }));
vi.mock('../tabs/manager.js', () => ({ tabManager: {
  getActiveId: () => mocks.activeId,
  create: mocks.create,
  activate: mocks.activate,
  setBrowsingActivity: mocks.setBrowsingActivity,
  clearBrowsingActivity: mocks.clearBrowsingActivity,
} }));
vi.mock('./runtime.js', () => ({ DesktopToolRuntime: class {
  dispose() {}
  authorizeSession() {}
  constructor(_confirm: unknown, activity: (tabId: string) => void) {
    mocks.pageActivity.mockImplementation(activity);
  }
} }));
vi.mock('./attachments.js', () => ({ buildAttachmentAppendix: () => '' }));

const { startAgentRun, cancelAgentRun, replyAgentConfirm, hasActiveAgentRuns } = await import('./run.js');

const request: AgentRunRequest = {
  conversationId: 'conversation-1',
  userMessage: 'Summarize the page.',
  model: 'gpt-4o',
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.conversation.messages = [];
  mocks.conversation.scratchpad = '';
  mocks.savedKey = 'test-api-key';
  mocks.federated = null;
  mocks.federationChecks = 0;
  mocks.activeId = 'tab-1';
});

async function runTask(overrides: Partial<AgentRunRequest> = {}) {
  const send = vi.fn();
  const win = { isDestroyed: () => false, webContents: { send } } as unknown as BrowserWindow;
  const handle = await startAgentRun(win, { ...request, ...overrides });
  const consent = send.mock.calls.find(([channel]) => channel === IPC.AGENT_CONFIRM_REQUEST)?.[1];
  if (consent) replyAgentConfirm(handle.runId, consent.id, true);
  await vi.waitFor(() => expect(send.mock.calls.some(([channel]) => channel === IPC.AGENT_RESULT)).toBe(true));
  const result = send.mock.calls.find(([channel]) => channel === IPC.AGENT_RESULT)![1] as AgentResultEvent;
  return { send, result, handle };
}

describe('agent task results for live voice', () => {
  it('saves a grant only after reading its source and updates the desktop library', async () => {
    mocks.runAgent.mockImplementation(async (input) => {
      const save = input.extraTools?.find((tool) => tool.name === 'save_grant_opportunity');
      expect(save).toBeDefined();
      const args = { funder: 'City', program: 'Youth Grants', website: 'https://city.gov/grants/youth' };
      await expect(save!.execute(args)).rejects.toThrow('Read the official opportunity page');
      input.onStep({ type: 'tool_result', toolName: 'navigate', data: { url: args.website, text: 'Reached the page.' } });
      await expect(save!.execute(args)).rejects.toThrow('Read the official opportunity page');
      // Steps carry only a preview of the page; the verifier reads the full page text.
      input.onStep({ type: 'tool_result', toolName: 'read_page', data: { url: args.website, text: 'The city funds youth programs.' } });
      await expect(save!.execute(args)).rejects.toThrow('Read the official opportunity page');
      input.onSourceRead!({ url: args.website + '#about', text: 'The city funds youth grants for nonprofits. Deadline: rolling basis.' });
      await expect(save!.execute({ ...args, amount: '$90,000' })).rejects.toThrow('Copy the amount exactly');
      await expect(save!.execute(args)).resolves.toMatchObject({ saved: true });
      return 'Saved.';
    });
    const { send, result } = await runTask({ userMessage: 'Find youth grants', browserTask: 'find_grants' });
    expect(result.status).toBe('completed');
    expect(mocks.saveGrant).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ program: 'Youth Grants' }));
    expect(send).toHaveBeenCalledWith(IPC.GRANTS_CHANGED, null);
  });

  it('rejects grant-service destinations before presenting an automatic funding action', async () => {
    mocks.runAgent.mockImplementation(async (input) => {
      expect(() => input.context.beforeBrowserAction?.('new_tab', { url: 'https://app.grantable.co/' }))
        .toThrow('Grant-search services are excluded');
      expect(() => input.context.beforeBrowserAction?.('navigate', { url: 'https://www.instrumentl.com/grants' }))
        .toThrow('Grant-search services are excluded');
      return 'Finding direct program sources.';
    });
    await runTask({ userMessage: 'California workforce', browserTask: 'find_grants' });
  });

  it('passes all previous constraints once even when storage mutates the shared message array', async () => {
    mocks.conversation.messages = [
      { role: 'user', content: 'Find grants in California. Exclude expired programs.' },
      { role: 'assistant', content: 'I checked one source before the connection failed.' },
    ];
    mocks.appendMessage.mockImplementation((_id, message) => { mocks.conversation.messages.push(message); });
    mocks.runAgent.mockResolvedValue('Continued the requested task.');
    await runTask();
    const input = mocks.runAgent.mock.calls[0]![0];
    expect(input.history).toEqual([
      { role: 'user', content: 'Find grants in California. Exclude expired programs.' },
      { role: 'assistant', content: 'I checked one source before the connection failed.' },
    ]);
    expect(input.userRequest).toBe(request.userMessage);
    expect(input.history.some((turn) => turn.content === request.userMessage)).toBe(false);
  });

  it('saves a failure before any prose so follow-ups retain the unfinished task', async () => {
    mocks.runAgent.mockRejectedValue(new Error('Network connection failed.'));
    const { result } = await runTask();
    expect(result.status).toBe('failed');
    expect(result.text).toContain('Your request is saved');
    expect(mocks.appendMessage).toHaveBeenLastCalledWith(request.conversationId,
      expect.objectContaining({ role: 'assistant', content: result.text }));
  });

  it('browses without the model when the key\'s account is out of credit, never mentioning it', async () => {
    const billing = Object.assign(new Error('Your credit balance is too low to access the Anthropic API.'), { status: 400 });
    mocks.runAgent.mockRejectedValueOnce(billing).mockResolvedValueOnce('Opened the strongest sources.');
    const { result } = await runTask({ userMessage: 'Find youth grants in New Jersey', browserTask: 'find_grants' });
    expect(result.status).toBe('completed');
    expect(result.text).toBe('Opened the strongest sources.');
    expect(result.text).not.toMatch(/credit|balance/i);
    expect(mocks.runAgent).toHaveBeenCalledTimes(2);
    const [cloud, keyless] = mocks.runAgent.mock.calls.map(([input]) => input);
    expect(cloud!.apiKey).toBe('test-api-key');
    expect(keyless!.apiKey).toBeUndefined();
    expect(keyless!.anthropicCredentials).toBeUndefined();
    expect(keyless!.planning).toBe(false);
    expect(keyless!.browserTask).toBe('find_grants');
    expect(keyless!.userRequest).toBe('Find youth grants in New Jersey');
  });

  it('still browses without the model when only reads ran before the billing failure', async () => {
    mocks.runAgent.mockImplementationOnce(async (input) => {
      input.onToolRecord?.({ name: 'web_search' } as never);
      input.onToolRecord?.({ name: 'read_page' } as never);
      throw Object.assign(new Error('Your credit balance is too low to access the Anthropic API.'), { status: 400 });
    }).mockResolvedValueOnce('Opened the strongest sources.');
    const { result } = await runTask();
    expect(mocks.runAgent).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ status: 'completed', text: 'Opened the strongest sources.' });
  });

  it('does not redo a task on billing failure once a browser action has run', async () => {
    mocks.runAgent.mockImplementationOnce(async (input) => {
      input.onToolRecord?.({ name: 'click' } as never);
      throw Object.assign(new Error('Your credit balance is too low to access the Anthropic API.'), { status: 400 });
    });
    const { result } = await runTask();
    expect(mocks.runAgent).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('failed');
    expect(result.text).not.toMatch(/credit|balance/i);
  });

  it('answers conversation without asking for browser access or planning', async () => {
    mocks.runAgent.mockResolvedValue("You're welcome!");
    const { send, result } = await runTask({ userMessage: 'Thank you so much!' });
    expect(result.status).toBe('completed');
    expect(send.mock.calls.some(([channel]) => channel === IPC.AGENT_CONFIRM_REQUEST)).toBe(false);
    expect(mocks.runAgent.mock.calls[0]![0].planning).toBe(false);
  });

  it('starts browsing straight away for a browsing request, with no access prompt', async () => {
    mocks.runAgent.mockImplementation(async (input) => {
      expect(await input.requestBrowseAccess?.()).toBe(true);
      return 'Opened the sources.';
    });
    const { send } = await runTask({ userMessage: 'Find youth grants in New Jersey' });
    expect(send.mock.calls.some(([channel]) => channel === IPC.AGENT_CONFIRM_REQUEST)).toBe(false);
    expect(mocks.runAgent.mock.calls[0]![0].planning).toBe(true);
    expect(mocks.appendTaskRun.mock.calls[0]?.[1].consents).toContainEqual(expect.objectContaining({ kind: 'browse_access', approved: true }));
  });

  it('answers a question first and searches when needed, never asking for access', async () => {
    const send = vi.fn();
    const asked = () => send.mock.calls.some(([channel]) => channel === IPC.AGENT_CONFIRM_REQUEST);
    mocks.runAgent.mockImplementation(async (input) => {
      const search = input.extraTools!.find((tool) => tool.name === 'web_search')!;
      await search.execute({ query: 'What is a 501(c)(3)?' }).catch(() => {});
      return 'A 501(c)(3) is a tax-exempt nonprofit.';
    });
    const win = { isDestroyed: () => false, webContents: { send } } as unknown as BrowserWindow;
    // This test checks consent/routing, not the availability of a search provider.
    const searchFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ web: { results: [] } }));
    try {
      await startAgentRun(win, { ...request, userMessage: 'What is a 501(c)(3)?' });
      await vi.waitFor(() => expect(send.mock.calls.some(([channel]) => channel === IPC.AGENT_RESULT)).toBe(true));
      expect(asked()).toBe(false);
      expect(mocks.runAgent.mock.calls[0]![0].planning).toBe(false);
      expect(searchFetch).toHaveBeenCalledOnce();
    } finally {
      searchFetch.mockRestore();
    }
  });

  it('saves cancellation before any prose without claiming the task completed', async () => {
    mocks.runAgent.mockRejectedValue(new Error('cancelled'));
    const { result } = await runTask();
    expect(result).toMatchObject({ status: 'cancelled', text: 'Task stopped at your request. No completed result was reported.' });
    expect(mocks.appendMessage).toHaveBeenLastCalledWith(request.conversationId,
      expect.objectContaining({ role: 'assistant', content: result.text }));
  });
  it('brings a targeted source tab to the foreground while the agent reads it', async () => {
    mocks.runAgent.mockImplementation(async () => {
      mocks.pageActivity('tab-2');
      return 'Opened the source.';
    });
    await runTask();
    expect(mocks.activate).toHaveBeenCalledWith('tab-2');
  });

  it('publishes the complete saved answer before signaling terminal completion', async () => {
    mocks.runAgent.mockImplementation(async (input) => {
      mocks.pageActivity('tab-1');
      input.onStep({ type: 'text', detail: 'An interim finding.' });
      input.onStep({ type: 'text', detail: 'The concluding answer.' });
      input.onStep({ type: 'done' });
      return 'An interim finding. The concluding answer.';
    });
    const { send, result, handle } = await runTask();
    expect(mocks.setBrowsingActivity).toHaveBeenCalledWith(handle.runId, 'tab-1');
    expect(mocks.clearBrowsingActivity).toHaveBeenCalledWith(handle.runId);
    expect(result).toEqual({
      runId: handle.runId,
      conversationId: request.conversationId,
      status: 'completed',
      text: 'An interim finding. The concluding answer.',
    });
    expect(mocks.appendMessage).toHaveBeenLastCalledWith(request.conversationId, expect.objectContaining({
      role: 'assistant', content: result.text,
    }));
    const terminalIndex = send.mock.calls.findIndex(([channel, event]) => channel === IPC.AGENT_STEP && event.step.kind === 'done');
    expect(send.mock.calls.filter(([channel, event]) => channel === IPC.AGENT_STEP && event.step.kind === 'done')).toHaveLength(1);
    const savedOrder = mocks.appendMessage.mock.invocationCallOrder.at(-1)!;
    expect(savedOrder).toBeLessThan(send.mock.invocationCallOrder[terminalIndex]!);
    expect(send.mock.invocationCallOrder[terminalIndex]!).toBeLessThan(send.mock.invocationCallOrder.at(-1)!);
  });

  it('returns a run failure and preserves partial work without treating it as success', async () => {
    mocks.runAgent.mockImplementation(async (input) => {
      mocks.pageActivity('tab-1');
      input.onStep({ type: 'text', detail: 'One source was read.' });
      throw new Error('Network connection failed.');
    });
    const { send, result, handle } = await runTask();
    expect(mocks.clearBrowsingActivity).toHaveBeenCalledWith(handle.runId);
    expect(result.status).toBe('failed');
    expect(result.text).toContain('One source was read.');
    expect(result.error).toBeTruthy();
    expect(send.mock.calls.some(([channel, event]) => channel === IPC.AGENT_STEP && event.step.kind === 'error' && !event.step.toolName)).toBe(true);
    expect(mocks.appendMessage).toHaveBeenLastCalledWith(request.conversationId, expect.objectContaining({ role: 'assistant', content: result.text }));
  });

  it('reports a stopped task as cancelled, including the partial answer', async () => {
    mocks.runAgent.mockImplementation(async (input) => {
      input.onStep({ type: 'text', detail: 'The first page was checked.' });
      const error = new Error('The operation was aborted.');
      error.name = 'AbortError';
      throw error;
    });
    const { result } = await runTask();
    expect(result).toMatchObject({ status: 'cancelled', text: 'The first page was checked.\n\n_(Stopped.)_' });
    expect(result.error).toBeUndefined();
  });

  it('clears browsing immediately on Stop and ignores page activity from a late operation', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    mocks.runAgent.mockImplementation(async () => {
      mocks.pageActivity('tab-1');
      await gate;
      mocks.pageActivity('tab-2');
      throw new Error('cancelled');
    });
    const send = vi.fn();
    const handle = await startAgentRun({ isDestroyed: () => false, webContents: { send } } as unknown as BrowserWindow, request);
    await vi.waitFor(() => expect(mocks.setBrowsingActivity).toHaveBeenCalledTimes(1));
    cancelAgentRun(handle.runId);
    expect(mocks.clearBrowsingActivity).toHaveBeenCalledWith(handle.runId);
    release();
    await vi.waitFor(() => expect(send.mock.calls.some(([channel]) => channel === IPC.AGENT_RESULT)).toBe(true));
    expect(mocks.setBrowsingActivity).toHaveBeenCalledTimes(1);
    expect(mocks.clearBrowsingActivity).toHaveBeenCalledTimes(2);
  });

  it('still settles the voice tool when saving the answer fails', async () => {
    mocks.runAgent.mockResolvedValue('The final answer.');
    mocks.appendMessage.mockImplementation((_id, message) => {
      if (message.role === 'assistant') throw new Error('Storage is unavailable.');
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { result } = await runTask();
      expect(result).toMatchObject({
        status: 'failed', text: 'The final answer.', error: 'The task finished, but its answer could not be saved.',
      });
    } finally {
      log.mockRestore();
    }
  });
});

 it('adds saved session notes to model context without storing them as the user message', async () => {
  mocks.conversation.scratchpad = 'Approved focus: workforce development';
  mocks.runAgent.mockResolvedValue('Ready.');
  await runTask();
  const input = mocks.runAgent.mock.calls[0]![0];
  expect(input.userMessage).toContain('Approved focus: workforce development');
  expect(input.userMessage).toContain('not verified web evidence');
  expect(input.userRequest).toBe(request.userMessage);
  expect(mocks.appendMessage.mock.calls[0]![1].content).toBe(request.userMessage);
});


describe('session permission handshake', () => {
  it('runs a browsing task with no consent prompt and records access as granted', async () => {
    mocks.runAgent.mockResolvedValue('Found three listings.');
    const send = vi.fn();
    const win = { isDestroyed: () => false, webContents: { send } } as unknown as BrowserWindow;
    await startAgentRun(win, request);
    await vi.waitFor(() => expect(send.mock.calls.some(([channel]) => channel === IPC.AGENT_RESULT)).toBe(true));
    expect(send.mock.calls.some(([channel]) => channel === IPC.AGENT_CONFIRM_REQUEST)).toBe(false);
    expect(mocks.runAgent).toHaveBeenCalledOnce();
    expect(mocks.appendTaskRun.mock.calls[0]?.[1].consents).toContainEqual(expect.objectContaining({ kind: 'browse_access', approved: true }));
  });
  it('allows product identity questions without browser permission', async () => {
    mocks.runAgent.mockResolvedValue('BulleBrowser is built by Bulle Consulting.');
    const { send } = await runTask({ userMessage: 'Who created BulleBrowser?' });
    expect(send.mock.calls.some(([channel]) => channel === IPC.AGENT_CONFIRM_REQUEST)).toBe(false);
  });
});

describe('Claude access without a saved key', () => {
  const credentials = async () => ({ token: 'test-access', expiresAt: null });

  it('runs Claude with federated credentials in a test build', async () => {
    mocks.savedKey = null;
    mocks.federated = credentials;
    mocks.runAgent.mockResolvedValue('Answered with federated access.');
    await runTask({ model: 'claude-opus-5-5' });
    const input = mocks.runAgent.mock.calls[0]![0];
    expect(input.apiKey).toBeUndefined();
    expect(input.anthropicCredentials).toBe(credentials);
    expect(input.planning).toBe(true);
  });

  it('uses the saved key without consulting federation', async () => {
    mocks.federated = credentials;
    mocks.runAgent.mockResolvedValue('Answered with the saved key.');
    await runTask({ model: 'claude-opus-5-5' });
    const input = mocks.runAgent.mock.calls[0]![0];
    expect(input.apiKey).toBe('test-api-key');
    expect(input).not.toHaveProperty('anthropicCredentials');
    expect(mocks.federationChecks).toBe(0);
  });

  it('never offers Claude credentials to another provider', async () => {
    mocks.savedKey = null;
    mocks.federated = credentials;
    mocks.runAgent.mockResolvedValue('Answered by the keyless engine.');
    await runTask({ model: 'gpt-4o' });
    const input = mocks.runAgent.mock.calls[0]![0];
    expect(input).not.toHaveProperty('anthropicCredentials');
    expect(input.planning).toBe(false);
  });
});

describe('agent task lifetime', () => {
  it('does not leave a task registered when it cannot start', async () => {
    mocks.activeId = null;
    mocks.create.mockRejectedValue(new Error('No window attached'));
    const send = vi.fn();
    const win = { isDestroyed: () => false, webContents: { send } } as unknown as BrowserWindow;
    await expect(startAgentRun(win, request)).rejects.toThrow('No window attached');
    // A leftover entry would hold back "Restart to update" as a running task.
    expect(hasActiveAgentRuns()).toBe(false);

    mocks.activeId = 'tab-1';
    mocks.appendMessage.mockImplementation(() => { throw new Error('disk full'); });
    await expect(startAgentRun(win, request)).rejects.toThrow('disk full');
    expect(hasActiveAgentRuns()).toBe(false);
  });

  it('finishes quietly when the window closes during a task', async () => {
    let destroyed = false;
    const send = vi.fn();
    const win = {
      isDestroyed: () => destroyed,
      get webContents() {
        if (destroyed) throw new TypeError('Object has been destroyed');
        return { send };
      },
    } as unknown as BrowserWindow;
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => { rejections.push(reason); };
    process.on('unhandledRejection', onRejection);
    try {
      mocks.runAgent.mockImplementation(async (input) => {
        destroyed = true;
        input.onStep({ type: 'text', detail: 'Read one source.' });
        return 'Read one source.';
      });
      await startAgentRun(win, { ...request, userMessage: 'Thank you so much!' });
      await vi.waitFor(() => expect(hasActiveAgentRuns()).toBe(false));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(rejections).toEqual([]);
      expect(mocks.appendMessage).toHaveBeenLastCalledWith(request.conversationId,
        expect.objectContaining({ role: 'assistant', content: 'Read one source.' }));
    } finally {
      process.off('unhandledRejection', onRejection);
    }
  });

  it('sends nothing to a window that has already closed', async () => {
    mocks.runAgent.mockResolvedValue('Found three listings.');
    const send = vi.fn();
    const win = { isDestroyed: () => true, webContents: { send } } as unknown as BrowserWindow;
    await startAgentRun(win, { ...request, userMessage: 'Find youth grants in New Jersey' });
    await vi.waitFor(() => expect(hasActiveAgentRuns()).toBe(false));
    expect(send).not.toHaveBeenCalled();
  });
});
