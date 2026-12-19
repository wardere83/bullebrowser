import { registerPasswordIpc } from './passwords/service.js';
import { addConnector, removeConnector, connectorCatalog, enabledConnectors, listConnectors, setConnector } from './connectors/service.js';
import { accessibilityManager } from './accessibility.js';
import { normalizeAccessibility } from '../shared/accessibility.js';
import { app, type BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { assertAllowedDestination, grantFromInput, type ProviderId } from '@bullebrowser/agent-core';
import { finishUpdate, relaunchForUpdate, applyUpdate, checkForAppUpdates, dismissUpdateNotice, getUpdateDetails, getUpdateStatus, prepareUpdate, retryUpdate } from './updater.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { product } from '@bullebrowser/brand-tokens';
import {
  IPC,
  type AgentRunRequest,
  type AppInfo,
  type AppSettings,
  type LayoutBounds,
} from '../shared/ipc.js';
import { tabManager } from './tabs/manager.js';
import { saveUpdateTabs } from './storage/update-session.js';
import { historyStore } from './storage/history.js';
import { bookmarkStore } from './storage/bookmarks.js';
import { getSettings, setSettings } from './storage/settings.js';
import { conversationStore } from './storage/conversations.js';
import { sessionFileStore } from './storage/session-files.js';
import { projectStore } from './storage/projects.js';
import { feedbackStore } from './storage/feedback.js';
import { createFeedbackSyncer } from './feedback-sync.js';
import { readFundingSources } from '../shared/grant-sources.js';
import { savedGrants } from './storage/grants.js';
import { assistantNotes } from './storage/assistant-notes.js';
import { feedbackExport, feedbackMailto, normalizeFeedbackInput } from '../shared/feedback.js';
import { buildBrief, collectPlaybooks } from '../shared/strategy-brief.js';
import { renderPdf } from './render-pdf.js';
import { renderBriefPdf } from './brief-pdf.js';
import { startFundingPlatform } from './funding/platform.js';
import { transcribeAudio } from './voice.js';
import { prepareSpeech, synthesizeAudio } from './speech.js';
import { connectRealtimeVoice, disconnectRealtimeVoice, disposeRealtimeVoice } from './realtime-voice.js';
import {
  clearApiKey,
  hasApiKey,
  setApiKey,
} from './storage/secrets.js';
import {
  hasActiveAgentRuns,
  cancelAgentRun,
  controlAgentRun,
  replyAgentConfirm,
  startAgentRun,
} from './agent/run.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Chats and projects are not tied to any organization: every prompt starts
// fresh, so no one is locked into one organization's profile. Every chat and
// project on this device is listed and can be continued.
async function activeOrganizationId(): Promise<undefined> {
  return undefined;
}

export function registerIpc(win: BrowserWindow, getWindow: () => BrowserWindow | null = () => win) {
  // The funding platform has one door of its own (funding/rpc.ts).
  startFundingPlatform(getWindow);

  // These handlers capture this window. Release only our own channels when it
  // closes so macOS can recreate its browser window without duplicate handlers
  // or callbacks pointing at destroyed web contents. Funding RPC stays global.
  const channels = new Set<string>();
  const handle: typeof ipcMain.handle = (channel, listener) => {
    ipcMain.handle(channel, listener);
    channels.add(channel);
  };
  win.once('closed', () => {
    for (const channel of channels) ipcMain.removeHandler(channel);
  });

  // tabs
  handle(IPC.TAB_LIST, () => tabManager.list());
  handle(IPC.TAB_CREATE, (_e, url?: string) => tabManager.create(url));
  handle(IPC.TAB_CLOSE, (_e, id: string) => tabManager.close(id));
  handle(IPC.TAB_SWITCH, (_e, id: string) => tabManager.activate(id));
  handle(IPC.TAB_NAVIGATE, (_e, id: string, url: string) =>
    tabManager.navigate(id, url),
  );
  handle(IPC.TAB_RELOAD, (_e, id: string) => tabManager.reload(id));
  handle(IPC.TAB_BACK, (_e, id: string) => tabManager.back(id));
  handle(IPC.TAB_FORWARD, (_e, id: string) => tabManager.forward(id));
  handle(IPC.TAB_REORDER, (_e, ids: string[]) => tabManager.reorder(ids));

  // layout
  handle(IPC.LAYOUT_SET_BOUNDS, (_e, b: LayoutBounds) => tabManager.setBounds(b));

  // history & bookmarks
  handle(IPC.HISTORY_LIST, (_e, limit?: number) => historyStore.list(limit));
  handle(IPC.HISTORY_CLEAR, () => historyStore.clear());
  handle(IPC.BOOKMARK_LIST, () => bookmarkStore.list());
  handle(IPC.BOOKMARK_ADD, (_e, b: { url: string; title: string }) =>
    bookmarkStore.add(b),
  );
  handle(IPC.BOOKMARK_REMOVE, (_e, id: string) => bookmarkStore.remove(id));

  accessibilityManager.register(win.webContents, getSettings().accessibility);

  // Untrusted sites have no connector-management bridge. Check sender again in main.
  const connectorSender = (event: Electron.IpcMainInvokeEvent) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw new Error('Connectors are only available in app Settings.');
    }
  };
  handle(IPC.CONNECTOR_LIST, (event) => { connectorSender(event); return listConnectors(); });
  handle(IPC.CONNECTOR_SET, (event, id: unknown, enabled: unknown) => {
    connectorSender(event); return setConnector(id, enabled);
  });
  handle(IPC.CONNECTOR_ADD, (event, name: unknown, url: unknown) => { connectorSender(event); return addConnector(name, url); });
  handle(IPC.CONNECTOR_REMOVE, (event, id: unknown) => { connectorSender(event); return removeConnector(id); });
  handle(IPC.CONNECTOR_OPEN, (event, id: unknown) => {
    connectorSender(event);
    const entry = connectorCatalog().find((entry) => entry.id === id);
    if (!entry || !enabledConnectors().includes(entry.id)) throw new Error('Enable the connector first.');
    return tabManager.create(entry.url);
  });

  // Device-local grant data is only available to the app's top-level renderer.
  function checkGrantsSender(event: Electron.IpcMainInvokeEvent) {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw new Error('Saved grants are only available in the app.');
    }
  }
  handle(IPC.GRANTS_LIST, (event) => { checkGrantsSender(event); return savedGrants.list(); });
  handle(IPC.GRANTS_SAVE_SOURCE, (event, chatId: unknown, url: unknown) => {
    checkGrantsSender(event);
    if (typeof chatId !== 'string' || typeof url !== 'string') throw new Error('Invalid source.');
    const runs = conversationStore.get(chatId)?.taskRuns ?? [];
    const source = readFundingSources(runs.flatMap((run) => run.steps)).find((entry) => entry.url === url);
    if (!source) throw new Error('Only funding pages read in this chat can be saved here.');
    if (savedGrants.list().some((entry) => entry.website === url || entry.sourceUrl === url)) return;
    savedGrants.save(grantFromInput({
      funder: new URL(source.url).hostname, program: source.title, website: source.url,
      sourceUrl: source.url, sourceEvidence: source.evidence, notes: source.evidence,
    }));
    win.webContents.send(IPC.GRANTS_CHANGED, null);
  });
  handle(IPC.GRANTS_REMOVE, (event, id: unknown) => {
    checkGrantsSender(event);
    if (typeof id !== 'string' || id.length > 3000) throw new Error('Invalid grant ID.');
    return savedGrants.remove(id);
  });

  // settings & secrets
  handle(IPC.SETTINGS_GET, () => getSettings());
  handle(IPC.SETTINGS_SET, async (_e, patch: Partial<AppSettings>) => {
    const next = setSettings(patch);
    if (patch.accessibility !== undefined) await accessibilityManager.apply(normalizeAccessibility(next.accessibility));
    return next;
  });
  handle(IPC.UPDATE_APPLY, (_e, version: string) => applyUpdate(version));
  handle(IPC.UPDATE_FINISH, (event, version: string) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw new Error('Updates are only available from the app window.');
    }
    return finishUpdate(version, () => saveUpdateTabs(tabManager.list()), hasActiveAgentRuns);
  });
  handle(IPC.UPDATE_RELAUNCH, (event) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw new Error('Updates are only available from the app window.');
    }
    return relaunchForUpdate(() => saveUpdateTabs(tabManager.list()), hasActiveAgentRuns);
  });
  handle(IPC.UPDATE_GET_STATUS, () => getUpdateStatus());
  handle(IPC.UPDATE_PREPARE, (_e, version: string) => prepareUpdate(version));
  handle(IPC.UPDATE_RETRY, () => retryUpdate());
  handle(IPC.UPDATE_CHECK, () => checkForAppUpdates());
  handle(IPC.UPDATE_DETAILS, () => getUpdateDetails());
  handle(IPC.UPDATE_DISMISS, (_e, version: string) => dismissUpdateNotice(version));
  handle(IPC.SECRET_HAS_API_KEY, (_e, provider?: ProviderId) => hasApiKey(provider));
  handle(IPC.SECRET_SET_API_KEY, (_e, key: string, provider?: ProviderId) => setApiKey(key, provider));
  handle(IPC.SECRET_CLEAR_API_KEY, (_e, provider?: ProviderId) => clearApiKey(provider));

  // conversations
  handle(IPC.CONVERSATION_LIST, async () => conversationStore.list(await activeOrganizationId()));
  handle(IPC.CONVERSATION_GET, async (_e, id: string) =>
    conversationStore.get(id, await activeOrganizationId()),
  );
  handle(IPC.CONVERSATION_NEW, async () => conversationStore.create(await activeOrganizationId()));
  handle(IPC.CONVERSATION_DELETE, async (_e, id: string) =>
    conversationStore.delete(id, await activeOrganizationId()),
  );
  handle(IPC.CONVERSATION_DELETE_ALL, async () => conversationStore.deleteAll(await activeOrganizationId()));

  // saved passwords
  const releasePasswords = registerPasswordIpc(win, handle);
  win.once('closed', releasePasswords);

  handle(IPC.CONVERSATION_SCRATCHPAD, async (_e, id: string, text: string) => {
    conversationStore.setScratchpad(id, text, await activeOrganizationId());
  });
  // The Session Scratchpad's take-away PDF, generated only on explicit export.
  handle(IPC.CONVERSATION_BRIEF_PDF, async (event, id: string) => {
    appWindowOnly(event);
    const conversation = typeof id === 'string' ? conversationStore.get(id, await activeOrganizationId()) : null;
    if (!conversation) throw new Error('Conversation not found');
    const playbooks = collectPlaybooks(conversation.taskRuns ?? []);
    if (playbooks.length === 0) throw new Error('There is no strategy to download yet. Ask BulleBrowser to find funding first.');
    const now = Date.now();
    const brief = buildBrief(playbooks, now);
    const result = await dialog.showSaveDialog(win, {
      title: 'Save strategy brief',
      defaultPath: join(app.getPath('documents'), `Funding Strategy Brief ${new Date(now).toISOString().slice(0, 10)}.pdf`),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (result.canceled || !result.filePath) return false;
    writeFileSync(result.filePath, await renderBriefPdf(playbooks, now, renderPdf, { product: product.name, brief }));
    return true;
  });

  // agent
  handle(IPC.AGENT_RUN, (_e, req: AgentRunRequest) => startAgentRun(win, req));
  handle(IPC.AGENT_CANCEL, (_e, runId: string) => cancelAgentRun(runId));
  handle(IPC.AGENT_CONTROL, (_e, runId: string, command: string) => controlAgentRun(runId, command));
  handle(
    IPC.AGENT_CONFIRM_REPLY,
    (_e, runId: string, id: string, approved: boolean) =>
      replyAgentConfirm(runId, id, approved),
  );
  // Screenshot the active tab for a composer attachment. Reuses the same
  // capturePage the agent's screenshot tool uses.
  handle(IPC.AGENT_CAPTURE, async () => {
    const id = tabManager.getActiveId();
    const view = id ? tabManager.getView(id) : null;
    if (!id || !view) return null;
    assertAllowedDestination(tabManager.getNavigationUrl(id) ?? '');
    assertAllowedDestination(view.webContents.getURL());
    return tabManager.withoutBrowsingCloud(id, async () => {
      const image = await view.webContents.capturePage();
      assertAllowedDestination(tabManager.getNavigationUrl(id) ?? '');
      assertAllowedDestination(view.webContents.getURL());
      return { pngBase64: image.toPNG().toString('base64'), url: view.webContents.getURL() };
    });
  });

  // session files
  handle(IPC.FILE_PICK, async () => {
    const result = await dialog.showOpenDialog(win, {
      title: 'Attach files',
      properties: ['openFile', 'multiSelections'],
    });
    if (result.canceled || result.filePaths.length === 0) return [];
    return sessionFileStore.add(result.filePaths);
  });
  handle(IPC.FILE_LIST, () => sessionFileStore.list());
  handle(IPC.FILE_REMOVE, (_e, id: string) => sessionFileStore.remove(id));

  // projects
  handle(IPC.PROJECT_LIST, async () => projectStore.list(await activeOrganizationId()));
  handle(IPC.PROJECT_GET, async (_e, id: string) => projectStore.get(id, await activeOrganizationId()));
  handle(IPC.PROJECT_CREATE, async (_e, name: string) =>
    projectStore.create(name, await activeOrganizationId()),
  );
  // A project that is not visible under the active organization is treated as missing.
  const ownProject = async (id: string) => projectStore.get(id, await activeOrganizationId()) !== null;
  handle(
    IPC.PROJECT_UPDATE,
    async (_e, id: string, patch: { name?: string; instructions?: string }) =>
      (await ownProject(id)) ? projectStore.update(id, patch) : null,
  );
  handle(IPC.PROJECT_ATTACH_FILES, async (_e, id: string, fileIds: string[]) =>
    (await ownProject(id)) ? projectStore.attachFiles(id, fileIds) : null,
  );
  handle(IPC.PROJECT_DELETE, async (_e, id: string) => {
    if (await ownProject(id)) projectStore.delete(id);
  });

  // voice → local transcription (no API key)
  handle(IPC.VOICE_TRANSCRIBE, (event, audio: Float32Array) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw new Error('Voice transcription is only available in the app.');
    }
    return transcribeAudio(audio);
  });
  handle(IPC.VOICE_PREPARE_SPEECH, (event) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw new Error('Voice is only available in the app.');
    }
    return prepareSpeech();
  });
  handle(IPC.VOICE_SYNTHESIZE, (event, text: string) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw new Error('Voice is only available in the app.');
    }
    return synthesizeAudio(text);
  });
  // Only the app's top-level chrome may connect live voice; website frames
  // cannot use the user's saved key or terminate a session owned by the app.
  handle(IPC.VOICE_CONNECT_REALTIME, (event, offerSdp: string) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw new Error('Live voice is only available in the app.');
    }
    return connectRealtimeVoice(event.sender.id, offerSdp);
  });
  handle(IPC.VOICE_DISCONNECT_REALTIME, (event, callId: string) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw new Error('Live voice is only available in the app.');
    }
    return disconnectRealtimeVoice(event.sender.id, callId);
  });
  const voiceOwnerId = win.webContents.id;
  win.webContents.once('destroyed', () => disposeRealtimeVoice(voiceOwnerId));
  win.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) disposeRealtimeVoice(voiceOwnerId);
  });

  // app info
  handle(IPC.APP_GET_INFO, (): AppInfo => {
    let thirdPartyNotices: AppInfo['thirdPartyNotices'] = [];
    try {
      const noticesPath = join(__dirname, '../renderer/third-party-notices.json');
      thirdPartyNotices = JSON.parse(readFileSync(noticesPath, 'utf-8'));
    } catch {
      /* notices file is generated at build time; ok if missing in dev */
    }
    return {
      name: product.name,
      version: app.getVersion(),
      electronVersion: process.versions.electron,
      chromeVersion: process.versions.chrome,
      platform: process.platform,
      thirdPartyNotices,
    };
  });
  handle(IPC.APP_QUIT, () => app.quit());

  // Feedback and saved notes are personal data managed only from the app's own
  // window, never from a page or an embedded frame.
  // Shared ratings go to the team's feedback receiver in the background; any
  // that could not be sent are retried on the next change or next launch.
  const syncFeedbackSoon = createFeedbackSyncer(() => ({ store: feedbackStore, version: app.getVersion(), platform: process.platform }));
  setTimeout(() => { void syncFeedbackSoon(); }, 20_000).unref?.();
  const appWindowOnly = (event: Electron.IpcMainInvokeEvent) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw new Error('This is only available from the app window.');
    }
  };
  handle(IPC.FEEDBACK_LIST, (event) => { appWindowOnly(event); return feedbackStore.list(); });
  handle(IPC.FEEDBACK_SET, (event, input: unknown) => {
    appWindowOnly(event);
    const valid = normalizeFeedbackInput(input);
    if (!valid) throw new Error('That rating could not be saved.');
    const saved = feedbackStore.set(valid, app.getVersion());
    void syncFeedbackSoon();
    return saved;
  });
  handle(IPC.FEEDBACK_CLEAR, (event) => { appWindowOnly(event); feedbackStore.clear(); void syncFeedbackSoon(); });
  handle(IPC.FEEDBACK_SHARING_GET, (event) => { appWindowOnly(event); return feedbackStore.sharing(); });
  handle(IPC.FEEDBACK_SHARING_SET, (event, on: unknown) => {
    appWindowOnly(event);
    if (typeof on !== 'boolean') throw new Error('Choose on or off.');
    feedbackStore.setSharing(on);
    void syncFeedbackSoon();
  });
  handle(IPC.FEEDBACK_EXPORT, async (event) => {
    appWindowOnly(event);
    const result = await dialog.showSaveDialog(win, {
      title: 'Save feedback',
      defaultPath: join(app.getPath('documents'), 'bullebrowser-feedback.json'),
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) return false;
    writeFileSync(result.filePath, feedbackExport(feedbackStore.list(), app.getVersion(), Date.now()), 'utf-8');
    return true;
  });
  handle(IPC.FEEDBACK_EMAIL, async (event) => {
    appWindowOnly(event);
    const entries = feedbackStore.list();
    if (entries.length === 0) throw new Error('There is no feedback to email yet.');
    await shell.openExternal(feedbackMailto(entries, app.getVersion()));
  });
  handle(IPC.NOTES_LIST, (event) => { appWindowOnly(event); return assistantNotes.list(); });
  handle(IPC.NOTES_REMOVE, (event, id: unknown) => {
    appWindowOnly(event);
    if (typeof id !== 'string') throw new Error('That note could not be found.');
    assistantNotes.remove(id);
  });
  handle(IPC.NOTES_CLEAR, (event) => { appWindowOnly(event); assistantNotes.clear(); });

  // Chrome is the app interface, never a browsing surface. Reply links and
  // window.open requests belong in the managed web pane, keeping chat intact.
  const openReplyLink = (url: string) => {
    try {
      if (/^mailto:support@bullebrowser\.com$/i.test(url)) {
        void shell.openExternal(url).catch((error) => console.warn('[support] Could not open email:', error));
        return;
      }
      if (!['http:', 'https:'].includes(new URL(url).protocol)) return;
      void tabManager.create(url).catch((error) => console.warn('[tabs] Could not open link:', error));
    } catch {
      // Invalid or non-web destinations cannot replace the app interface.
    }
  };
  win.webContents.setWindowOpenHandler(({ url }) => {
    openReplyLink(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    openReplyLink(url);
  });
}
