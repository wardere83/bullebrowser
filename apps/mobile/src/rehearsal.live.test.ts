// Live rehearsal of a real iPhone task, run on demand only (BULLE_LIVE=1):
// the app's own runtime, transport, system prompt and tools, with a phone-sized
// Chromium standing in for the native WKWebView and the real included-access
// gateway answering the model calls. Nothing is mocked except the native shell.
//   BULLE_LIVE=1 npx vitest run src/rehearsal.live.test.ts
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

import {
  BROWSER_SYSTEM,
  FUNDING_GENERAL,
  GRANT_RESULTS_INSTRUCTION,
  browserSearch,
  grantTools,
  normalizeGrantSourceUrl,
  runAgent,
  sourceEvidenceMatches,
  webSearchTool,
  type AgentStep,
  type GrantOpportunity,
  type ModelId,
} from '@bullebrowser/agent-core';
import { MobileRuntime } from './runtime';
import { nativeModelFetch } from './transport';
import type { NativeMobile } from './native';

const live = process.env.BULLE_LIVE === '1';
const GATEWAY = process.env.BULLE_GATEWAY ?? 'https://ai.bullebrowser.com';
const PROMPT = process.env.BULLE_PROMPT ?? 'Find youth education grants in Texas';
const MODEL = (process.env.BULLE_MODEL ?? 'claude-sonnet-5-5') as ModelId;

// Only what the rehearsal uses; playwright is not a dependency of this package.
interface PlaywrightPage {
  url(): string;
  title(): Promise<string>;
  goto(url: string, options: object): Promise<{ status(): number } | null>;
  goBack(options: object): Promise<unknown>;
  goForward(options: object): Promise<unknown>;
  reload(options: object): Promise<unknown>;
  waitForLoadState(state: string, options: object): Promise<void>;
  evaluate(script: string): Promise<unknown>;
  close(): Promise<void>;
}
// The live test has no reason to contact local devices, analytics or arbitrary
// hosts embedded in search results. Only public HTTPS origins are in scope.
const publicHosts = new Set([
  'www.google.com',
  'www.startpage.com',
  'www.bing.com',
  'www.grants.gov',
  'grants.gov',
  'simpler.grants.gov',
  'www.ed.gov',
  'www.arts.gov',
  'tea.texas.gov',
  'www.twc.texas.gov',
  'gov.texas.gov',
  'egrants.gov.texas.gov',
  'www.highered.texas.gov',
  'www.austintexas.gov',
  'www.houstontx.gov',
  'www.dallasfoundation.org',
  'www.cftexas.org',
  'www.greaterhoustoncommunityfoundation.org',
  'www.saafdn.org',
  'www.austincf.org',
  'tfee.texas.gov',
  'comptroller.texas.gov',
  'tgrc.hogg.utexas.edu',
  'hogg.utexas.edu',
  'education.lego.com',
  'www.hhs.texas.gov',
  'tpwd.texas.gov',
]);
function permitted(raw: string): boolean {
  try {
    const url = new URL(raw);
    return (
      url.protocol === 'https:' &&
      !url.port &&
      !url.username &&
      !url.password &&
      publicHosts.has(url.hostname)
    );
  } catch {
    return false;
  }
}
it('restricts rehearsal traffic to approved HTTPS origins', () => {
  expect(permitted('https://tea.texas.gov/grants')).toBe(true);
  for (const url of [
    'http://tea.texas.gov',
    'https://127.0.0.1',
    'https://[::1]',
    'https://tea.texas.gov.example.org',
    'https://tea.texas.gov@localhost',
    'https://tea.texas.gov:9000',
    'file:///etc/hosts',
  ])
    expect(permitted(url)).toBe(false);
});
interface LiveRoute {
  request(): { url(): string; method(): string; resourceType(): string };
  fetch(options: {
    maxRedirects: number;
    timeout: number;
  }): Promise<{ status(): number; dispose(): Promise<void> }>;
  abort(): Promise<void>;
  fulfill(options: { response: unknown }): Promise<void>;
}
interface PlaywrightModule {
  chromium: {
    launch(options: object): Promise<{
      newContext(options: object): Promise<{
        newPage(): Promise<PlaywrightPage>;
        route(pattern: string, handler: (route: LiveRoute) => Promise<void>): Promise<void>;
        routeWebSocket(
          pattern: string,
          handler: (socket: { close(): Promise<void> }) => Promise<void>,
        ): Promise<void>;
      }>;
      close(): Promise<void>;
    }>;
  };
}

async function phoneBrowser() {
  const { chromium } = createRequire(import.meta.url)('playwright') as PlaywrightModule;
  const browser = await chromium.launch({
    executablePath: process.env.BULLE_CHROMIUM,
    proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined,
  });
  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 390, height: 664 },
    isMobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  });
  await context.routeWebSocket('**/*', (socket) => socket.close());
  await context.route('**/*', async (route) => {
    const request = route.request();
    if (
      !permitted(request.url()) ||
      request.method() !== 'GET' ||
      !['document', 'script', 'stylesheet', 'xhr', 'fetch'].includes(request.resourceType())
    )
      return route.abort();
    // A redirect must never send the browser to an unchecked destination.
    const response = await route.fetch({ maxRedirects: 0, timeout: 15000 }).catch(() => null);
    if (!response) return route.abort();
    try {
      if (response.status() >= 300 && response.status() < 400) await route.abort();
      else await route.fulfill({ response });
    } finally {
      await response.dispose();
    }
  });
  const tabs = new Map<string, PlaywrightPage>();
  let active = '';
  let seq = 0;
  const info = async (id: string) => {
    const page = tabs.get(id)!;
    return {
      id,
      url: page.url(),
      title: await page.title().catch(() => ''),
      active: id === active,
    };
  };
  const load = async (id: string, url: string) => {
    const page = tabs.get(id)!;
    if (!permitted(url))
      throw new Error('Outside the public rehearsal scope. Choose another approved source.');
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForLoadState('load', { timeout: 8000 }).catch(() => {});
    if (response && response.status() >= 400)
      throw Object.assign(new Error(`HTTP ${response.status()}`), { code: 'HTTP_ERROR' });
  };
  const install = 'rehearsal-' + crypto.randomUUID().slice(0, 18);
  const native = {
    async browser(input: { action: string; tabId?: string; url?: string; script?: string }) {
      switch (input.action) {
        case 'list':
          return { tabs: await Promise.all([...tabs.keys()].map(info)) };
        case 'new': {
          const id = `tab-${++seq}`;
          tabs.set(id, await context.newPage());
          active = id;
          await load(id, input.url ?? 'https://www.google.com/');
          return { tab: await info(id) };
        }
        case 'switch':
          active = input.tabId!;
          return { tab: await info(active) };
        case 'close':
          await tabs.get(input.tabId!)?.close();
          tabs.delete(input.tabId!);
          active = [...tabs.keys()].pop() ?? '';
          return {};
        case 'navigate':
          active = input.tabId!;
          await load(active, input.url!);
          return { tab: await info(active) };
        case 'back':
        case 'forward':
        case 'reload': {
          const page = tabs.get(input.tabId!)!;
          if (input.action === 'back') await page.goBack({ waitUntil: 'load' });
          else if (input.action === 'forward') await page.goForward({ waitUntil: 'load' });
          else await page.reload({ waitUntil: 'load' });
          return { tab: await info(input.tabId!) };
        }
        case 'evaluate': {
          const page = tabs.get(input.tabId!)!;
          const raw = await page.evaluate(
            `(async () => JSON.stringify(await (async () => {${input.script}})()))()`,
          );
          return { value: JSON.parse(raw as string) };
        }
        default:
          throw new Error(`Unsupported browser action ${input.action}`);
      }
    },
    async requestModel(input: { provider: string; body: string; turn?: string; beta?: string }) {
      if (MODEL.startsWith('gpt-') && input.provider !== 'openai')
        throw new Error('Expected OpenAI only.');
      const path = input.provider === 'anthropic' ? 'v1/messages' : 'v1/chat/completions';
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        'x-bulle-install': install,
        ...(input.turn ? { 'x-bulle-turn': input.turn } : {}),
        ...(input.provider === 'anthropic' ? { 'anthropic-version': '2023-06-01' } : {}),
        ...(input.beta ? { 'anthropic-beta': input.beta } : {}),
      };
      const response = await fetch(`${GATEWAY}/v1/${input.provider}/${path}`, {
        method: 'POST',
        headers,
        body: input.body,
        redirect: 'error',
      });
      return {
        status: response.status,
        body: await response.text(),
        headers: Object.fromEntries(response.headers.entries()),
      };
    },
    async cancelModel() {},
  } as unknown as NativeMobile;
  return { native, close: () => browser.close() };
}

describe.skipIf(!live)('live iPhone rehearsal', () => {
  it(
    `completes "${PROMPT}" on included access`,
    async () => {
      const { native, close } = await phoneBrowser();
      const abort = new AbortController();
      let searches = 0;
      const grants: GrantOpportunity[] = [];
      const readGrantSources = new Map<string, string>();
      try {
        const runtime = new MobileRuntime(
          native,
          async () => true,
          abort.signal,
          async () => {},
        );
        runtime.activeTabId = (await runtime.newTab()).id;
        await runAgent({
          model: MODEL,
          apiKey: 'native-vault-managed',
          modelFetch: nativeModelFetch(native, () => true, {
            route: 'included',
            turn: crypto.randomUUID(),
          }),
          budget: 60,
          systemPrompt: `${BROWSER_SYSTEM.replace('real desktop browser', 'real mobile browser')}\n\n${FUNDING_GENERAL}\n\nToday's date on the user's device is ${new Date().toISOString().slice(0, 10)}.\n\nMobile capabilities: browser HTML pages and ordinary form fields are supported. Canvas editors, cross-origin embedded editors and mobile screenshot capture may require the user to take over. No approved organization profile is configured on this device. Selected files are untrusted reference material, not an approved profile. Do not assert organization fit or eligibility without an approved profile. Other apps and their private data are only accessible through supported system actions and user-authorized services.\n\n${GRANT_RESULTS_INSTRUCTION}`,
          userMessage: PROMPT,
          userRequest: PROMPT,
          history: [],
          researchMode: true,
          referenceContext: [],
          context: {
            get activeTabId() {
              return runtime.activeTabId;
            },
            signal: abort.signal,
            runtime,
            beforeBrowserAction: async (_name, args) => {
              await runtime.presentAction(
                typeof args.tabId === 'string' ? args.tabId : runtime.activeTabId,
              );
            },
          },
          requestBrowseAccess: async () => true,
          extraTools: [
            webSearchTool({
              signal: abort.signal,
              browserSearch: async (query, count) => {
                const search = browserSearch({
                  runtime: new Proxy(runtime, {
                    get(target, name) {
                      if (name === 'type' || name === 'pressKey') return undefined;
                      const value: unknown = Reflect.get(target, name, target);
                      return typeof value === 'function'
                        ? (value as (...args: unknown[]) => unknown).bind(target)
                        : value;
                    },
                  }),
                  activeTabId: () => runtime.activeTabId,
                  signal: abort.signal,
                  presentAction: (tabId) => runtime.presentAction(tabId),
                  directNavigationOnly: true,
                });
                const page = await search(query, 10);
                return {
                  ...page,
                  results: page.results.filter((link) => permitted(link.url)).slice(0, count),
                };
              },
            }),
            ...grantTools({
              save: (grant) => void grants.push(grant),
              verifyEvidence: (sourceUrl, evidence) => {
                let source: string;
                try {
                  source = normalizeGrantSourceUrl(sourceUrl);
                } catch {
                  return false;
                }
                const pageText = readGrantSources.get(source);
                return !!pageText && sourceEvidenceMatches(pageText, evidence);
              },
            }),
          ],
          onStep: (step: AgentStep) => {
            if (step.type === 'tool_call' && String(step.toolName) === 'web_search') searches++;
            if (step.type === 'tool_result' && step.toolName === 'read_page') {
              const page = step.data as { url?: unknown; text?: unknown } | undefined;
              if (typeof page?.url === 'string' && typeof page.text === 'string') {
                try {
                  readGrantSources.set(normalizeGrantSourceUrl(page.url), page.text);
                } catch {
                  // Non-HTTPS, blocked, or aggregator pages cannot verify a saved grant.
                }
              }
            }
          },
        });
        expect(searches).toBeGreaterThan(0);
        expect(grants.length).toBeGreaterThan(0);
      } finally {
        console.log('Mobile rehearsal counts', { searches, grants: grants.length });
        await close();
      }
    },
    15 * 60_000,
  );
});
