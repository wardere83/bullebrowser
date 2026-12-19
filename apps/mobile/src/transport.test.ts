import { describe, expect, it, vi } from 'vitest';
import { nativeModelFetch } from './transport';
import type { NativeMobile } from './native';
import { ModelSharingConsent } from './ai-sharing';
import { createOpenAiCompletion, DEFAULT_MODEL, runAgent } from '@bullebrowser/agent-core';
import { MobileRuntime } from './runtime';

const directModelFetch = (
  native: NativeMobile,
  hasConsent: Parameters<typeof nativeModelFetch>[1],
) => nativeModelFetch(native, hasConsent, { route: 'direct' });

describe('native assistant transport', () => {
  it('forwards model body only; never passes JS authorization headers to a page', async () => {
    const requestModel = vi.fn(async () => ({ status: 200, body: '{"ok":true}' }));
    const native = { requestModel } as unknown as NativeMobile;
    const response = await directModelFetch(native, () => true)(
      'https://api.anthropic.com/v1/messages',
      {
        method: 'POST',
        headers: { 'x-api-key': 'must-not-forward' },
        body: '{"model":"test"}',
      },
    );
    expect(await response.json()).toEqual({ ok: true });
    expect(requestModel).toHaveBeenCalledWith({
      provider: 'anthropic',
      route: 'direct',
      body: '{"model":"test"}',
      requestId: expect.any(String),
    });
    expect(JSON.stringify(requestModel.mock.calls)).not.toContain('must-not-forward');
  });
  it('rejects redirects, arbitrary endpoints and URL credentials before native transport', async () => {
    const requestModel = vi.fn();
    const fetch = directModelFetch({ requestModel } as unknown as NativeMobile, () => true);
    for (const url of [
      'https://evil.com/v1/messages',
      'https://api.anthropic.com.evil.com/v1/messages',
      'http://api.anthropic.com/v1/messages',
      'https://api.anthropic.com/v1/messages?destination=evil',
      'https://key@api.openai.com/v1/chat/completions',
    ]) {
      await expect(fetch(url, { method: 'POST', body: '{}' })).rejects.toThrow();
    }
    expect(requestModel).not.toHaveBeenCalled();
  });
  it('aborts immediately and asks native to cancel its in-flight request', async () => {
    const abort = new AbortController();
    const native = {
      requestModel: vi.fn(() => new Promise(() => {})),
      cancelModel: vi.fn(async () => {}),
    };
    const result = directModelFetch(native as unknown as NativeMobile, () => true)(
      'https://api.openai.com/v1/chat/completions',
      { method: 'POST', body: '{}', signal: abort.signal },
    );
    abort.abort();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    expect(native.cancelModel).toHaveBeenCalledWith({ requestId: expect.any(String) });
  });
  it('never dispatches a request after Stop', async () => {
    const abort = new AbortController();
    abort.abort();
    const requestModel = vi.fn();
    await expect(
      directModelFetch({ requestModel } as unknown as NativeMobile, () => true)(
        'https://api.openai.com/v1/chat/completions',
        { method: 'POST', body: '{}', signal: abort.signal },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(requestModel).not.toHaveBeenCalled();
  });
  it('sends nothing before explicit consent or after declining, then permits the selected provider', async () => {
    const consent = new ModelSharingConsent('anthropic');
    const requestModel = vi.fn(async () => ({ status: 200, body: '{}' }));
    const fetch = directModelFetch({ requestModel } as unknown as NativeMobile, (provider) =>
      consent.allows(provider, 'direct'),
    );
    const send = () =>
      fetch('https://api.anthropic.com/v1/messages', { method: 'POST', body: '{}' });
    await expect(send()).rejects.toThrow('Allow AI data sharing with Anthropic');
    await consent.request('anthropic', 'direct', async () => false);
    await expect(send()).rejects.toThrow('Allow AI data sharing with Anthropic');
    expect(requestModel).not.toHaveBeenCalled();
    await consent.request('anthropic', 'direct', async () => true);
    expect((await send()).status).toBe(200);
    expect(requestModel).toHaveBeenCalledTimes(1);
  });
  it('checks consent again for later requests after revocation or a provider change', async () => {
    const consent = new ModelSharingConsent('anthropic');
    const requestModel = vi.fn(async () => ({ status: 200, body: '{}' }));
    const fetch = directModelFetch({ requestModel } as unknown as NativeMobile, (provider) =>
      consent.allows(provider, 'direct'),
    );
    const send = () =>
      fetch('https://api.anthropic.com/v1/messages', { method: 'POST', body: '{}' });
    await consent.request('anthropic', 'direct', async () => true);
    await send();
    consent.revoke();
    await expect(send()).rejects.toThrow('Allow AI data sharing');
    await consent.request('anthropic', 'direct', async () => true);
    consent.selectProvider('openai');
    await consent.request('openai', 'direct', async () => true);
    await expect(send()).rejects.toThrow('Allow AI data sharing with Anthropic');
    expect(requestModel).toHaveBeenCalledTimes(1);
    await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', body: '{}' });
    expect(requestModel).toHaveBeenCalledTimes(2);
    expect(requestModel).toHaveBeenLastCalledWith({
      provider: 'openai',
      route: 'direct',
      body: '{}',
      requestId: expect.any(String),
    });
  });
  it('keeps the native content type so streamed replies are read as event streams', async () => {
    const sse = 'data: {"choices":[]}\n\ndata: [DONE]\n\n';
    const requestModel = vi.fn(async () => ({
      status: 200,
      body: sse,
      headers: { 'content-type': 'text/event-stream; charset=utf-8', 'request-id': 'req_1' },
    }));
    const response = await directModelFetch(
      { requestModel } as unknown as NativeMobile,
      () => true,
    )('https://api.openai.com/v1/chat/completions', { method: 'POST', body: '{"stream":true}' });
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(response.headers.get('request-id')).toBe('req_1');
    expect(await response.text()).toBe(sse);
  });
  it('defaults to JSON when native reports no content type', async () => {
    const requestModel = vi.fn(async () => ({ status: 200, body: '{}' }));
    const response = await directModelFetch(
      { requestModel } as unknown as NativeMobile,
      () => true,
    )('https://api.openai.com/v1/chat/completions', { method: 'POST', body: '{}' });
    expect(response.headers.get('content-type')).toBe('application/json');
  });
  it('forwards only a well-formed Anthropic beta list, never to OpenAI', async () => {
    const requestModel = vi.fn(async (_input: Record<string, unknown>) => ({
      status: 200,
      body: '{}',
    }));
    const fetch = directModelFetch({ requestModel } as unknown as NativeMobile, () => true);
    await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: new Headers({ 'anthropic-beta': 'feature-a, feature-b', 'x-api-key': 'secret' }),
      body: '{}',
    });
    expect(requestModel).toHaveBeenLastCalledWith({
      provider: 'anthropic',
      route: 'direct',
      body: '{}',
      requestId: expect.any(String),
      beta: 'feature-a,feature-b',
    });
    await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'anthropic-beta': 'bad value\r\nx-evil: 1' },
      body: '{}',
    });
    expect(requestModel.mock.lastCall?.[0]).not.toHaveProperty('beta');
    await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'anthropic-beta': 'a'.repeat(513) },
      body: '{}',
    });
    expect(requestModel.mock.lastCall?.[0]).not.toHaveProperty('beta');
    await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'anthropic-beta': 'feature-a' },
      body: '{}',
    });
    expect(requestModel.mock.lastCall?.[0]).not.toHaveProperty('beta');
  });
  it('delivers a streamed OpenAI tool call to the real client (failed when labelled JSON)', async () => {
    const body = [
      '{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"read_page","arguments":"{}"}}]}}]}',
      '{"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}',
      '[DONE]',
    ]
      .map((line) => `data: ${line}\n\n`)
      .join('');
    const send = (headers?: Record<string, string>) =>
      createOpenAiCompletion(
        'native-vault-managed',
        { model: 'test', messages: [] },
        new AbortController().signal,
        undefined,
        directModelFetch(
          { requestModel: async () => ({ status: 200, body, headers }) } as unknown as NativeMobile,
          () => true,
        ),
        () => {},
      );
    expect((await send({ 'content-type': 'text/event-stream' })).choices[0]?.finish_reason).toBe(
      'tool_calls',
    );
    await expect(send()).rejects.toThrow();
  });
  it('delivers a streamed Claude turn through the SDK with its beta features intact', async () => {
    const text = 'Thank you for reviewing the application.';
    const events = [
      {
        type: 'message_start',
        message: {
          id: 'msg_test',
          type: 'message',
          role: 'assistant',
          model: DEFAULT_MODEL,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 5, output_tokens: 1 },
        },
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 6 } },
      { type: 'message_stop' },
    ];
    const body = events
      .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
      .join('');
    const requestModel = vi.fn(async () => ({
      status: 200,
      body,
      headers: { 'content-type': 'text/event-stream' },
    }));
    const native = { requestModel } as unknown as NativeMobile;
    const signal = new AbortController().signal;
    const result = await runAgent({
      model: DEFAULT_MODEL,
      apiKey: 'native-vault-managed',
      modelFetch: directModelFetch(native, () => true),
      history: [],
      systemPrompt: '',
      userMessage: 'Write a short thank-you note.',
      pageContext: false,
      strategyPanel: false,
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
    expect(result).toBe(text);
    expect(requestModel).toHaveBeenCalledOnce();
    expect(requestModel).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'anthropic',
        beta: expect.stringContaining('thinking-binding-controls-'),
      }),
    );
    expect(JSON.stringify(requestModel.mock.calls)).not.toContain('native-vault-managed');
  });
});
