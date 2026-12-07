import type { NativeMobile } from './native';
import type { ProviderId } from '@bullebrowser/agent-core';
import { AI_PROVIDERS, type ModelRoute } from './ai-sharing';

/** The key never enters the browser page or JS model request. Native owns endpoint and auth. */
export function nativeModelFetch(
  native: NativeMobile,
  hasConsent: (provider: ProviderId) => boolean,
  options: { route: ModelRoute; turn?: string; onRemaining?: (remaining: number) => void },
): typeof fetch {
  return async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    const provider =
      url.origin === 'https://api.anthropic.com' && url.pathname === '/v1/messages'
        ? 'anthropic'
        : url.origin === 'https://api.openai.com' && url.pathname === '/v1/chat/completions'
          ? 'openai'
          : null;
    if (
      !provider ||
      url.username ||
      url.password ||
      url.search ||
      init?.method !== 'POST' ||
      typeof init.body !== 'string'
    )
      throw new Error('Unsupported native model request.');
    if (!hasConsent(provider))
      throw new Error(
        `Allow AI data sharing with ${AI_PROVIDERS[provider].name} before starting this task.`,
      );
    // Only Anthropic's beta feature list crosses the bridge; native ignores auth headers.
    const beta = provider === 'anthropic' ? betaHeader(init.headers) : null;
    const requestId = crypto.randomUUID();
    const signal = init.signal;
    signal?.throwIfAborted();
    let abortReject: ((reason: unknown) => void) | undefined;
    const abort = () => {
      void native.cancelModel({ requestId });
      abortReject?.(new DOMException('Task stopped', 'AbortError'));
    };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const result = await Promise.race([
        native.requestModel({
          provider,
          route: options.route,
          body: init.body,
          requestId,
          ...(beta ? { beta } : {}),
          ...(options.turn ? { turn: options.turn } : {}),
        }),
        new Promise<never>((_resolve, reject) => {
          abortReject = reject;
        }),
      ]);
      signal?.throwIfAborted();
      // Streamed replies arrive as text/event-stream. Labelling them JSON made the OpenAI
      // client parse an event stream as JSON and fail every mobile task.
      const headers = new Headers(result.headers ?? {});
      const remaining = Number.parseInt(headers.get('x-bulle-remaining') ?? '', 10);
      if (options.route === 'included' && Number.isFinite(remaining) && remaining >= 0)
        options.onRemaining?.(remaining);
      if (!headers.has('content-type')) headers.set('content-type', 'application/json');
      return new Response(result.body, { status: result.status, headers });
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  };
}

function betaHeader(headers: HeadersInit | undefined): string | null {
  try {
    const value = new Headers(headers).get('anthropic-beta');
    if (!value || value.length > 512) return null;
    const tokens = value.split(',').map((token) => token.trim());
    return tokens.every((token) => /^[a-z0-9-]+$/.test(token)) ? tokens.join(',') : null;
  } catch {
    // A malformed header is never forwarded; the request still goes without it.
    return null;
  }
}
