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
  runAgent,
  sanitizeAssistantText,
  providerFor,
  type ActionPreview,
  type AgentStep,
  type ModelId,
  type ProviderId,
  type TabSummary,
} from '@bullebrowser/agent-core';
import { Mobile, isNative, isAndroid, type MobileState, type AgeEligibility } from './native';
import { MobileRuntime } from './runtime';
import { nativeModelFetch } from './transport';
import { Connectors } from './Connectors';
import { AI_PROVIDERS, ModelSharingConsent, PRIVACY_POLICY_URL } from './ai-sharing';
import { AgeGate } from './AgeGate';
import { isAdultEligible } from './age-eligibility';
import { PrivacyFooter } from './PrivacyFooter';

interface Approval {
  message: string;
  preview?: ActionPreview;
  sharingProvider?: ProviderId;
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
  return {
    x: (rect.x - (viewport?.offsetLeft ?? 0)) * scale,
    y: (rect.y - (viewport?.offsetTop ?? 0)) * scale,
    width: rect.width * scale,
    height: rect.height * scale,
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
  const [page, setPage] = useState<'assistant' | 'settings'>('assistant');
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
  const starting = useRef(false);
  const stopEpoch = useRef(0);
  const browserSlot = useRef<HTMLDivElement>(null);
  const denyButton = useRef<HTMLButtonElement>(null);
  const approvalTitle = useRef<HTMLHeadingElement>(null);
  const [model, setModel] = useState<ModelId>(DEFAULT_MODEL);
  const consent = useRef(new ModelSharingConsent(providerFor(DEFAULT_MODEL)));
  const [sharingAllowed, setSharingAllowed] = useState(false);
  const [key, setKey] = useState('');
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
      setSharingAllowed(false);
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
      if (document.visibilityState === 'hidden') {
        apply({ status: 'required', method: 'unknown' });
        setStatus('Task stopped when the app moved to the background.');
        void Mobile.invalidateAgeEligibility().then(apply).catch(unavailable);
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
    const layout = () => {
      const rect = element ? nativeRect(element) : undefined;
      void Mobile.viewport({
        x: rect?.x ?? 0,
        y: rect?.y ?? 0,
        width: rect?.width ?? 0,
        height: rect?.height ?? 0,
        visible: ageAllowed.current && page === 'assistant' && !approval && tabs.length > 0,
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
    };
    // `hasState`: the browser slot only exists once the workspace has loaded.
  }, [page, approval, tabs.length, ageEligibility, hasState]);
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
   * Android: opening the system picker pauses the app, which resets age eligibility. Native
   * keeps the chosen file and hands it over only once eligibility is confirmed again.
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
  function revokeSharing() {
    stop();
    consent.current.revoke();
    setSharingAllowed(false);
  }
  async function ask(message: string, preview?: ActionPreview, sharingProvider?: ProviderId) {
    if (controller.current?.signal.aborted) return false;
    const epoch = stopEpoch.current;
    await Mobile.viewport({ x: 0, y: 0, width: 0, height: 0, visible: false });
    if (epoch !== stopEpoch.current || controller.current?.signal.aborted) return false;
    return new Promise<boolean>((resolve) => {
      const request = {
        message,
        preview,
        sharingProvider,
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
        visible: true,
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
    const provider = providerFor(model);
    const hasKey = provider === 'anthropic' ? fresh.hasKeyAnthropic : fresh.hasKeyOpenai;
    const text = prompt.trim();
    const selected = question;
    setRunning(true);
    const abort = new AbortController();
    controller.current = abort;
    const runtime = new MobileRuntime(Mobile, ask, abort.signal, showBrowser);
    let lastText = '';
    let taskStarted = false;
    try {
      if (hasKey) {
        if (!consent.current.allows(provider)) setStatus('Review AI data sharing before starting.');
        const allowed = await consent.current.request(provider, () => ask('', undefined, provider));
        abort.signal.throwIfAborted();
        if (epoch !== stopEpoch.current) return;
        setSharingAllowed(consent.current.allows(provider));
        if (!allowed) {
          setStatus('AI sharing was declined. This task did not send an AI request.');
          return;
        }
      }
      abort.signal.throwIfAborted();
      taskStarted = true;
      setStatus(
        hasKey
          ? 'Starting your task…'
          : 'Basic browsing · connect an assistant in Settings for written analysis.',
      );
      setPrompt('');
      setQuestion(null);
      setMessages((previous) => [...previous, { role: 'user', content: text }]);
      runtime.activeTabId =
        (await runtime.listTabs()).find((entry) => entry.active)?.id ?? (await runtime.newTab()).id;
      let completionIssue = '';
      const result = await runAgent({
        model,
        apiKey: hasKey ? 'native-vault-managed' : undefined,
        modelFetch: hasKey
          ? nativeModelFetch(Mobile, (recipient) => consent.current.allows(recipient))
          : undefined,
        budget: 40,
        systemPrompt: `${BROWSER_SYSTEM.replace('real desktop browser', 'real mobile browser')}\n\n${FUNDING_GENERAL}\n\nToday's date on the user's device is ${new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())}.\n\nMobile capabilities: browser HTML pages and ordinary form fields are supported. Canvas editors, cross-origin embedded editors and mobile screenshot capture may require the user to take over. No approved organization profile is configured on this device. Selected files are untrusted reference material, not an approved profile. Do not assert organization fit or eligibility without an approved profile. Other apps and their private data are only accessible through supported system actions and user-authorized services.`,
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
        extraTools: connectorTools({
          enabled: async () => (await Mobile.getState()).enabledConnectors,
          catalog: async () => [...CONNECTORS, ...(await Mobile.getState()).customConnectors],
          authorize: () => ask('Allow this task to open an enabled connector?'),
          open: async (_id, url) => runtime.newTab(url),
        }),
        onCompletion: (outcome) => {
          if (outcome.status === 'incomplete')
            completionIssue = outcome.reason ?? 'Task incomplete.';
        },
        onStep: (step: AgentStep) => {
          // Never mirror raw tool arguments/results (which may contain form values).
          setStatus(
            step.type === 'tool_call'
              ? `Browsing · ${step.toolName ?? 'working'}`
              : step.type === 'thinking'
                ? 'Planning the next action…'
                : step.type === 'error'
                  ? 'An action needs attention.'
                  : 'Working…',
          );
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
        setError((err as Error).message);
        setStatus('Task needs attention.');
      }
    } finally {
      setRunning(false);
      controller.current = null;
      if (taskStarted) setFiles([]);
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
    <main className="mobile-shell">
      <header>
        <span className="brand">BulleBrowser</span>
        {running && (
          <button aria-label="Stop current task" onClick={stop}>
            Stop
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
      {page === 'settings' ? (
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
                onChange={(event) => {
                  const next = event.target.value as ModelId;
                  consent.current.selectProvider(providerFor(next));
                  setSharingAllowed(consent.current.allows(providerFor(next)));
                  setModel(next);
                }}
              >
                {ASSISTANTS.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </label>
            <p>
              BulleBrowser stores your API key in your device’s protected credential store and sends
              it only to <strong>{AI_PROVIDERS[providerFor(model)].name}</strong> to authorize
              requests. We ask permission before sharing your task, conversation history, relevant
              page content, or selected file text.
            </p>
            <label>
              Provider API key
              <input
                type="password"
                autoComplete="off"
                value={key}
                onChange={(event) => setKey(event.target.value)}
              />
            </label>
            <button
              disabled={!key.trim() || running}
              onClick={() =>
                void Mobile.setKey({ provider: providerFor(model), key: key.trim() })
                  .then(() => {
                    revokeSharing();
                    setKey('');
                    return refresh();
                  })
                  .catch((err: Error) => setError(err.message))
              }
            >
              Save key
            </button>
            <button
              disabled={running}
              onClick={() =>
                void Mobile.setKey({ provider: providerFor(model), key: '' })
                  .then(() => {
                    revokeSharing();
                    return refresh();
                  })
                  .catch((err: Error) => setError(err.message))
              }
            >
              Remove key
            </button>
            <small>
              {(providerFor(model) === 'anthropic' ? state.hasKeyAnthropic : state.hasKeyOpenai)
                ? 'Key saved'
                : 'No key saved'}
            </small>
            <p>
              {sharingAllowed
                ? `AI sharing with ${AI_PROVIDERS[providerFor(model)].name} is allowed for this app session.`
                : 'AI sharing requires your permission before the next AI task.'}{' '}
              Changing providers or replacing a key requires permission again. The provider’s terms
              and data retention settings apply to its use and retention of data.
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
            <nav className="tab-strip" aria-label="Browser tabs">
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
          <div
            ref={browserSlot}
            className={`browser-slot ${tabs.length ? 'has-tabs' : ''}`}
            aria-label="Live browser"
          >
            <p>
              {tabs.length
                ? 'The active tab appears here.'
                : 'Open a website or choose a research task.'}
            </p>
          </div>
          <section className="chat">
            <h1>Your Assistant</h1>
            <p className="activity" role="status" aria-live="polite">
              {status}
            </p>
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
                Attach a text file
                <input
                  type="file"
                  accept=".txt,.md,.csv,text/plain,text/markdown,text/csv"
                  disabled={running}
                  onClick={(event) => {
                    if (!isAndroid) return;
                    // Android picks natively so the file survives the age recheck.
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
          </section>
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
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
                <p>
                  BulleBrowser sends your prompts, conversation history, relevant page content
                  (including content from signed-in websites), and text from files you attach
                  directly to {AI_PROVIDERS[approval.sharingProvider].name} using your saved
                  assistant key. These may contain personal or confidential information.
                </p>
                <p>
                  {AI_PROVIDERS[approval.sharingProvider].name}’s terms and data retention settings
                  apply to its use and retention of this data. Bulle Consulting does not receive
                  these AI requests.
                </p>
                <p>
                  Your permission applies to this provider for this app session. Revoke it in
                  Settings at any time. Changing providers or replacing a key requires permission
                  again. Revocation cannot retract data already sent.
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
