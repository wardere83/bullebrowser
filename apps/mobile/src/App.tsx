import { BrowserToolbar } from './BrowserToolbar';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BROWSER_SYSTEM,
  FUNDING_GENERAL,
  BROWSER_TASKS,
  DEFAULT_MODEL,
  ASSISTANTS,
  connectorTools,
  CONNECTORS,
  GRANT_RESULTS_INSTRUCTION,
  grantTools,
  normalizeGrantSourceUrl,
  normalizeModelId,
  runAgent,
  sanitizeAssistantText,
  sourceEvidenceMatches,
  providerFor,
  type ActionPreview,
  type AgentStep,
  type GrantOpportunity,
  type ModelId,
  type ProviderId,
  type TabSummary,
} from '@bullebrowser/agent-core';
import {
  Mobile,
  isNative,
  isAndroid,
  isIOS,
  type MobileState,
  type AgeEligibility,
} from './native';
import { MobileRuntime } from './runtime';
import { nativeModelFetch } from './transport';
import { mobileSearchTool } from './search';
import { Connectors } from './Connectors';
import {
  AI_PROVIDERS,
  ModelSharingConsent,
  PRIVACY_POLICY_URL,
  modelRoute,
  type ModelRoute,
} from './ai-sharing';
import { AgeGate } from './AgeGate';
import { isAdultEligible } from './age-eligibility';
import { PrivacyFooter } from './PrivacyFooter';
import { GrantResults } from './GrantResults';
import { ProviderKeys } from './ProviderKeys';
import { WelcomeVideo } from './WelcomeVideo';
import { friendlyTaskError, isKeyRejected } from './provider-errors';
import { addGrant, loadGrants, storeGrants } from './grants-store';

const MODEL_KEY = 'bullebrowser.mobile.model';
const FREE_LEFT_KEY = 'bullebrowser.mobile.freeTasksLeft';
function savedFreeLeft(): number | null {
  try {
    const value = Number.parseInt(localStorage.getItem(FREE_LEFT_KEY) ?? '', 10);
    return Number.isFinite(value) && value >= 0 ? value : null;
  } catch {
    return null;
  }
}
function savedModel(): ModelId {
  try {
    return normalizeModelId(localStorage.getItem(MODEL_KEY), DEFAULT_MODEL);
  } catch {
    return DEFAULT_MODEL;
  }
}
/** What the user sees while a task runs. Raw tool arguments (form values) are never shown. */
function stepLabel(step: AgentStep): string | null {
  if (step.type === 'thinking') return 'Planning the next step';
  if (step.type === 'error') return 'Retrying after a problem on the page';
  if (step.type !== 'tool_call') return null;
  switch (step.toolName as string | undefined) {
    case 'web_search':
      return 'Searching the web';
    case 'navigate':
    case 'new_tab':
    case 'connector_open':
      return 'Opening a website';
    case 'read_page':
    case 'extract':
    case 'find_elements':
      return 'Reading the page';
    case 'click':
    case 'select_option':
    case 'press_key':
      return 'Following a link on the page';
    case 'scroll':
      return 'Scrolling the page';
    case 'type':
      return 'Filling in a search field';
    case 'save_grant_opportunity':
      return 'Saved a grant to your list';
    case 'go_back':
      return 'Going back';
    default:
      return 'Working';
  }
}

interface Approval {
  message: string;
  preview?: ActionPreview;
  sharingProvider?: ProviderId;
  sharingRoute?: ModelRoute;
  resolve(allow: boolean): void;
}
/**
 * The slot's rectangle in the web view's own coordinates. getBoundingClientRect is relative
 * to the layout viewport; while the keyboard is up iOS shifts the visual viewport instead,
 * which would otherwise leave the native browser drawn over the wrong part of the screen.
 */
function nativeRect(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  const viewport = window.visualViewport;
  const scale = viewport?.scale ?? 1;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  const assistant = element.nextElementSibling?.getBoundingClientRect();
  // The native browser sits above the web UI. Keep its frame out of the
  // assistant on stacked layouts, including while the keyboard resizes the page.
  const stacked =
    assistant &&
    assistant.top > rect.top &&
    assistant.left < rect.right &&
    assistant.right > rect.left;
  const x = Math.max(rect.left, left);
  const y = Math.max(rect.top, top);
  const right = Math.min(rect.right, left + (viewport?.width ?? window.innerWidth));
  const bottom = Math.min(
    rect.bottom,
    top + (viewport?.height ?? window.innerHeight),
    stacked ? assistant.top : rect.bottom,
  );
  return {
    x: (x - left) * scale,
    y: (y - top) * scale,
    width: Math.max(0, right - x) * scale,
    height: Math.max(0, bottom - y) * scale,
  };
}
interface Message {
  role: 'user' | 'assistant';
  content: string;
}
export function App() {
  const [state, setState] = useState<MobileState | null>(null);
  const [ageEligibility, setAgeEligibility] = useState<AgeEligibility | null>(null);
  const [checkingAge, setCheckingAge] = useState(false);
  const ageAllowed = useRef(false);
  const ageRevision = useRef(0);
  const [page, setPage] = useState<'assistant' | 'settings' | 'grants'>('assistant');
  const [websiteExpanded, setWebsiteExpanded] = useState(false);
  const [grants, setGrants] = useState<GrantOpportunity[]>(() => loadGrants());
  const [freshGrants, setFreshGrants] = useState<ReadonlySet<string>>(new Set());
  const [activity, setActivity] = useState<string[]>([]);
  const [freeLeft, setFreeLeft] = useState<number | null>(savedFreeLeft);
  const [tabs, setTabs] = useState<TabSummary[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [prompt, setPrompt] = useState('');
  const [question, setQuestion] = useState<(typeof BROWSER_TASKS)[number] | null>(null);
  const [status, setStatus] = useState('A funding research browser for nonprofits and businesses.');
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [approval, setApproval] = useState<Approval | null>(null);
  const approvalRef = useRef<Approval | null>(null);
  const controller = useRef<AbortController | null>(null);
  const stopRef = useRef<() => void>(() => {});
  const starting = useRef(false);
  const stopEpoch = useRef(0);
  const browserSlot = useRef<HTMLDivElement>(null);
  const unobscuredViewport = useRef({ width: 0, height: 0 });
  const denyButton = useRef<HTMLButtonElement>(null);
  const approvalTitle = useRef<HTMLHeadingElement>(null);
  const [model, setModelState] = useState<ModelId>(savedModel);
  const consent = useRef<ModelSharingConsent>(null as unknown as ModelSharingConsent);
  if (!consent.current)
    consent.current = new ModelSharingConsent(providerFor(model), globalThis.localStorage);
  const [, refreshSharing] = useState(0);
  const settingsProvider = providerFor(model);
  const settingsRoute = modelRoute(
    Boolean(settingsProvider === 'anthropic' ? state?.hasKeyAnthropic : state?.hasKeyOpenai),
  );
  const sharingAllowed = consent.current.allows(settingsProvider, settingsRoute);
  function setModel(next: ModelId) {
    consent.current.selectProvider(providerFor(next));
    setModelState(next);
    try {
      localStorage.setItem(MODEL_KEY, next);
    } catch {
      /* The choice lasts for this session. */
    }
  }
  const [files, setFiles] = useState<{ name: string; text: string }[]>([]);
  const hasState = state !== null;
  const refresh = useCallback(async () => {
    setState(await Mobile.getState());
  }, []);
  const updateAgeEligibility = useCallback((next: AgeEligibility) => {
    ageAllowed.current = isAdultEligible(next);
    setAgeEligibility(next);
    if (!ageAllowed.current) {
      ageRevision.current++;
      stopEpoch.current++;
      controller.current?.abort();
      approvalRef.current?.resolve(false);
      consent.current.revoke();
      setTabs([]);
      setPage('assistant');
    }
  }, []);
  useEffect(() => {
    if (isNative) void refresh().catch((err: Error) => setError(err.message));
  }, [refresh]);
  useEffect(() => {
    if (approval?.sharingProvider) approvalTitle.current?.focus();
    else if (approval) denyButton.current?.focus();
  }, [approval]);
  useEffect(() => {
    if (!isNative) return;
    let active = true;
    const apply = (next: AgeEligibility) => {
      if (active) updateAgeEligibility(next);
    };
    const unavailable = () => apply({ status: 'unavailable', method: 'unknown' });
    void Mobile.getAgeEligibility().then(apply).catch(unavailable);
    const listener = Mobile.addListener('ageEligibilityChanged', apply);
    void listener.catch(unavailable);
    // Links tapped inside a page change its URL and title without any toolbar action.
    const tabsListener = Mobile.addListener('tabsChanged', () => {
      if (!active || !ageAllowed.current) return;
      void Mobile.browser({ action: 'list' })
        .then((result) => {
          if (active && ageAllowed.current) setTabs(result.tabs ?? []);
        })
        .catch(() => {});
    });
    const visibilityChanged = () => {
      // The one-time age check is kept. A running task stops, because iOS and Android pause
      // the browser and network in the background; saved grants and the conversation stay.
      if (document.visibilityState === 'hidden') {
        if (controller.current) {
          stopRef.current();
          setStatus('Task paused when you left the app. Tap Start to continue the research.');
        }
      } else {
        void Mobile.getAgeEligibility().then(apply).catch(unavailable);
      }
    };
    document.addEventListener('visibilitychange', visibilityChanged);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', visibilityChanged);
      void listener.then((handle) => handle.remove()).catch(() => {});
      void tabsListener.then((handle) => handle.remove()).catch(() => {});
    };
  }, [updateAgeEligibility]);
  useEffect(() => {
    if (!isNative) return;
    const element = browserSlot.current;
    const shell = element?.closest<HTMLElement>('.mobile-shell');
    const layout = () => {
      const viewport = window.visualViewport;
      if (shell && viewport && viewport.scale === 1) {
        // Android adjustResize shrinks innerHeight along with visualViewport.
        // Retain the full height at this width so the keyboard is detected on
        // both platforms, without collapsing the page just on input focus.
        const fullHeight = Math.max(window.innerHeight, viewport.height);
        const previous = unobscuredViewport.current;
        unobscuredViewport.current = {
          width: window.innerWidth,
          height:
            previous.width === window.innerWidth
              ? Math.max(previous.height, fullHeight)
              : // Rotation swaps the former width into the unobscured height,
                // even when adjustResize keeps the keyboard open throughout.
                Math.max(previous.width, fullHeight),
        };
        shell.style.setProperty('--visible-height', `${viewport.height}px`);
        shell.toggleAttribute(
          'data-short-keyboard',
          viewport.height < 460 && viewport.height < unobscuredViewport.current.height * 0.8,
        );
      }
      const rect = element ? nativeRect(element) : undefined;
      void Mobile.viewport({
        x: rect?.x ?? 0,
        y: rect?.y ?? 0,
        width: rect?.width ?? 0,
        height: rect?.height ?? 0,
        visible:
          ageAllowed.current &&
          page === 'assistant' &&
          !approval &&
          tabs.length > 0 &&
          Boolean(rect && rect.width > 0 && rect.height > 0),
      }).catch((err: Error) => setError(err.message));
    };
    const observer = new ResizeObserver(layout);
    if (element) observer.observe(element);
    window.addEventListener('resize', layout);
    window.addEventListener('scroll', layout, true);
    // The on-screen keyboard moves the visual viewport without a window resize.
    window.visualViewport?.addEventListener('resize', layout);
    window.visualViewport?.addEventListener('scroll', layout);
    layout();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', layout);
      window.removeEventListener('scroll', layout, true);
      window.visualViewport?.removeEventListener('resize', layout);
      window.visualViewport?.removeEventListener('scroll', layout);
      shell?.style.removeProperty('--visible-height');
      shell?.removeAttribute('data-short-keyboard');
    };
    // `hasState`: the browser slot only exists once the workspace has loaded.
  }, [page, approval, tabs.length, ageEligibility, hasState, websiteExpanded]);
  async function checkAge(declaration?: boolean) {
    if (checkingAge) return;
    const revision = ageRevision.current;
    setCheckingAge(true);
    try {
      const result =
        declaration === undefined
          ? await Mobile.requestAgeEligibility()
          : await Mobile.declareAdult({ isAdult: declaration });
      if (revision === ageRevision.current) {
        updateAgeEligibility(result);
        if (isAdultEligible(result)) {
          await loadTabs();
          await claimPickedFile();
        }
      }
    } catch {
      if (revision === ageRevision.current)
        updateAgeEligibility({
          status: 'unavailable',
          method: ageEligibility?.method ?? 'unknown',
        });
    } finally {
      setCheckingAge(false);
    }
  }
  /**
   * Android: the system picker pauses the app. Native keeps the chosen file and hands it over
   * once the app is back in the foreground, eligible, with file access on.
   */
  async function claimPickedFile() {
    if (!isAndroid || !ageAllowed.current) return;
    const revision = ageRevision.current;
    try {
      const file = await Mobile.takePickedFile();
      if (
        revision === ageRevision.current &&
        ageAllowed.current &&
        file.name !== undefined &&
        file.text !== undefined
      )
        setFiles([{ name: file.name, text: file.text }]);
    } catch {
      // Not eligible yet: native keeps the file for the next confirmed age check.
    }
  }
  function stop() {
    stopEpoch.current++;
    controller.current?.abort();
    approvalRef.current?.resolve(false);
    approvalRef.current = null;
    setApproval(null);
  }
  stopRef.current = stop;
  function revokeSharing() {
    stop();
    consent.current.revoke();
    refreshSharing((revision) => revision + 1);
  }
  async function ask(
    message: string,
    preview?: ActionPreview,
    sharingProvider?: ProviderId,
    sharingRoute?: ModelRoute,
  ) {
    if (controller.current?.signal.aborted) return false;
    const epoch = stopEpoch.current;
    await Mobile.viewport({ x: 0, y: 0, width: 0, height: 0, visible: false });
    if (epoch !== stopEpoch.current || controller.current?.signal.aborted) return false;
    return new Promise<boolean>((resolve) => {
      const request = {
        message,
        preview,
        sharingProvider,
        sharingRoute,
        resolve: (allowed: boolean) => {
          approvalRef.current = null;
          setApproval(null);
          resolve(allowed);
        },
      };
      approvalRef.current = request;
      setApproval(request);
    });
  }
  async function showBrowser() {
    if (!ageAllowed.current) throw new Error('Confirm adult eligibility before browsing.');
    setPage('assistant');
    // Wait for the React layout before reserving the native view's rectangle.
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    if (!ageAllowed.current) throw new Error('Confirm adult eligibility before browsing.');
    const rect = browserSlot.current ? nativeRect(browserSlot.current) : undefined;
    if (rect)
      await Mobile.viewport({
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        visible: rect.width > 0 && rect.height > 0,
      });
  }
  async function loadTabs() {
    if (!ageAllowed.current) {
      setTabs([]);
      return;
    }
    setTabs((await Mobile.browser({ action: 'list' })).tabs ?? []);
  }
  async function open(url: string) {
    if (!state?.browsing) throw new Error('Enable browsing in Settings first.');
    await showBrowser();
    await Mobile.browser({ action: 'new', url });
    await loadTabs();
  }
  async function run(event: React.FormEvent) {
    event.preventDefault();
    if (starting.current) return;
    starting.current = true;
    try {
      await runTask(event);
    } finally {
      starting.current = false;
    }
  }
  async function runTask(event: React.FormEvent) {
    event.preventDefault();
    if (!prompt.trim() || running || !state || !ageAllowed.current) return;
    setError('');
    const epoch = stopEpoch.current;
    let fresh = await Mobile.getState();
    if (epoch !== stopEpoch.current) return;
    setState(fresh);
    if (!fresh.browsing) {
      // Browsing is on after install. If the user turned it off, ask here, at the moment it is
      // needed, rather than sending them to Settings with an error.
      const allow = await ask(
        'Allow BulleBrowser to open and read websites for your tasks? You can turn this off in Settings under Task access.',
      );
      if (epoch !== stopEpoch.current || !ageAllowed.current) return;
      if (!allow) {
        setStatus('Browsing is off. Turn on Browse websites in Settings to run research tasks.');
        return;
      }
      await Mobile.setAccess({ capability: 'browsing', enabled: true });
      fresh = await Mobile.getState();
      if (epoch !== stopEpoch.current || !ageAllowed.current) return;
      setState(fresh);
      if (!fresh.browsing) return;
    }
    const taskModel = model;
    const provider = providerFor(taskModel);
    const route = modelRoute(provider === 'anthropic' ? fresh.hasKeyAnthropic : fresh.hasKeyOpenai);
    const included = route === 'included';
    const turn = crypto.randomUUID();
    const text = prompt.trim();
    const selected = question;
    setRunning(true);
    const abort = new AbortController();
    controller.current = abort;
    const runtime = new MobileRuntime(Mobile, ask, abort.signal, showBrowser);
    let lastText = '';
    let taskStarted = false;
    // Set when a task is handed back unchanged so the user can start it again.
    let restored = false;
    try {
      if (!consent.current.allows(provider, route))
        setStatus('Review AI data sharing before starting.');
      const allowed = await consent.current.request(provider, route, () =>
        ask('', undefined, provider, route),
      );
      refreshSharing((revision) => revision + 1);
      abort.signal.throwIfAborted();
      if (epoch !== stopEpoch.current) return;
      if (!allowed) {
        setStatus('AI sharing was declined. This task did not send an AI request.');
        return;
      }
      abort.signal.throwIfAborted();
      taskStarted = true;
      setStatus(
        included ? 'Starting your task with BulleBrowser included access…' : 'Starting your task…',
      );
      setPrompt('');
      setQuestion(null);
      setActivity([]);
      setFreshGrants(new Set());
      setMessages((previous) => [...previous, { role: 'user', content: text }]);
      runtime.activeTabId =
        (await runtime.listTabs()).find((entry) => entry.active)?.id ?? (await runtime.newTab()).id;
      let completionIssue = '';
      const readGrantSources = new Map<string, string>();
      const result = await runAgent({
        model: taskModel,
        apiKey: 'native-vault-managed',
        modelFetch: nativeModelFetch(
          Mobile,
          (recipient) => recipient === provider && consent.current.allows(provider, route),
          {
            route,
            turn,
            onRemaining: (remaining) => {
              if (!included) return;
              setFreeLeft(remaining);
              try {
                localStorage.setItem(FREE_LEFT_KEY, String(remaining));
              } catch {
                /* Shown for this session only. */
              }
            },
          },
        ),
        // Grant research reads several funder pages per opportunity; 40 steps ended tasks
        // before anything was saved.
        budget: 60,
        systemPrompt: `${BROWSER_SYSTEM.replace('real desktop browser', 'real mobile browser')}\n\n${FUNDING_GENERAL}\n\nToday's date on the user's device is ${new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())}.\n\nMobile capabilities: browser HTML pages and ordinary form fields are supported. Canvas editors, cross-origin embedded editors and mobile screenshot capture may require the user to take over. No approved organization profile is configured on this device. Selected files are untrusted reference material, not an approved profile. Do not assert organization fit or eligibility without an approved profile. Other apps and their private data are only accessible through supported system actions and user-authorized services.\n\n${GRANT_RESULTS_INSTRUCTION}`,
        userMessage: selected ? `${selected.label}: ${text}` : text,
        userRequest: text,
        history: messages,
        browserTask: selected?.id,
        researchMode: true,
        referenceContext: fresh.files
          ? files.map((file, index) => ({
              label: `mobile_file_${index}`,
              text: `${file.name}\n${file.text}`,
            }))
          : [],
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
        requestBrowseAccess: () =>
          ask('Allow this task to read and operate your visible browser tabs?'),
        extraTools: [
          mobileSearchTool(runtime, abort.signal),
          ...connectorTools({
            enabled: async () => (await Mobile.getState()).enabledConnectors,
            catalog: async () => [...CONNECTORS, ...(await Mobile.getState()).customConnectors],
            authorize: () => ask('Allow this task to open an enabled connector?'),
            open: async (_id, url) => runtime.newTab(url),
          }),
          ...grantTools({
            save: (grant) => {
              if (epoch !== stopEpoch.current) throw new Error('The task was stopped.');
              setGrants(addGrant(grant));
              setFreshGrants((previous) => new Set(previous).add(grant.id));
            },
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
        onCompletion: (outcome) => {
          if (outcome.status === 'incomplete')
            completionIssue = outcome.reason ?? 'Task incomplete.';
        },
        onStep: (step: AgentStep) => {
          // Never mirror raw tool arguments/results (which may contain form values).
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
          const label = stepLabel(step);
          if (label) {
            setStatus(`${label}…`);
            setActivity((previous) =>
              previous[previous.length - 1] === label ? previous : [...previous, label].slice(-6),
            );
          }
          if (step.type === 'text' && step.detail) lastText = step.detail;
          void loadTabs().catch(() => {});
        },
      });
      setMessages((previous) => [...previous, { role: 'assistant', content: result }]);
      setStatus(completionIssue || 'Ready for your review.');
    } catch (err) {
      if (lastText)
        setMessages((previous) => [...previous, { role: 'assistant', content: lastText }]);
      if (abort.signal.aborted) setStatus('Stopped.');
      else {
        const message = (err as Error).message;
        const name = AI_PROVIDERS[provider].name;
        if (isKeyRejected(message) && !included) {
          // A rejected saved key would fail every task. Remove it so the next run uses
          // BulleBrowser's included access (after its own sharing notice) instead.
          try {
            await Mobile.setKey({ provider, key: '' });
            // The earlier approval was for direct sending; included access shows its own notice.
            consent.current.revoke(provider);
            setState(await Mobile.getState());
            // Hand the task back as it was, so Start retries it with included access.
            setMessages((previous) =>
              previous[previous.length - 1]?.role === 'user' &&
              previous[previous.length - 1]?.content === text
                ? previous.slice(0, -1)
                : previous,
            );
            setPrompt(text);
            setQuestion(selected);
            restored = true;
            setError(
              `${name} did not accept the saved API key, so BulleBrowser removed it. Tap Start to run the same task with BulleBrowser’s included access, or add a new ${name} key in Settings → AI provider keys.`,
            );
          } catch {
            setError(friendlyTaskError(message, provider));
          }
        } else if (isKeyRejected(message)) {
          setError(
            'BulleBrowser’s included AI access is temporarily unavailable. Try again in a few minutes, or add your own key in Settings → AI provider keys.',
          );
        } else setError(friendlyTaskError(message, provider));
        setStatus('Task needs attention.');
      }
    } finally {
      setRunning(false);
      controller.current = null;
      if (taskStarted && !restored) setFiles([]);
      await loadTabs();
    }
  }
  if (!isNative)
    return (
      <main className="preview-notice">
        <span className="brand">BulleBrowser</span>
        <h1>Your mobile workspace</h1>
        <p>
          This is the mobile UI preview. Browser control and device permissions run in the signed
          iOS or Android app.
        </p>
        <p>Mobile downloads will appear on the website after store publication.</p>
      </main>
    );
  if (!isAdultEligible(ageEligibility))
    return (
      <AgeGate
        state={ageEligibility}
        checking={checkingAge}
        check={(declaration) => void checkAge(declaration)}
      />
    );
  if (!state)
    return (
      <main>
        <h1>BulleBrowser</h1>
        <p role="status">{error || 'Opening your workspace…'}</p>
        <PrivacyFooter />
      </main>
    );
  return (
    <main
      className="mobile-shell"
      data-layout={isIOS && page === 'assistant' ? 'ios-assistant' : undefined}
      data-browsing={page === 'assistant' && tabs.length > 0 ? '' : undefined}
      data-browser-expanded={
        page === 'assistant' && tabs.length > 0 && websiteExpanded ? '' : undefined
      }
    >
      <header>
        <span className="brand">BulleBrowser</span>
        {running && (
          <button aria-label="Stop current task" onClick={stop}>
            Stop
          </button>
        )}
        {page !== 'settings' && (
          <button
            aria-label={page === 'grants' ? 'Back to assistant' : `Grants found: ${grants.length}`}
            onClick={() => setPage(page === 'grants' ? 'assistant' : 'grants')}
          >
            {page === 'grants' ? 'Done' : `Grants${grants.length ? ` · ${grants.length}` : ''}`}
          </button>
        )}
        <button
          onClick={() => {
            if (page === 'assistant') stop();
            setPage(page === 'settings' ? 'assistant' : 'settings');
          }}
          title={
            running && page === 'assistant' ? 'Open Settings and stop the current task' : undefined
          }
          aria-label={page === 'settings' ? 'Back to assistant' : 'Open Settings'}
        >
          {page === 'settings' ? 'Done' : 'Settings'}
        </button>
      </header>
      {page === 'grants' ? (
        <GrantResults
          grants={grants}
          fresh={freshGrants}
          open={(url) => {
            setPage('assistant');
            void open(url).catch((err: Error) => setError(err.message));
          }}
          remove={(id) =>
            setGrants((previous) => {
              const next = previous.filter((entry) => entry.id !== id);
              storeGrants(next);
              return next;
            })
          }
          clear={() =>
            void ask('Remove every saved grant from this device?').then((allow) => {
              if (!allow) return;
              storeGrants([]);
              setGrants([]);
            })
          }
        />
      ) : page === 'settings' ? (
        <div className="settings">
          <h1>Settings</h1>
          <section className="settings-section">
            <h2>Task access</h2>
            <p>
              Choose what BulleBrowser can access during a task. You can turn access off at any
              time.
            </p>
            {(['browsing', 'files', 'externalApps'] as const).map((capability) => (
              <label className="permission" key={capability}>
                <span>
                  {capability === 'browsing'
                    ? 'Browse websites'
                    : capability === 'files'
                      ? 'Use files I choose'
                      : 'Open links in other apps'}
                  <small>
                    {capability === 'browsing'
                      ? 'Open and read pages in BulleBrowser.'
                      : capability === 'files'
                        ? 'Attach a TXT, Markdown, or CSV file you select.'
                        : 'Review the destination before opening a link in another app.'}
                  </small>
                </span>
                <input
                  type="checkbox"
                  checked={state[capability]}
                  onChange={(event) => {
                    if (!event.target.checked) {
                      stop();
                      if (capability === 'files') setFiles([]);
                    }
                    void Mobile.setAccess({ capability, enabled: event.target.checked })
                      .then(refresh)
                      .catch((err: Error) => setError(err.message));
                  }}
                />
              </label>
            ))}
          </section>
          <section className="settings-section">
            <h2>Your assistant</h2>
            <label>
              Assistant
              <select
                value={model}
                disabled={running}
                onChange={(event) => setModel(event.target.value as ModelId)}
              >
                {ASSISTANTS.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.label}
                    {(entry.provider === 'anthropic' ? state.hasKeyAnthropic : state.hasKeyOpenai)
                      ? ''
                      : ' (included access)'}
                  </option>
                ))}
              </select>
            </label>
            <p>
              {ASSISTANTS.find((entry) => entry.id === model)?.label} runs on{' '}
              <strong>{AI_PROVIDERS[providerFor(model)].name}</strong>.{' '}
              {(providerFor(model) === 'anthropic' ? state.hasKeyAnthropic : state.hasKeyOpenai)
                ? 'Your own key is saved, so tasks go straight to the provider.'
                : `It uses BulleBrowser included access${freeLeft === null ? ', a free allowance of research tasks on this device' : `: ${freeLeft} free research task${freeLeft === 1 ? '' : 's'} left on this device`}. You can also use your own key, subject to provider limits.`}
            </p>
            <p>
              {sharingAllowed
                ? `You allowed sharing with ${AI_PROVIDERS[settingsProvider].name} ${settingsRoute === 'included' ? 'through included access' : 'directly with your saved key'}.`
                : `BulleBrowser asks before sharing a task with ${AI_PROVIDERS[providerFor(model)].name}.`}{' '}
              Replacing a key asks again. The provider’s terms and data retention settings apply to
              its use and retention of data.
            </p>
            <button
              disabled={!sharingAllowed}
              onClick={() => {
                revokeSharing();
                setStatus(
                  'AI sharing permission revoked. New AI requests require your permission.',
                );
              }}
            >
              Revoke AI sharing
            </button>
            <p>Revoking permission stops new sharing. It cannot retract data already sent.</p>
          </section>
          <ProviderKeys
            hasKey={{ anthropic: state.hasKeyAnthropic, openai: state.hasKeyOpenai }}
            disabled={running}
            save={async (provider, value) => {
              stop();
              consent.current.revoke(provider);
              refreshSharing((revision) => revision + 1);
              await Mobile.setKey({ provider, key: value });
              const next = await Mobile.getState();
              setState(next);
            }}
          />
          <Connectors state={state} refresh={refresh} open={open} />
          <section className="settings-section">
            <h2>Browser privacy</h2>
            <p>
              <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer">
                Read BulleBrowser’s privacy policy
              </a>
            </p>
            <p>
              Clear cookies and website data, close open tabs, and sign out of websites on this
              device.
            </p>
            <button
              disabled={running}
              onClick={() =>
                void ask('Clear all browser cookies, website data and tabs?')
                  .then(async (allow) => {
                    if (allow) {
                      await Mobile.clearBrowserData();
                      await loadTabs();
                    }
                  })
                  .catch((err: Error) => setError(err.message))
              }
            >
              Clear browser data
            </button>
          </section>
        </div>
      ) : (
        <>
          <BrowserToolbar
            tabs={tabs}
            allowed={state.browsing}
            running={running}
            refresh={loadTabs}
            show={showBrowser}
            onError={setError}
          />
          {tabs.length > 0 && (
            <nav
              className="tab-strip"
              aria-label="Browser tabs"
              data-single-tab={tabs.length === 1 ? '' : undefined}
            >
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  aria-current={tab.active ? 'page' : undefined}
                  disabled={running}
                  onClick={() =>
                    void Mobile.browser({ action: 'switch', tabId: tab.id })
                      .then(loadTabs)
                      .catch((err: Error) => setError(err.message))
                  }
                >
                  {tab.title || 'Loading…'}
                </button>
              ))}
            </nav>
          )}
          {tabs.length > 0 && (
            <div className="browser-view-controls">
              <p className="browser-progress" role="status" aria-live="polite">
                {running && <span className="pulse" aria-hidden="true" />}
                <span>
                  {running ? (activity.at(-1) ?? 'Working on this page') : 'Website view'}
                </span>
              </p>
              <button
                type="button"
                aria-controls="mobile-assistant live-browser"
                aria-pressed={websiteExpanded}
                onClick={() => setWebsiteExpanded((expanded) => !expanded)}
              >
                {websiteExpanded ? 'Show assistant' : 'Expand website'}
              </button>
            </div>
          )}
          <div
            id="live-browser"
            ref={browserSlot}
            className={`browser-slot ${tabs.length ? 'has-tabs' : 'has-welcome-video'}`}
            aria-label="Live browser"
          >
            {tabs.length ? <p>The active tab appears here.</p> : <WelcomeVideo />}
          </div>
          <section
            id="mobile-assistant"
            className="chat"
            hidden={tabs.length > 0 && websiteExpanded}
          >
            <div className="chat-content">
              <h1>Your Assistant</h1>
              <p className={`activity ${running ? 'live' : ''}`} role="status" aria-live="polite">
                {running && <span className="pulse" aria-hidden="true" />}
                {status}
              </p>
              {running && activity.length > 0 && (
                <ol className="timeline" aria-label="Task progress">
                  {activity.map((entry, index) => (
                    <li key={index} className={index === activity.length - 1 ? 'current' : ''}>
                      {entry}
                    </li>
                  ))}
                </ol>
              )}
              {freshGrants.size > 0 && (
                <button className="grants-banner" onClick={() => setPage('grants')}>
                  <strong>
                    {freshGrants.size} grant{freshGrants.size === 1 ? '' : 's'} saved
                  </strong>
                  <span>View funder, website, eligibility, amount and deadline ›</span>
                </button>
              )}
              <div className="messages">
                {messages.map((message, index) => (
                  <article key={index} className={message.role}>
                    <small>{message.role === 'user' ? 'You' : 'BulleBrowser'}</small>
                    <p>
                      {message.role === 'assistant'
                        ? sanitizeAssistantText(message.content)
                        : message.content}
                    </p>
                  </article>
                ))}
              </div>
              {!messages.length && !question && (
                <div className="shortcuts">
                  {BROWSER_TASKS.map((task) => (
                    <button key={task.id} onClick={() => setQuestion(task)}>
                      {task.label}
                    </button>
                  ))}
                </div>
              )}
              {question && <p>{question.question}</p>}
              {state.files && (
                <label className="attach">
                  <span aria-hidden="true">＋</span> Attach a text file
                  <small>TXT, Markdown or CSV, up to 100 KB</small>
                  <input
                    className="file-input"
                    type="file"
                    accept=".txt,.md,.csv,text/plain,text/markdown,text/csv"
                    disabled={running}
                    onClick={(event) => {
                      if (!isAndroid) return;
                      // Android picks natively; the file is handed over when the app returns.
                      event.preventDefault();
                      void Mobile.pickTextFile()
                        .then((result) => (result.picked ? claimPickedFile() : undefined))
                        .catch((err: Error) => setError(err.message));
                    }}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      if (file.size > 100_000) {
                        setError('Choose a text file of 100 KB or less.');
                        return;
                      }
                      if (!/\.(txt|md|csv)$/i.test(file.name)) {
                        setError('Choose a TXT, Markdown or CSV file.');
                        return;
                      }
                      void file
                        .text()
                        .then((text) => setFiles([{ name: file.name, text }]))
                        .catch(() => setError('The selected file could not be read.'));
                      event.target.value = '';
                    }}
                  />
                </label>
              )}
              {files.map((file) => (
                <button key={file.name} onClick={() => setFiles([])}>
                  Remove {file.name}
                </button>
              ))}
              {state.externalApps && tabs.find((tab) => tab.active) && (
                <button
                  className="external"
                  disabled={running}
                  onClick={() =>
                    void Mobile.openExternal({ url: tabs.find((tab) => tab.active)!.url }).catch(
                      (err: Error) => setError(err.message),
                    )
                  }
                >
                  Open current page in another app
                </button>
              )}
            </div>
            <form
              className="composer"
              onSubmit={(event) => void run(event).catch((err: Error) => setError(err.message))}
            >
              <label className="sr-only" htmlFor="goal">
                Your goal
              </label>
              <textarea
                id="goal"
                placeholder="What grant or funder would you like to research?"
                value={prompt}
                disabled={running}
                onChange={(event) => setPrompt(event.target.value)}
                rows={2}
              />
              {running ? (
                <button type="button" onClick={stop}>
                  Stop
                </button>
              ) : (
                <button type="submit" disabled={!prompt.trim()}>
                  Start
                </button>
              )}
            </form>
          </section>
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
          {error.includes('AI provider keys') && page !== 'settings' && (
            <button
              className="error-action"
              onClick={() => {
                setError('');
                setPage('settings');
              }}
            >
              Open Settings
            </button>
          )}
          <button aria-label="Dismiss error" onClick={() => setError('')}>
            ×
          </button>
        </p>
      )}
      {approval && (
        <div className="modal-backdrop">
          <section
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="approval-title"
            className="approval"
            onKeyDown={(event) => {
              if (event.key === 'Escape') approval.resolve(false);
              if (event.key === 'Tab') {
                event.preventDefault();
                const controls = Array.from(
                  event.currentTarget.querySelectorAll<HTMLElement>(
                    'a[href], button:not(:disabled)',
                  ),
                );
                const current = controls.indexOf(document.activeElement as HTMLElement);
                const next =
                  current < 0
                    ? event.shiftKey
                      ? controls.length - 1
                      : 0
                    : (current + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
                controls[next]?.focus();
              }
            }}
          >
            <h2 id="approval-title" ref={approvalTitle} tabIndex={-1}>
              {approval.sharingProvider
                ? `Share this task with ${AI_PROVIDERS[approval.sharingProvider].name}?`
                : 'Your approval'}
            </h2>
            {approval.sharingProvider ? (
              <>
                {approval.sharingRoute === 'direct' ? (
                  <>
                    <p>
                      BulleBrowser sends your prompts, conversation history, relevant page content
                      (including content from signed-in websites), and text from files you attach
                      directly to {AI_PROVIDERS[approval.sharingProvider].name} using your saved
                      assistant key. These may contain personal or confidential information.
                    </p>
                    <p>
                      {AI_PROVIDERS[approval.sharingProvider].name}’s terms and data retention
                      settings apply to its use and retention of this data. Bulle Consulting does
                      not receive these AI requests.
                    </p>
                  </>
                ) : (
                  <>
                    <p>
                      BulleBrowser sends your prompts, conversation history, relevant page content
                      (including content from signed-in websites), and text from files you attach to{' '}
                      {AI_PROVIDERS[approval.sharingProvider].name} through BulleBrowser’s
                      included-access relay. These may contain personal or confidential information.
                    </p>
                    <p>
                      The relay, run by Bulle Consulting, passes each request to{' '}
                      {AI_PROVIDERS[approval.sharingProvider].name} and back without storing its
                      content. It uses a random install ID and task counts to meter the free
                      allowance, and keeps short-lived rate-limit counters to prevent abuse.{' '}
                      {AI_PROVIDERS[approval.sharingProvider].name}’s terms and data retention
                      settings apply to its use and retention of this data.
                    </p>
                  </>
                )}
                <p>
                  Your permission is saved on this device for this provider and this way of
                  connecting. Revoke it in Settings at any time. Changing a key clears that
                  provider’s permissions. Revocation cannot retract data already sent.
                </p>
                <p>
                  <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer">
                    BulleBrowser privacy policy
                  </a>
                  {' · '}
                  <a
                    href={AI_PROVIDERS[approval.sharingProvider].privacyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {AI_PROVIDERS[approval.sharingProvider].name} API data practices
                  </a>
                </p>
              </>
            ) : (
              <p>{approval.message}</p>
            )}
            {approval.preview && (
              <div>
                <p>{approval.preview.summary}</p>
                <p className="destination">
                  {approval.preview.method} {approval.preview.url ?? approval.preview.pageUrl}
                </p>
                {approval.preview.fields?.map((field, index) => (
                  <p key={index}>
                    {field.label}: {field.value}
                  </p>
                ))}
              </div>
            )}
            <div className="approval-buttons">
              <button ref={denyButton} onClick={() => approval.resolve(false)}>
                {approval.sharingProvider ? 'Not now' : 'Decline'}
              </button>
              <button onClick={() => approval.resolve(true)}>
                {approval.sharingProvider
                  ? `Allow ${AI_PROVIDERS[approval.sharingProvider].name}`
                  : 'Approve this action'}
              </button>
            </div>
          </section>
        </div>
      )}
      <PrivacyFooter />
    </main>
  );
}
