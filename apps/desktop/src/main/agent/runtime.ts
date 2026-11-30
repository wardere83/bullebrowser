import type { ReplayFrame } from '../../shared/agent-events.js';
import type { BrowsingPace } from '../../shared/ipc.js';
import { ElementMapCache } from './browser/element-cache.js';
// ToolRuntime implementation that drives the active WebContentsView. Page
// actions run as scripts injected with executeJavaScript (see the in-page
// helpers at the bottom); keys go through sendInputEvent, and navigation
// through the tab manager.

import {
  ToolError,
  assertAllowedDestination,
  isBlockedDestination,
  levelAllows,
  type ActionPreview,
  type KeyName,
  type PermissionAsk,
  type PermissionLevel,
  type TabSummary,
  type TargetFacts,
  type ToolRuntime,
} from '@bullebrowser/agent-core';
import { originOf, sitePermissions } from '../storage/site-permissions.js';
import type { WebContents, WebFrameMain } from 'electron';
import { tabManager } from '../tabs/manager.js';
import { assertWebUrl, evalPage, frameOffset, hostOf, inFrames, subFrames } from './browser/frames.js';
import { pageQuiet, settleAfter, type WaitMode } from './browser/settle.js';
import { waitForNetworkIdle } from './browser/net-activity.js';
import { dismissConsent, describeConsent } from './browser/consent.js';
import { recordRefs, refPrelude } from './browser/refs.js';
import { KEY_DEFS, insertLines, pressWith, withInput } from './browser/input.js';
import { getSettings } from '../storage/settings.js';
import { documentToText } from '../documents/plain-text.js';
import {
  AGENT_CURSOR,
  CLICK_FN,
  CLICK_SPOT_FN,
  EXTRACT_READABLE_TEXT,
  FIRST_VIEWPORT_FN,
  EXTRACT_STRUCTURED,
  LIST_LINKS,
  PAGE_HELPERS,
  QUERY_DOM_FN,
  READABLE_TEXT_EXPR,
  SCROLL_FN,
  TYPE_FN,
  WAIT_FOR_SELECTOR,
  PREVIEW_FN,
  type ClickSpot,
} from './browser/page-scripts.js';

export interface ConfirmDelegate {
  /** A consequential action: approve or decline, with what it will send. */
  request(message: string, preview?: ActionPreview): Promise<boolean>;
  /** A site needs a higher permission level for this action. */
  permission?(ask: {
    origin: string;
    level: PermissionLevel;
    action: string;
    preview?: ActionPreview;
  }): Promise<'once' | 'always' | 'deny'>;
}

// Screenshots go to the model as images; a full-resolution Retina capture can
// pass the API's per-image size limit and fail the whole request.
const SCREENSHOT_MAX_WIDTH = 1280;

/** An address whose path names a PDF file. */
export function isPdfAddress(url: string): boolean {
  try { return /\.pdf$/i.test(new URL(url).pathname); } catch { return false; }
}

export class DesktopToolRuntime implements ToolRuntime {
  private readonly elementMaps = new ElementMapCache<{ elements: string[] }>();
  private readonly cacheWatchers = new Map<WebContents, () => void>();
  private readonly touched = new Set<WebContents>();
  private readonly actionId = `${Date.now()}-${Math.random()}`;
  // Levels the user allowed for this task only ("Allow once").
  private sessionAuthorized = false;
  authorizeSession(): void { this.sessionAuthorized = true; }
  private readonly grantedForTask = new Map<string, PermissionLevel>();

  constructor(
    private confirmDelegate: ConfirmDelegate,
    private onPageActivity?: (tabId: string) => void,
    private readonly profile = 'default',
    private readonly signal?: AbortSignal,
    private readonly followsAgent: () => boolean = () => true,
    private readonly onViewport?: (source: { url: string; title: string; text: string }) => void,
    // Shows the agent typing a destination into the address bar; resolves
    // when the typing is done, so the page loads after it, as for a person.
    private readonly onAddress?: (tabId: string, url: string) => Promise<void>,
  ) {
    signal?.addEventListener('abort', () => {
      for (const wc of this.touched) {
        if (wc.isDestroyed()) continue;
        for (const frame of wc.mainFrame.framesInSubtree) {
          if (isBlockedDestination(frame.url)) continue;
          void frame.executeJavaScript(`window.__bbCancelledRun = ${JSON.stringify(this.actionId)}`).catch(() => {});
        }
        wc.stop();
      }
      this.touched.clear();
    }, { once: true });
  }

  dispose(): void {
    for (const [wc, invalidate] of this.cacheWatchers) {
      if (wc.isDestroyed()) continue;
      wc.off('did-start-navigation', invalidate);
      wc.off('dom-ready', invalidate);
      wc.off('destroyed', invalidate);
    }
    this.cacheWatchers.clear();
    this.touched.clear();
  }

  private wcFor(tabId: string, navigationOnly = false): WebContents {
    if (this.signal?.aborted) throw new Error('cancelled');
    const view = tabManager.getView(tabId);
    if (!view || view.webContents.isDestroyed()) throw new ToolError('TARGET_CLOSED', `Tab not found: ${tabId}`);
    if (!navigationOnly) {
      assertAllowedDestination(tabManager.getNavigationUrl(tabId) ?? '');
      assertAllowedDestination(view.webContents.getURL());
      this.onPageActivity?.(tabId);
    }
    if (!this.cacheWatchers.has(view.webContents)) {
      const invalidate = () => this.elementMaps.invalidate(tabId);
      this.cacheWatchers.set(view.webContents, invalidate);
      view.webContents.on('did-start-navigation', invalidate);
      view.webContents.on('dom-ready', invalidate);
      view.webContents.once('destroyed', invalidate);
    }
    this.touched.add(view.webContents);
    return view.webContents;
  }

  async captureReplay(tabId: string, tool: string, callId: string): Promise<ReplayFrame> {
    const wc = this.wcFor(tabId);
    const geometry = await wc.executeJavaScript(`({ width: innerWidth, height: innerHeight, cursor: window.__bbLastCursor })`) as { width: number; height: number; cursor?: { x: number; y: number; at: number } };
    let image = await wc.capturePage();
    if (image.getSize().width > 640) image = image.resize({ width: 640 });
    const size = image.getSize();
    const url = new URL(wc.getURL());
    url.username = ''; url.password = ''; url.search = ''; url.hash = '';
    return { callId, tool, tabId, url: url.href, title: wc.getTitle(), at: Date.now(),
      image: 'data:image/jpeg;base64,' + image.toJPEG(55).toString('base64'), width: size.width, height: size.height,
      ...(geometry.cursor ? { cursor: { x: geometry.cursor.x / Math.max(1, geometry.width), y: geometry.cursor.y / Math.max(1, geometry.height), at: geometry.cursor.at } } : {}),
    };
  }

  async presentAction(tabId: string, name: string, signal: AbortSignal): Promise<void> {
    if (signal.aborted) throw new Error('cancelled');
    if (!['read_page', 'find_elements', 'getPageMetadata', 'getSelection', 'listLinks', 'screenshot', 'list_tabs'].includes(name)) this.elementMaps.invalidate(tabId);
    const navigationOnly = name === 'navigate' || name === 'new_tab';
    const wc = this.wcFor(tabId, navigationOnly);
    if (navigationOnly) {
      // Recovery can navigate to an allowed source without reading or
      // decorating the blocked page it is leaving behind.
      if (isBlockedDestination(tabManager.getNavigationUrl(tabId) ?? '') || isBlockedDestination(wc.getURL())) return;
      this.onPageActivity?.(tabId);
    }
    await wc.executeJavaScript(`${AGENT_CURSOR}; window.__bbToolToast(${JSON.stringify(name.replace(/_/g, ' ') + '…')});`).catch(() => {});
  }

  // What every targeted page call starts with: the helpers, this frame's ref
  // state (numbering, and the fingerprint of a targeted ref) and the cursor.
  private prelude(wc: WebContents, withCursor = true) {
    return (frame: WebFrameMain, target: string) =>
      `if (window.__bbRunId !== ${JSON.stringify(this.actionId)}) window.__bbBeforeValues = new Map(); window.__bbRunId = ${JSON.stringify(this.actionId)}; ${this.paceScript()}; ${PAGE_HELPERS}; ${refPrelude(wc, frame, target)}${withCursor ? `; ${AGENT_CURSOR}` : ''}`;
  }

  /** The user's browsing pace, read fresh so a change applies to the next action. */
  private pace(): BrowsingPace {
    try {
      const pace = getSettings().browsingPace;
      return pace === 'relaxed' || pace === 'quick' ? pace : 'natural';
    } catch {
      return 'natural';
    }
  }

  private paceScript(): string {
    return `window.__bbPace = ${JSON.stringify(this.pace())}`;
  }

  // After a page loads: clear any cookie banner, and say so.
  private async afterLoad(wc: WebContents, mode: WaitMode): Promise<{ consent?: string }> {
    assertAllowedDestination(wc.getURL());
    if (mode === 'none') return {};
    const hit = await dismissConsent(wc);
    return hit ? { consent: describeConsent(hit) } : {};
  }

  async navigate(tabId: string, url: string, opts: { wait?: WaitMode } = {}) {
    // Second line of defence behind the navigate schema's allowlist.
    assertWebUrl(url);
    const wc = this.wcFor(tabId, true);
    const mode = opts.wait ?? 'idle';
    await this.onAddress?.(tabId, url);
    if (this.signal?.aborted) throw new Error('cancelled');
    // Chromium warms only the already-approved destination; never prefetch page content.
    try { wc.session.preconnect({ url: new URL(url).origin, numSockets: 1 }); } catch { /* A performance hint must never prevent navigation. */ }
    let status: number | undefined;
    const onNavigate = (_e: unknown, _url: string, code: number) => {
      status = code;
    };
    wc.on('did-navigate', onNavigate);
    try {
      await settleAfter(
        wc,
        async () => {
          let timer: NodeJS.Timeout | undefined;
          try {
            await Promise.race([
              wc.loadURL(url),
              new Promise((_, reject) => {
                timer = setTimeout(
                  () => reject(new ToolError('NAVIGATION_TIMEOUT', `${url} did not finish loading within 30 seconds.`)),
                  30_000,
                );
              }),
            ]);
          } catch (e) {
            if (e instanceof ToolError) throw e;
            // loadURL rejects with ERR_ABORTED on perfectly ordinary events: a
            // redirect, a client-side navigation, a URL that turns into a
            // download. What ended up on screen is what counts.
            const code = (e as { code?: string }).code ?? '';
            if (code === 'ERR_ABORTED') return;
            if (code === 'ERR_NETWORK_CHANGED') throw new ToolError('NETWORK_CHANGED', `net::${code} while loading ${url}`);
            throw new ToolError('NETWORK_ERROR', `Could not load ${url} (net::${code || 'error'}).`);
          } finally {
            clearTimeout(timer);
          }
        },
        mode,
      );
    } finally {
      if (!wc.isDestroyed()) wc.off('did-navigate', onNavigate);
    }
    assertAllowedDestination(tabManager.getNavigationUrl(tabId) ?? '');
    const extra = await this.afterLoad(wc, mode);
    this.onPageActivity?.(tabId);
    // The pointer is not parked on the new page: after typing an address a
    // person's pointer is up at the address bar, not resting on the site's
    // logo. It glides in from the top on the next thing the agent acts on.
    if (status !== undefined && status >= 400) {
      throw new ToolError(
        'HTTP_ERROR',
        `${wc.getURL()} answered HTTP ${status}${wc.getTitle() ? ` ("${wc.getTitle()}")` : ''}. The page is loaded; read_page shows what it says.`,
      );
    }
    return { url: wc.getURL(), title: wc.getTitle(), ...(status ? { status } : {}), ...extra };
  }

  async getPageMetadata(tabId: string) {
    const wc = this.wcFor(tabId);
    return { url: wc.getURL(), title: wc.getTitle() };
  }

  /**
   * A PDF open in a tab is read through the document reader: the same file the
   * tab shows, fetched with the tab's own session, with page markers kept.
   */
  private async readPdfTab(wc: WebContents): Promise<{ title: string; url: string; text: string }> {
    const url = wc.getURL();
    assertAllowedDestination(url);
    let bytes: Uint8Array;
    try {
      const response = await wc.session.fetch(url);
      if (!response.ok) throw new Error(`status ${response.status}`);
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch {
      throw new Error('This PDF could not be downloaded for reading. Reload the tab and try again.');
    }
    const { extractDocumentBytes } = await import('../documents/host.js');
    const doc = await extractDocumentBytes(bytes, 'document.pdf');
    const text = documentToText(doc);
    if (!text.trim()) throw new Error('This PDF has no readable text (it may be a scanned image).');
    return { title: wc.getTitle(), url, text };
  }

  async readPage(tabId: string) {
    const wc = this.wcFor(tabId);
    if (isPdfAddress(wc.getURL())) return this.readPdfTab(wc);
    if (this.onViewport) {
      const first = await wc.executeJavaScript(`(${FIRST_VIEWPORT_FN.toString()})()`) as { url: string; title: string; text: string };
      assertAllowedDestination(first.url);
      if (first.text.trim()) this.onViewport(first);
    }
    const result = (await wc.executeJavaScript(EXTRACT_READABLE_TEXT)) as
      | { text: string }
      | { error: string };
    // Embedded frames are read too: the body of Word/PowerPoint Online, Google
    // Docs' editor, embedded forms and payment widgets all live in iframes the
    // top page's text never includes.
    const framed: string[] = [];
    for (const { frame, index } of subFrames(wc).slice(0, 6)) {
      try {
        const r = await evalPage<{ text?: string }>(frame, '', READABLE_TEXT_EXPR);
        if (r.text) framed.push(`\n\n--- Embedded frame ${index} (${hostOf(frame.url)}) ---\n${r.text}`);
      } catch {
        /* a frame mid-navigation or without a document — skip it */
      }
    }
    if ('error' in result && framed.length === 0) {
      let contentType = '';
      try { contentType = String(await wc.executeJavaScript('document.contentType')); } catch { /* not a readable document */ }
      if (contentType === 'application/pdf') return this.readPdfTab(wc);
      throw new Error(
        `${result.error} read_page reads web pages and PDFs. ` +
          `For other documents, ask the user to attach the file or paste the text directly.`,
      );
    }
    const text = (('text' in result ? result.text : '') + framed.join('')).slice(0, 40_000);
    assertAllowedDestination(wc.getURL());
    return { title: wc.getTitle(), url: wc.getURL(), text };
  }

  async click(tabId: string, target: string, opts: { wait?: WaitMode } = {}) {
    const wc = this.wcFor(tabId);
    const mode = opts.wait ?? 'idle';
    const before = wc.getURL();
    let matched = '';
    await settleAfter(wc, async () => {
      // Find it, bring it into view and show the cursor on it...
      const { value: spot, frame } = await inFrames<ClickSpot>(
        wc,
        target,
        this.prelude(wc),
        (t) => `(${CLICK_SPOT_FN.toString()})(${JSON.stringify(t)})`,
      );
      matched = spot.matched;
      // ...then press it with the real mouse, like a person: editors such as
      // Word Online place their cursor only on a real click, and many menus
      // ignore synthetic events. That needs the element's place on screen,
      // including the offset of any frame it sits in; if that can't be worked
      // out, or something covers the element, click it directly instead.
      const offset = spot.onTop ? await frameOffset(wc, frame) : null;
      if (offset) {
        if (this.signal?.aborted) throw new Error('cancelled');
        const x = offset.x + spot.x;
        const y = offset.y + spot.y;
        // The pointer has already glided there on screen; the press itself
        // takes the moment a finger does, so the page shows its hover and
        // pressed states the way a person sees them.
        const { hover, hold } = pressTiming(this.pace());
        await withInput(wc, async (send) => {
          if (this.signal?.aborted) throw new Error('cancelled');
          await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
          await delay(hover);
          if (this.signal?.aborted) throw new Error('cancelled');
          await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
          await delay(hold);
          await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
        }, this.signal);
      } else {
        try {
          // The element as marked a moment ago, or — if the page re-rendered
          // since — the same target looked up afresh.
          await evalPage<void>(
            frame,
            this.prelude(wc)(frame, target),
            // The marked element can also vanish during CLICK_FN's own dwell,
            // which rejects rather than throws: retry the target then too. It
            // rejects only before pressing, so nothing is clicked twice.
            `(function (t) {
              var click = ${CLICK_FN.toString()};
              var retry = function (e) { if (e && /cancelled/.test(e.message)) throw e; return click(t); };
              try { return Promise.resolve(click(${JSON.stringify(spot.ref)})).catch(retry); }
              catch (e) { return retry(e); }
            })(${JSON.stringify(target.replace(/^\s*@\d+\.(\d+)\s*$/, '@$1'))})`,
          );
        } catch (e) {
          // The click itself can tear down the document it ran in (it
          // navigated). That is the click working, not failing — and it must
          // not be retried.
          if (!/context was destroyed|frame was disposed|Render frame was disposed/i.test((e as Error).message)) throw e;
        }
      }
      // Refuse a prevented navigation before waiting for a load that cannot
      // complete or inspecting the previous document for DOM quiet.
      assertAllowedDestination(tabManager.getNavigationUrl(tabId) ?? '');
      assertAllowedDestination(wc.getURL());
    }, mode);
    // A prevented navigation leaves getURL() on the previous document.
    // Report the attempted destination's refusal instead of a successful click.
    assertAllowedDestination(tabManager.getNavigationUrl(tabId) ?? '');
    assertAllowedDestination(wc.getURL());
    const extra = wc.getURL() !== before ? await this.afterLoad(wc, mode) : {};
    return { matched, url: wc.getURL(), ...extra };
  }

  async type(tabId: string, target: string, text: string) {
    const wc = this.wcFor(tabId);
    // Focus the tab first, so the element focused below becomes the page's
    // focused element and native text input lands in it.
    wc.focus();
    // "focused": type where the cursor already is — typically right after
    // clicking into a document — in whatever frame holds it.
    if (/^\s*(focused|cursor|caret)\s*$/i.test(target)) {
      if (text) await withInput(wc, (send) => insertLines(send, text, { pace: this.pace(), signal: this.signal }), this.signal);
      return { matched: 'the focused element' };
    }
    const { value } = await inFrames<{ matched: string; native: boolean }>(
      wc,
      target,
      this.prelude(wc),
      (t) => `(${TYPE_FN.toString()})(${JSON.stringify(t)}, ${JSON.stringify(text)})`,
    );
    // Rich editors (Word and PowerPoint Online, Google Docs, Gmail, Notion)
    // keep their own document model and ignore text written into the DOM.
    // This is real text input to the focused element, in whatever frame it
    // lives — it goes through the editor's own input handling, at the cursor
    // TYPE_FN placed. Line breaks are pressed as Enter, as a typist would.
    if (value.native && text) await withInput(wc, (send) => insertLines(send, text, { pace: this.pace(), signal: this.signal }), this.signal);
    return { matched: value.matched };
  }

  async selectOption(tabId: string, target: string, option: string) {
    const wc = this.wcFor(tabId);
    const { value } = await inFrames<string>(wc, target, this.prelude(wc), (t) =>
      `(function (t, o) {
        var el = __bb.FindField(t);
        el.scrollIntoView({ block: 'center' });
        window.__bbCursor(el, { click: true });
        return new Promise(function (resolve, reject) { setTimeout(function () {
          if (window.__bbCancelledRun === window.__bbRunId) return reject(new Error('cancelled'));
          resolve(__bb.Select(__bb.FindField(t), o));
        }, window.__bbDwell ? window.__bbDwell() : 150); });
      })(${JSON.stringify(t)}, ${JSON.stringify(option)})`,
    );
    return { matched: value };
  }

  async findElements(tabId: string, query?: string) {
    const wc = this.wcFor(tabId);
    const url = wc.getURL();
    const cached = this.elementMaps.get(tabId, url, query);
    if (cached) return cached;
    const q = JSON.stringify(query ?? '');
    type Found = { lines: string[]; fps: Record<string, Record<string, unknown>>; seq: number };
    const list = async (frame: WebFrameMain): Promise<string[]> => {
      const found = await evalPage<Found>(frame, this.prelude(wc, false)(frame, ''), `__bb.FindElements(${q})`);
      recordRefs(wc, frame, found);
      return found.lines;
    };
    const elements = await list(wc.mainFrame);
    // Controls inside embedded frames get frame-qualified refs ("@12.7" is ref
    // 7 in frame 12), and each frame is labelled with what it is for.
    for (const { frame, index, purpose } of subFrames(wc)) {
      if (purpose === 'ad') continue;
      try {
        const inner = await list(frame);
        if (!inner.length) continue;
        const alias = purpose === 'content' ? '' : ` — target it as "${purpose}:<name>"${purpose === 'editor' ? ', or type into "editor"' : ''}`;
        elements.push(`— embedded frame ${index} [${purpose}] (${hostOf(frame.url)})${alias} —`);
        for (const line of inner) elements.push(line.replace(/^@(\d+)/, `@${index}.$1`));
      } catch {
        /* unreadable frame — skip */
      }
    }
    const result = { elements: elements.slice(0, 220) };
    if (wc.getURL() === url) this.elementMaps.set(tabId, url, query ?? '', result);
    return result;
  }

  async inspectTarget(
    tabId: string,
    target: string | null,
    key: 'Enter' | 'Space' = 'Enter',
  ): Promise<TargetFacts> {
    const wc = this.wcFor(tabId);
    if (target === null) {
      // A key goes to whichever frame holds focus. Embedded frames are asked
      // first, and a document whose focused element is itself a frame is
      // skipped: the top page "has focus" whenever a child frame does, so
      // asking it first reported the <iframe>, not the sign-up form inside.
      const frames = [...subFrames(wc).map((f) => f.frame).reverse(), wc.mainFrame];
      let unreadable = false;
      for (const frame of frames) {
        try {
          const facts = await evalPage<TargetFacts | null>(
            frame,
            PAGE_HELPERS,
            `(function () {
              if (!document.hasFocus()) return null;
              var el = __bb.Focused();
              if (/^(IFRAME|FRAME)$/.test(el.tagName)) return null;
              return __bb.Facts(el, ${JSON.stringify(key)});
            })()`,
          );
          if (facts) return facts;
        } catch {
          unreadable = true;
        }
      }
      // Could not tell where the key would land: ask rather than guess.
      if (unreadable) throw new Error('Could not inspect the focused element.');
      return { label: '', submitsForm: false, activates: false };
    }
    return (
      await inFrames<TargetFacts>(wc, target, this.prelude(wc, false), (t) =>
        `__bb.Facts(__bb.FindClickable(${JSON.stringify(t)}), 'click')`,
      )
    ).value;
  }

  async extract(tabId: string, schema: Record<string, unknown>) {
    // Render-side best-effort extractor: returns the requested schema echo
    // plus a structured dump of the visible page (headings, links, tables,
    // and readable body text) so the agent can re-shape it without a
    // second navigation round-trip.
    const wc = this.wcFor(tabId);
    const sourceUrl = wc.getURL();
    const structured = (await wc.executeJavaScript(EXTRACT_STRUCTURED)) as unknown;
    const readable = (await wc.executeJavaScript(EXTRACT_READABLE_TEXT)) as
      | { text: string }
      | { error: string };
    const text = 'text' in readable ? readable.text : '';
    return { data: { _schema: schema, _document: structured, _text: text, ...(wc.getURL() === sourceUrl ? { _sourceUrl: sourceUrl } : {}) } };
  }

  // These three are optional on ToolRuntime, but the tools are offered to the
  // model regardless, and their fallbacks fail *quietly* — getSelection returned
  // '' (model: "nothing is selected") and listLinks regexed URLs out of body
  // text, where hrefs never appear (model: "this page has no links"). Implement
  // them for real; the page already exposes everything they need.
  async getSelection(tabId: string): Promise<{ text: string }> {
    const wc = this.wcFor(tabId);
    const text = (await wc.executeJavaScript(
      `String(window.getSelection ? window.getSelection().toString() : '')`,
    )) as string;
    return { text };
  }

  async listLinks(tabId: string): Promise<{ text: string; href: string }[]> {
    const wc = this.wcFor(tabId);
    const links = (await wc.executeJavaScript(LIST_LINKS)) as { text: string; href: string }[];
    return links.filter((link) => !isBlockedDestination(link.href));
  }

  async queryDom(tabId: string, selector: string): Promise<{ matches: number }> {
    const wc = this.wcFor(tabId);
    const matches = (await wc.executeJavaScript(
      `(${QUERY_DOM_FN.toString()})(${JSON.stringify(selector)})`,
    )) as number;
    return { matches };
  }

  async screenshot(tabId: string) {
    const wc = this.wcFor(tabId);
    // Decorative activity must not obscure page evidence sent to the model.
    return tabManager.withoutBrowsingCloud(tabId, async () => {
      let image = await wc.capturePage();
      if (image.getSize().width > SCREENSHOT_MAX_WIDTH) image = image.resize({ width: SCREENSHOT_MAX_WIDTH });
      return { pngBase64: image.toPNG().toString('base64') };
    });
  }

  async newTab(url?: string): Promise<TabSummary> {
    if (url) assertWebUrl(url);
    // A tab the user watches opens blank and shows the agent typing its
    // address before it loads, as navigate does.
    const typed = Boolean(url && this.onAddress && this.followsAgent());
    // Opened from the tab the agent is on, so closing it returns the user there.
    const tab = await tabManager.create(typed ? 'about:blank' : url, tabManager.getActiveId() ?? undefined, !this.followsAgent());
    this.onPageActivity?.(tab.id);
    if (typed) {
      await this.onAddress!(tab.id, url!);
      if (this.signal?.aborted) throw new Error('cancelled');
      // Starts the load at once; the wait below covers it.
      void tabManager.navigate(tab.id, url!);
    }
    // create() starts the load without waiting for it; the agent's next step
    // is almost always read_page, which then read a blank or half-built page.
    if (url) {
      const wc = this.wcFor(tab.id);
      if (wc.isLoading()) {
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(cap);
            wc.off('did-finish-load', done);
            wc.off('did-fail-load', onFail);
            resolve();
          };
          // A failing ad or widget iframe is not the page failing.
          const onFail = (_e: unknown, _c: number, _d: string, _u: string, isMainFrame: boolean) => {
            if (isMainFrame) done();
          };
          const cap = setTimeout(done, 15_000);
          wc.on('did-finish-load', done);
          wc.on('did-fail-load', onFail);
        });
      }
      await pageQuiet(wc);
      assertAllowedDestination(tabManager.getNavigationUrl(tab.id) ?? '');
      // Back from the source must not land on the blank page it was typed in.
      if (typed) wc.navigationHistory.clear();
      const extra = await this.afterLoad(wc, 'idle');
      const now = tabManager.list().find((t) => t.id === tab.id);
      return { id: tab.id, title: now?.title ?? wc.getTitle(), url: wc.getURL(), active: true, ...extra };
    }
    return { id: tab.id, title: tab.title, url: tab.url, active: tab.active };
  }

  async switchTab(tabId: string): Promise<TabSummary> {
    this.wcFor(tabId);
    if (this.followsAgent()) tabManager.activate(tabId);
    const list = tabManager.list();
    const tab = list.find((t) => t.id === tabId);
    if (!tab) throw new Error(`Tab not found: ${tabId}`);
    this.onPageActivity?.(tabId);
    return { id: tab.id, title: tab.title, url: tab.url, active: tab.active };
  }

  async listTabs(): Promise<TabSummary[]> {
    return tabManager.list().map((t) => ({
      id: t.id,
      title: t.title,
      url: t.url,
      active: t.active,
    }));
  }

  async closeTab(tabId: string): Promise<{ closed: boolean }> {
    if (!tabManager.getView(tabId)) return { closed: false };
    await tabManager.close(tabId);
    return { closed: true };
  }

  // goBack/goForward/reload are fire-and-forget in Electron: the history call
  // returns immediately and the navigation lands later. Reading getURL() right
  // after therefore returned the URL we just left, so the model saw an
  // unchanged URL, decided the step hadn't worked, and went back a second time.
  // Wait for the navigation to actually commit.
  private async afterNavigation(tabId: string, wc: WebContents, act: () => Promise<void>): Promise<{ url: string }> {
    const settled = new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        wc.off('did-navigate', done);
        wc.off('did-navigate-in-page', done);
        wc.off('did-fail-load', done);
        resolve();
      };
      // Cap the wait: a history entry that resolves from cache with no network
      // round-trip can complete before we attach, and nothing should hang.
      const timer = setTimeout(done, 5_000);
      wc.once('did-navigate', done);
      wc.once('did-navigate-in-page', done);
      wc.once('did-fail-load', done);
    });
    await act();
    await settled;
    assertAllowedDestination(tabManager.getNavigationUrl(tabId) ?? '');
    assertAllowedDestination(wc.getURL());
    return { url: wc.getURL() };
  }

  async goBack(tabId: string): Promise<{ url: string }> {
    const wc = this.wcFor(tabId);
    return this.afterNavigation(tabId, wc, () => tabManager.back(tabId));
  }

  async goForward(tabId: string): Promise<{ url: string }> {
    const wc = this.wcFor(tabId);
    return this.afterNavigation(tabId, wc, () => tabManager.forward(tabId));
  }

  async reload(tabId: string): Promise<{ url: string }> {
    const wc = this.wcFor(tabId);
    return this.afterNavigation(tabId, wc, () => tabManager.reload(tabId));
  }

  async scroll(
    tabId: string,
    options: { direction: 'up' | 'down' | 'top' | 'bottom'; amount?: number },
  ): Promise<{ scrolledTo: number }> {
    const wc = this.wcFor(tabId);
    const amount = options.amount ?? 600;
    const y = (await wc.executeJavaScript(
      `${this.paceScript()}; ${AGENT_CURSOR}; (${SCROLL_FN.toString()})(${JSON.stringify(options.direction)}, ${amount})`,
    )) as number;
    return { scrolledTo: y };
  }

  async pressKey(tabId: string, key: KeyName): Promise<{ pressed: string }> {
    const wc = this.wcFor(tabId);
    // Enter can submit a form and load a new page, so wait for that like a click.
    await settleAfter(wc, async () => {
      wc.focus();
      await withInput(wc, (send) => pressWith(send, KEY_DEFS[key]));
      assertAllowedDestination(tabManager.getNavigationUrl(tabId) ?? '');
      assertAllowedDestination(wc.getURL());
    });
    assertAllowedDestination(tabManager.getNavigationUrl(tabId) ?? '');
    assertAllowedDestination(wc.getURL());
    return { pressed: key };
  }

  async waitFor(
    tabId: string,
    condition: { selector?: string; text?: string; networkIdle?: boolean; timeoutMs?: number },
  ) {
    const wc = this.wcFor(tabId);
    const timeout = Math.min(condition.timeoutMs ?? 10_000, 15_000);
    if (condition.selector) {
      const matched = await evalPage<boolean>(
        wc,
        PAGE_HELPERS,
        `(${WAIT_FOR_SELECTOR.toString()})(${JSON.stringify(condition.selector)}, ${timeout})`,
      );
      return { matched };
    }
    if (condition.text) {
      // Text can appear anywhere: the page or any of its frames.
      const needle = JSON.stringify(condition.text.toLowerCase());
      const probe = `!!(document.body && (document.body.innerText || '').toLowerCase().indexOf(${needle}) !== -1)`;
      const start = Date.now();
      while (Date.now() - start < timeout) {
        for (const frame of [wc.mainFrame, ...subFrames(wc).map((f) => f.frame)]) {
          if (await evalPage<boolean>(frame, '', probe).catch(() => false)) return { matched: true };
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      return { matched: false };
    }
    if (condition.networkIdle) {
      // Timing out is NOT idle — saying otherwise sent the model off to read a
      // half-rendered page believing it had settled.
      return { matched: await waitForNetworkIdle(wc, 500, timeout) };
    }
    return { matched: false };
  }


  async confirmDestructive(message: string, preview?: ActionPreview): Promise<boolean> {
    return this.confirmDelegate.request(message, preview);
  }

  async checkPermission(tabId: string, level: PermissionLevel, ask: PermissionAsk): Promise<'granted' | 'confirmed' | 'denied'> {
    const origin = originOf(this.wcFor(tabId).getURL());
    if (!origin) return 'granted'; // start page, about:blank — nothing to protect
    if (this.sessionAuthorized) return 'granted';
    const task = this.grantedForTask.get(origin);
    if (levelAllows(sitePermissions.level(this.profile, origin), level) || (task && levelAllows(task, level))) {
      return 'granted';
    }
    const answer = this.confirmDelegate.permission
      ? await this.confirmDelegate.permission({ origin, level, action: ask.action, ...(ask.preview ? { preview: ask.preview } : {}) })
      : await this.confirmDelegate.request(
          `Allow ${ask.action} on ${origin} for this task?`, ask.preview,
        ) ? 'once' : 'deny';
    if (answer === 'deny') return 'denied';
    if (answer === 'always') sitePermissions.set(this.profile, origin, level);
    else this.grantedForTask.set(origin, level);
    // The prompt showed this exact action (and its preview for a submit), so
    // approving it also answers the confirmation.
    return level === 'full' ? 'confirmed' : 'granted';
  }

  async previewAction(tabId: string, target: string | null): Promise<ActionPreview> {
    const wc = this.wcFor(tabId);
    if (target !== null) {
      return (
        await inFrames<ActionPreview>(wc, target, this.prelude(wc, false), (t) => `(${PREVIEW_FN.toString()})(${JSON.stringify(t)})`)
      ).value;
    }
    // The focused element, in whichever frame holds focus (frames first).
    for (const frame of [...subFrames(wc).map((f) => f.frame).reverse(), wc.mainFrame]) {
      const p = await evalPage<ActionPreview | null>(
        frame,
        PAGE_HELPERS,
        `document.hasFocus() && !/^(IFRAME|FRAME)$/.test(__bb.Focused().tagName) ? (${PREVIEW_FN.toString()})(null) : null`,
      ).catch(() => null);
      if (p) return p;
    }
    return { summary: 'Press a key on the page', pageUrl: wc.getURL() };
  }
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** How long a press lingers over a target and holds the button, by pace. */
export function pressTiming(pace: BrowsingPace, random: () => number = Math.random): { hover: number; hold: number } {
  const factor = pace === 'relaxed' ? 1.4 : pace === 'quick' ? 0.6 : 1;
  return {
    hover: Math.round((60 + random() * 50) * factor),
    hold: Math.round((55 + random() * 45) * factor),
  };
}
