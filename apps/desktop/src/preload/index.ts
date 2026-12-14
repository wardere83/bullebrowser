// Preload bridge. Exposes the typed BrowserBridge surface to the
// renderer via contextBridge — no Node, no Electron globals leak.

import { contextBridge, ipcRenderer } from 'electron';
import {
  IPC,
  type AgentRunRequest,
  type AppSettings,
  type BrowserBridge,
} from '../shared/ipc.js';
import {
  FUNDING_METHODS,
  type FundingBridge,
  type FundingEvent,
  type FundingNamespace,
} from '../shared/funding.js';

const subscribe = <T>(channel: string, cb: (payload: T) => void) => {
  const handler = (_e: unknown, payload: T) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.off(channel, handler);
};

// The funding platform goes through one call channel. Each method listed in the
// shared table becomes a function here; main checks the name, the sender, the
// active organization and the permission again before anything runs.
const fundingCalls = Object.fromEntries(
  (Object.keys(FUNDING_METHODS) as FundingNamespace[]).map((namespace) => [
    namespace,
    Object.fromEntries(
      Object.keys(FUNDING_METHODS[namespace]).map((method) => [
        method,
        (...args: unknown[]) => ipcRenderer.invoke(IPC.FUNDING_CALL, namespace, method, args),
      ]),
    ),
  ]),
) as unknown as Omit<FundingBridge, 'onEvent'>;

const bridge: BrowserBridge = {
  connectors: {
    list: () => ipcRenderer.invoke(IPC.CONNECTOR_LIST),
    add: (name, url) => ipcRenderer.invoke(IPC.CONNECTOR_ADD, name, url),
    remove: (id) => ipcRenderer.invoke(IPC.CONNECTOR_REMOVE, id),
    set: (id, enabled) => ipcRenderer.invoke(IPC.CONNECTOR_SET, id, enabled),
    open: (id) => ipcRenderer.invoke(IPC.CONNECTOR_OPEN, id),
  },
  tabs: {
    list: () => ipcRenderer.invoke(IPC.TAB_LIST),
    create: (url) => ipcRenderer.invoke(IPC.TAB_CREATE, url),
    close: (id) => ipcRenderer.invoke(IPC.TAB_CLOSE, id),
    switch: (id) => ipcRenderer.invoke(IPC.TAB_SWITCH, id),
    navigate: (id, url) => ipcRenderer.invoke(IPC.TAB_NAVIGATE, id, url),
    reload: (id) => ipcRenderer.invoke(IPC.TAB_RELOAD, id),
    back: (id) => ipcRenderer.invoke(IPC.TAB_BACK, id),
    forward: (id) => ipcRenderer.invoke(IPC.TAB_FORWARD, id),
    reorder: (ids) => ipcRenderer.invoke(IPC.TAB_REORDER, ids),
    onUpdated: (cb) => subscribe(IPC.TAB_UPDATED, cb),
  },
  layout: {
    setBounds: (b) => ipcRenderer.invoke(IPC.LAYOUT_SET_BOUNDS, b),
  },
  history: {
    list: (limit) => ipcRenderer.invoke(IPC.HISTORY_LIST, limit),
    clear: () => ipcRenderer.invoke(IPC.HISTORY_CLEAR),
  },
  bookmarks: {
    list: () => ipcRenderer.invoke(IPC.BOOKMARK_LIST),
    add: (b) => ipcRenderer.invoke(IPC.BOOKMARK_ADD, b),
    remove: (id) => ipcRenderer.invoke(IPC.BOOKMARK_REMOVE, id),
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC.SETTINGS_GET),
    set: (patch: Partial<AppSettings>) => ipcRenderer.invoke(IPC.SETTINGS_SET, patch),
  },
  secrets: {
    hasApiKey: (p) => ipcRenderer.invoke(IPC.SECRET_HAS_API_KEY, p),
    setApiKey: (k, p) => ipcRenderer.invoke(IPC.SECRET_SET_API_KEY, k, p),
    clearApiKey: (p) => ipcRenderer.invoke(IPC.SECRET_CLEAR_API_KEY, p),
  },
  conversations: {
    list: () => ipcRenderer.invoke(IPC.CONVERSATION_LIST),
    get: (id) => ipcRenderer.invoke(IPC.CONVERSATION_GET, id),
    create: () => ipcRenderer.invoke(IPC.CONVERSATION_NEW),
    setScratchpad: (id, text) => ipcRenderer.invoke(IPC.CONVERSATION_SCRATCHPAD, id, text),
    downloadBrief: (id) => ipcRenderer.invoke(IPC.CONVERSATION_BRIEF_PDF, id),
    delete: (id) => ipcRenderer.invoke(IPC.CONVERSATION_DELETE, id),
    deleteAll: () => ipcRenderer.invoke(IPC.CONVERSATION_DELETE_ALL),
  },
  passwords: {
    list: () => ipcRenderer.invoke(IPC.PASSWORD_LIST),
    remove: (id) => ipcRenderer.invoke(IPC.PASSWORD_DELETE, id),
    importFile: () => ipcRenderer.invoke(IPC.PASSWORD_IMPORT),
    fill: (tabId, loginId) => ipcRenderer.invoke(IPC.PASSWORD_FILL, tabId, loginId),
    replyOffer: (id, choice) => ipcRenderer.invoke(IPC.PASSWORD_OFFER_REPLY, id, choice),
    state: (tabId) => ipcRenderer.invoke(IPC.PASSWORD_STATE_GET, tabId),
    onState: (cb) => subscribe(IPC.PASSWORD_STATE, cb),
    onOffer: (cb) => subscribe(IPC.PASSWORD_OFFER, cb),
  },
  grants: {
    list: () => ipcRenderer.invoke(IPC.GRANTS_LIST),
    saveSource: (conversationId, url) => ipcRenderer.invoke(IPC.GRANTS_SAVE_SOURCE, conversationId, url),
    remove: (id) => ipcRenderer.invoke(IPC.GRANTS_REMOVE, id),
    onChanged: (cb) => subscribe(IPC.GRANTS_CHANGED, cb),
  },
  agent: {
    run: (req: AgentRunRequest) => ipcRenderer.invoke(IPC.AGENT_RUN, req),
    cancel: (runId) => ipcRenderer.invoke(IPC.AGENT_CANCEL, runId),
    control: (runId, command) => ipcRenderer.invoke(IPC.AGENT_CONTROL, runId, command),
    onStep: (cb) => subscribe(IPC.AGENT_STEP, cb),
    onResult: (cb) => subscribe(IPC.AGENT_RESULT, cb),
    onConfirmRequest: (cb) => subscribe(IPC.AGENT_CONFIRM_REQUEST, cb),
    onAddress: (cb) => subscribe(IPC.AGENT_ADDRESS, cb),
    replyConfirm: (runId, id, approved) =>
      ipcRenderer.invoke(IPC.AGENT_CONFIRM_REPLY, runId, id, approved),
    captureScreenshot: () => ipcRenderer.invoke(IPC.AGENT_CAPTURE),
  },
  files: {
    pick: () => ipcRenderer.invoke(IPC.FILE_PICK),
    list: () => ipcRenderer.invoke(IPC.FILE_LIST),
    remove: (id) => ipcRenderer.invoke(IPC.FILE_REMOVE, id),
  },
  projects: {
    list: () => ipcRenderer.invoke(IPC.PROJECT_LIST),
    get: (id) => ipcRenderer.invoke(IPC.PROJECT_GET, id),
    create: (name) => ipcRenderer.invoke(IPC.PROJECT_CREATE, name),
    update: (id, patch) => ipcRenderer.invoke(IPC.PROJECT_UPDATE, id, patch),
    attachFiles: (id, fileIds) => ipcRenderer.invoke(IPC.PROJECT_ATTACH_FILES, id, fileIds),
    delete: (id) => ipcRenderer.invoke(IPC.PROJECT_DELETE, id),
  },
  voice: {
    transcribe: (audio) => ipcRenderer.invoke(IPC.VOICE_TRANSCRIBE, audio),
    prepareSpeech: () => ipcRenderer.invoke(IPC.VOICE_PREPARE_SPEECH),
    synthesize: (text) => ipcRenderer.invoke(IPC.VOICE_SYNTHESIZE, text),
    connectRealtime: (offerSdp) => ipcRenderer.invoke(IPC.VOICE_CONNECT_REALTIME, offerSdp),
    disconnectRealtime: (callId) => ipcRenderer.invoke(IPC.VOICE_DISCONNECT_REALTIME, callId),
  },
  updates: {
    status: () => ipcRenderer.invoke(IPC.UPDATE_GET_STATUS),
    onStatus: (cb) => subscribe(IPC.UPDATE_STATUS, cb),
    prepare: (version) => ipcRenderer.invoke(IPC.UPDATE_PREPARE, version),
    apply: (version) => ipcRenderer.invoke(IPC.UPDATE_APPLY, version),
    finish: (version) => ipcRenderer.invoke(IPC.UPDATE_FINISH, version),
    relaunch: () => ipcRenderer.invoke(IPC.UPDATE_RELAUNCH),
    retry: () => ipcRenderer.invoke(IPC.UPDATE_RETRY),
    check: () => ipcRenderer.invoke(IPC.UPDATE_CHECK),
    details: () => ipcRenderer.invoke(IPC.UPDATE_DETAILS),
    dismiss: (version) => ipcRenderer.invoke(IPC.UPDATE_DISMISS, version),
  },
  feedback: {
    list: () => ipcRenderer.invoke(IPC.FEEDBACK_LIST),
    set: (input) => ipcRenderer.invoke(IPC.FEEDBACK_SET, input),
    clear: () => ipcRenderer.invoke(IPC.FEEDBACK_CLEAR),
    exportFile: () => ipcRenderer.invoke(IPC.FEEDBACK_EXPORT),
    email: () => ipcRenderer.invoke(IPC.FEEDBACK_EMAIL),
    sharing: () => ipcRenderer.invoke(IPC.FEEDBACK_SHARING_GET),
    setSharing: (on) => ipcRenderer.invoke(IPC.FEEDBACK_SHARING_SET, on),
  },
  notes: {
    list: () => ipcRenderer.invoke(IPC.NOTES_LIST),
    remove: (id) => ipcRenderer.invoke(IPC.NOTES_REMOVE, id),
    clear: () => ipcRenderer.invoke(IPC.NOTES_CLEAR),
  },
  app: {
    info: () => ipcRenderer.invoke(IPC.APP_GET_INFO),
    quit: () => ipcRenderer.invoke(IPC.APP_QUIT),
  },
  ui: {
    onAskAgent: (cb) => subscribe(IPC.UI_ASK_AGENT, cb),
  },
  funding: {
    ...fundingCalls,
    onEvent: (cb) => subscribe<FundingEvent>(IPC.FUNDING_EVENT, cb),
  },
};

contextBridge.exposeInMainWorld('bullebrowser', bridge);
