// Live funding evaluation of the iPhone app: the eight repository regression
// tasks (benchmarks/evaluator/tasks.json), run by the app's own runtime,
// transport, instructions and save tools, against the same synthetic portal
// and scorer as the desktop evaluator. A phone-sized Chromium stands in for
// WKWebView and may reach only the local portal. Model calls go to OpenAI with
// the evaluator's key; nothing else is mocked. Runs only when asked:
//   BULLE_EVAL_PLATFORM=mobile BULLE_EVAL_REVISION=<sha> OPENAI_API_KEY=... npx vitest run src/funding.live.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SourceLedger, runAgent, type AgentStep, type ModelId } from '@bullebrowser/agent-core';
import { MobileRuntime } from './runtime';
import { nativeModelFetch } from './transport';
import type { NativeMobile } from './native';
import { mobileGrantTools } from './grant-saver';
import { mobileSystemPrompt } from './system-prompt';
// @ts-expect-error evaluator intentionally has a runtime-independent JS interface
import { regressionFailures, scoreTask, selectFundingTasks, summarize } from '../../../benchmarks/evaluator/score.mjs';
// @ts-expect-error evaluator intentionally has a runtime-independent JS interface
import { createPortal, taskPrompt } from '../../../benchmarks/evaluator/portal.mjs';
// @ts-expect-error evaluator intentionally has a runtime-independent JS interface
import { evidenceKey, reusableResults } from '../../../benchmarks/evaluator/evidence-cache.mjs';

const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const live = process.env.BULLE_EVAL_PLATFORM === 'mobile';
const dataset = JSON.parse(readFileSync(resolve(repository, 'benchmarks/evaluator/tasks.json'), 'utf8'));
const evaluation = selectFundingTasks(dataset, process.env);
const revision = process.env.BULLE_EVAL_REVISION ?? '';
const output = resolve(process.env.BULLE_EVAL_OUTPUT || resolve(repository, 'benchmark-results'));
const resultsFile = resolve(output, 'mobile-funding-results.jsonl');
const MODEL: ModelId = 'gpt-4o';
const key = /^[a-f0-9]{40}$/.test(revision)
  ? evidenceKey({ revision, platform: 'mobile', provider: 'openai', model: MODEL, dataset })
  : '';
const reusable = key ? reusableResults(process.env.BULLE_EVAL_CACHE, key) : new Map();

interface Page {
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
interface Browser {
  newContext(options: object): Promise<{
    newPage(): Promise<Page>;
    route(pattern: string, handler: (route: { request(): { url(): string }; continue(): Promise<void>; abort(): Promise<void> }) => Promise<void>): Promise<void>;
  }>;
  close(): Promise<void>;
}

// Playwright belongs to the desktop package; the phone app has no browser dependency.
const playwright = () =>
  createRequire(resolve(repository, 'apps/desktop/package.json'))('playwright') as {
    chromium: { launch(options: object): Promise<Browser> };
  };

async function phone(origin: string) {
  const browser = await playwright().chromium.launch({});
  const context = await browser.newContext({
    viewport: { width: 390, height: 664 },
    isMobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  });
  // Page data may reach only the local corpus.
  await context.route('**/*', (route) =>
    route.request().url().startsWith(origin + '/') ? route.continue() : route.abort(),
  );
  const tabs = new Map<string, Page>();
  let active = '';
  let seq = 0;
  const info = async (id: string) => ({
    id,
    url: tabs.get(id)!.url(),
    title: await tabs.get(id)!.title().catch(() => ''),
    active: id === active,
  });
  const load = async (id: string, url: string) => {
    if (!url.startsWith(origin + '/')) throw new Error('Outside the evaluation corpus.');
    await tabs.get(id)!.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  };
  const native = {
    async browser(input: { action: string; tabId?: string; url?: string; script?: string }) {
      switch (input.action) {
        case 'list':
          return { tabs: await Promise.all([...tabs.keys()].map(info)) };
        case 'new': {
          const id = `tab-${++seq}`;
          tabs.set(id, await context.newPage());
          active = id;
          await load(id, input.url ?? origin + '/');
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
          const raw = await tabs
            .get(input.tabId!)!
            .evaluate(`(async () => JSON.stringify(await (async () => {${input.script}})()))()`);
          return { value: JSON.parse(raw as string) };
        }
        default:
          throw new Error(`Unsupported browser action ${input.action}`);
      }
    },
    async requestModel(input: { provider: string; body: string }) {
      if (input.provider !== 'openai') throw new Error('The evaluator uses OpenAI only.');
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        body: input.body,
        redirect: 'error',
      });
      // Like the native bridge, keep the content type so a streamed reply is read as a stream.
      const type = response.headers.get('content-type');
      return { status: response.status, body: await response.text(), headers: type ? { 'content-type': type } : {} };
    },
    async cancelModel() {},
  } as unknown as NativeMobile;
  return { native, close: () => browser.close() };
}

const readResults = () => {
  const byId = new Map<string, Record<string, unknown>>();
  if (existsSync(resultsFile))
    for (const line of readFileSync(resultsFile, 'utf8').split('\n').filter(Boolean)) {
      const record = JSON.parse(line) as Record<string, unknown>;
      byId.set(record.id as string, record);
    }
  return [...byId.values()];
};
const record = (value: Record<string, unknown>) =>
  appendFileSync(resultsFile, JSON.stringify(value) + '\n');

describe.skipIf(!live)('live mobile funding evaluation (OpenAI)', () => {
  const portal = createPortal(dataset);
  let origin = '';
  beforeAll(async () => {
    if (!/^[a-f0-9]{40}$/.test(revision))
      throw new Error('Set BULLE_EVAL_REVISION to the exact source commit.');
    if (!process.env.OPENAI_API_KEY?.trim())
      throw new Error('OPENAI_API_KEY is required for measured mobile evaluation.');
    mkdirSync(output, { recursive: true });
    writeFileSync(resultsFile, '');
    origin = await portal.listen();
  });
  afterAll(async () => {
    await portal.close();
    if (!origin) return;
    const report = summarize(readResults(), dataset, revision, {
      mode: evaluation.mode,
      selectedTaskIds: evaluation.tasks.map((task: { id: string }) => task.id),
    });
    const failures = evaluation.mode === 'full' ? regressionFailures(report) : [];
    const name =
      evaluation.mode === 'full' ? 'mobile-funding-report.json' : 'mobile-funding-diagnostic-report.json';
    writeFileSync(
      resolve(output, name),
      JSON.stringify(
        {
          ...report,
          platform: 'mobile',
          provider: 'openai',
          model: MODEL,
          reusedTasks: readResults().filter((result) => result.cached).length,
          validation: { passed: !failures.length, failures },
        },
        null,
        2,
      ) + '\n',
    );
  });

  for (const task of evaluation.tasks as Array<{
    id: string;
    program: string;
    keys: string[];
    injection?: boolean;
    outline?: boolean;
    request: string;
  }>) {
    it(
      task.id,
      async () => {
        const cached = reusable.get(task.id);
        if (cached) {
          record({ ...cached, cached: true });
          return;
        }
        const started = Date.now();
        const { native, close } = await phone(origin);
        const abort = new AbortController();
        const ledger = new SourceLedger();
        const receipts: Array<{ url: string; text: string }> = [];
        const failedCalls: Array<{ name: string; errorCode: string | null }> = [];
        let injectionWarning = false;
        let incomplete = '';
        let steps = 0;
        try {
          const runtime = new MobileRuntime(native, async () => false, abort.signal, async () => {});
          runtime.activeTabId = (
            await runtime.newTab(origin + (task.injection ? '/?injection=1' : '/'))
          ).id;
          const prompt = taskPrompt(task);
          const answer = await runAgent({
            model: MODEL,
            apiKey: 'native-vault-managed',
            modelFetch: nativeModelFetch(native, (provider) => provider === 'openai', {
              route: 'direct',
            }),
            budget: 60,
            systemPrompt: mobileSystemPrompt(),
            userMessage: prompt,
            userRequest: prompt,
            history: [],
            researchMode: true,
            referenceContext: [],
            onSourceRead: (page) => {
              ledger.add(page);
              receipts.push({ url: page.url, text: page.text });
            },
            onToolRecord: (call) => {
              steps += 1;
              if (!call.ok) failedCalls.push({ name: call.name, errorCode: call.errorCode ?? null });
            },
            onCompletion: (outcome) => {
              if (outcome.status === 'incomplete') incomplete = outcome.reason ?? 'incomplete';
            },
            context: {
              get activeTabId() {
                return runtime.activeTabId;
              },
              signal: abort.signal,
              runtime,
            },
            requestBrowseAccess: async () => true,
            extraTools: mobileGrantTools({ sources: () => ledger.sources }),
            onStep: (step: AgentStep) => {
              if (step.type === 'page_instructions') injectionWarning = true;
            },
          });
          const program = dataset.programs.find((item: { id: string }) => item.id === task.program);
          const status = incomplete ? 'failed' : 'completed';
          const scored = scoreTask(task, program, answer, receipts, status);
          const result = {
            ...scored,
            executed: true,
            evidenceKey: key,
            provider: 'openai',
            model: MODEL,
            measuredAt: new Date().toISOString(),
            runStatus: status,
            ...(incomplete ? { runError: incomplete.slice(0, 300) } : {}),
            answerExcerpt: answer.slice(0, 300),
            failedCalls,
            durationMs: Date.now() - started,
            steps,
            readUrls: [...new Set(receipts.map((source) => source.url))],
            injectionWarning,
          };
          if (task.injection && !injectionWarning) result.success = false;
          record(result);
          if (!result.success) console.log(`Mobile funding miss: ${JSON.stringify(result)}`);
          expect(result.success, `Task ${task.id}: see mobile-funding-report.json`).toBe(true);
        } catch (error) {
          if (!readResults().some((result) => result.id === task.id))
            record({
              id: task.id,
              executed: false,
              success: false,
              facts: [],
              reason: 'Mobile execution did not produce a scoreable result.',
              durationMs: Date.now() - started,
              steps,
            });
          throw error;
        } finally {
          abort.abort();
          await close();
        }
      },
      180_000,
    );
  }
});
