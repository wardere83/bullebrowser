import type { AssistantNote, GrantOpportunity, ToolCallRecord, ConnectorId, ConnectorState } from '@bullebrowser/agent-core';
import { DEFAULT_ACCESSIBILITY, type AccessibilityPreferences } from './accessibility.js';
// Single source of truth for IPC channel names and the typed bridge
// surface. Both the preload script and the renderer consume this so we
// never duplicate string literals across processes.

import type { BrowserTaskId, ModelId, ProviderId } from '@bullebrowser/agent-core';
import type { AgentStepEvent } from './agent-events.js';
import type { FundingBridge } from './funding.js';
import type { FeedbackEntry, FeedbackInput } from './feedback.js';

export const IPC = {
  // Tabs
  TAB_LIST: 'tab:list',
  TAB_CREATE: 'tab:create',
  TAB_CLOSE: 'tab:close',
  TAB_SWITCH: 'tab:switch',
  TAB_NAVIGATE: 'tab:navigate',
  TAB_RELOAD: 'tab:reload',
  TAB_BACK: 'tab:back',
  TAB_FORWARD: 'tab:forward',
  TAB_REORDER: 'tab:reorder',
  TAB_UPDATED: 'tab:updated', // main → renderer broadcast
  // Layout
  LAYOUT_SET_BOUNDS: 'layout:set-bounds',
  // History / bookmarks
  HISTORY_LIST: 'history:list',
  HISTORY_CLEAR: 'history:clear',
  BOOKMARK_LIST: 'bookmark:list',
  BOOKMARK_ADD: 'bookmark:add',
  BOOKMARK_REMOVE: 'bookmark:remove',
  // Browser-backed connectors (app chrome only)
  CONNECTOR_LIST: 'connector:list',
  CONNECTOR_SET: 'connector:set',
  CONNECTOR_OPEN: 'connector:open',
  CONNECTOR_ADD: 'connector:add',
  CONNECTOR_REMOVE: 'connector:remove',
  // Settings / secrets
  SETTINGS_GET: 'settings:get',
  SETTINGS_SET: 'settings:set',
  SECRET_HAS_API_KEY: 'secret:has-api-key',
  SECRET_SET_API_KEY: 'secret:set-api-key',
  SECRET_CLEAR_API_KEY: 'secret:clear-api-key',
  // Agent
  AGENT_RUN: 'agent:run',
  AGENT_CANCEL: 'agent:cancel',
  AGENT_STEP: 'agent:step', // main → renderer stream
  AGENT_ADDRESS: 'agent:address', // main → renderer: the agent types a destination
  AGENT_RESULT: 'agent:result', // main → renderer final task result
  AGENT_CONFIRM_REQUEST: 'agent:confirm-request', // main → renderer
  AGENT_CONFIRM_REPLY: 'agent:confirm-reply',
  AGENT_CONTROL: 'agent:control',
  AGENT_CAPTURE: 'agent:capture', // screenshot the active tab for an attachment
  GRANTS_LIST: 'grants:list',
  GRANTS_SAVE_SOURCE: 'grants:save-source',
  GRANTS_REMOVE: 'grants:remove',
  GRANTS_CHANGED: 'grants:changed', // main → renderer; reload saved entries
  // Attachments — session files, projects, voice
  FILE_PICK: 'file:pick',
  FILE_LIST: 'file:list',
  FILE_REMOVE: 'file:remove',
  PROJECT_LIST: 'project:list',
  PROJECT_GET: 'project:get',
  PROJECT_CREATE: 'project:create',
  PROJECT_UPDATE: 'project:update',
  PROJECT_ATTACH_FILES: 'project:attach-files',
  PROJECT_DELETE: 'project:delete',
  VOICE_TRANSCRIBE: 'voice:transcribe',
  VOICE_PREPARE_SPEECH: 'voice:prepare-speech',
  VOICE_SYNTHESIZE: 'voice:synthesize',
  VOICE_CONNECT_REALTIME: 'voice:connect-realtime',
  VOICE_DISCONNECT_REALTIME: 'voice:disconnect-realtime',
  // Conversations
  CONVERSATION_LIST: 'conversation:list',
  CONVERSATION_GET: 'conversation:get',
  CONVERSATION_NEW: 'conversation:new',
  CONVERSATION_DELETE: 'conversation:delete',
  CONVERSATION_DELETE_ALL: 'conversation:delete-all',
  // Saved passwords
  PASSWORD_STATE: 'password:state', // main → renderer: a tab's sign-in form and saved logins
  PASSWORD_STATE_GET: 'password:state-get',
  PASSWORD_OFFER: 'password:offer', // main → renderer: offer to save a sign-in
  PASSWORD_OFFER_REPLY: 'password:offer-reply',
  PASSWORD_FILL: 'password:fill-request',
  PASSWORD_LIST: 'password:list',
  PASSWORD_DELETE: 'password:delete',
  PASSWORD_IMPORT: 'password:import',
  CONVERSATION_SCRATCHPAD: 'conversation:scratchpad',
  CONVERSATION_BRIEF_PDF: 'conversation:brief-pdf',
  // App
  APP_GET_INFO: 'app:get-info',
  APP_QUIT: 'app:quit',
  // Updates
  UPDATE_STATUS: 'update:status', // main → renderer
  UPDATE_GET_STATUS: 'update:get-status',
  UPDATE_PREPARE: 'update:prepare',
  UPDATE_APPLY: 'update:apply',
  UPDATE_FINISH: 'update:finish',
  UPDATE_RELAUNCH: 'update:relaunch',
  UPDATE_RETRY: 'update:retry',
  UPDATE_CHECK: 'update:check',
  UPDATE_DETAILS: 'update:details',
  UPDATE_DISMISS: 'update:dismiss',
  // Feedback on replies and strategy playbooks (stays on the device)
  FEEDBACK_LIST: 'feedback:list',
  FEEDBACK_SET: 'feedback:set',
  FEEDBACK_CLEAR: 'feedback:clear',
  FEEDBACK_EXPORT: 'feedback:export',
  FEEDBACK_EMAIL: 'feedback:email',
  FEEDBACK_SHARING_GET: 'feedback:sharing-get',
  FEEDBACK_SHARING_SET: 'feedback:sharing-set',
  // Notes the assistant keeps between conversations
  NOTES_LIST: 'notes:list',
  NOTES_REMOVE: 'notes:remove',
  NOTES_CLEAR: 'notes:clear',
  // UI events from main → renderer
  UI_ASK_AGENT: 'ui:ask-agent', // right-click context menu hands a prompt to the AI panel
  // Funding platform. One typed call channel instead of one channel per method:
  // the method table in shared/funding.ts is the allowlist, and main checks the
  // sender, the active organization and the method's permission in one place.
  FUNDING_CALL: 'funding:call',
  FUNDING_EVENT: 'funding:event', // main → renderer
} as const;

export type IpcChannel = (typeof IPC)[keyof typeof IPC];

// Two very different asks share one channel, so the renderer needs to tell
// them apart: `browse_access` is the once-per-task "may I drive your browser?"
// prompt shown inline in the chat, while `destructive` is the per-action
// warning (submitting, purchasing, deleting) shown as a modal.
export interface AgentConfirmRequest {
  runId: string;
  id: string;
  message: string;
  kind: 'browse_access' | 'destructive';
}

export interface AgentResultEvent {
  runId: string;
  conversationId: string;
  status: 'completed' | 'failed' | 'cancelled';
  text: string;
  error?: string;
}

// A published release is prepared without interrupting the current session.
// Its binaries become active after the user's next normal quit and reopen.
export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'downloading'; version: string; percent?: number; phase?: 'preparing' }
  | { state: 'ready'; version: string; scheduled?: boolean }
  | { state: 'deferred'; version: string; preparedVersion: string }
  | { state: 'error'; version: string; message: string; retryable?: boolean };

export interface TabState {
  id: string;
  title: string;
  url: string;
  loading: boolean;
  loadError?: { code: number; message: string };
  canGoBack: boolean;
  canGoForward: boolean;
  faviconUrl?: string;
  active: boolean;
}

export interface LayoutBounds {
  modalOpen?: boolean; // hide native pages while a renderer dialog is open
  topInset: number; // pixels reserved at the top for chrome
  rightInset: number; // pixels reserved on the right for the AI panel (0 when closed)
}

export interface AppSettings {
  accessibility?: AccessibilityPreferences;
  defaultModel: ModelId;
  aiPanelOpen: boolean;
  searchProvider: 'bullebrowser' | 'google' | 'bing';
  homepageUrl: string;
  /** Press the least-permissive option on common cookie banners. */
  autoDismissConsent: boolean;
  /** Default step budget per agent task (weighted; raise per task). */
  stepBudget: number;
  /**
   * How fast the visible cursor moves, scrolls and types while a task runs.
   * Natural is an unhurried human tempo; reduced motion always wins.
   */
  browsingPace: BrowsingPace;
}

export type BrowsingPace = 'relaxed' | 'natural' | 'quick';

export const DEFAULT_SETTINGS: AppSettings = {
  accessibility: DEFAULT_ACCESSIBILITY,
  defaultModel: 'claude-opus-5-5',
  aiPanelOpen: true,
  searchProvider: 'bullebrowser',
  homepageUrl: 'about:blank',
  autoDismissConsent: true,
  stepBudget: 40,
  browsingPace: 'natural',
};

export interface HistoryEntry {
  url: string;
  title: string;
  visitedAt: number;
}

export interface Bookmark {
  id: string;
  url: string;
  title: string;
  addedAt: number;
}

/** A saved login as BulleBrowser's own controls see it: never the password. */
export interface SavedLoginSummary {
  id: string;
  origin: string;
  username: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
}

/** Whether a tab's page has a sign-in form, and the logins saved for its site. */
export interface PasswordState {
  tabId: string;
  origin: string | null;
  hasForm: boolean;
  logins: Array<{ id: string; username: string }>;
}

/** An offer to save (or update) the sign-in someone just used. */
export interface PasswordOffer {
  id: string;
  tabId: string;
  origin: string;
  username: string;
  update: boolean;
}

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
}

export interface TaskRunLog {
  id: string;
  startedAt: number;
  finishedAt: number;
  status: 'completed' | 'failed' | 'cancelled';
  steps: AgentStepEvent[];
  calls?: ToolCallRecord[];
  consents: { kind: 'browse_access' | 'destructive'; approved: boolean; at: number }[];
}

export interface ConversationDetail extends ConversationSummary {
  /** User-authored notes for this conversation only. */
  scratchpad?: string;
  taskRuns?: TaskRunLog[];
  messages: { role: 'user' | 'assistant'; content: string; timestamp: number }[];
  /**
   * The organization this chat belongs to. A chat is bound to the organization
   * that was active when it was first used and is only listed, read or
   * continued under that organization. Absent on chats from before
   * organizations existed, which stay visible until they are next used.
   */
  organizationId?: string | null;
}

// A file the user uploaded into the current session. Bytes live under
// userData/session-files; this is the metadata the UI and agent see. Files are
// swept 8 days after upload — retention is enforced in the store, and
// `expiresAt` is surfaced so the UI can say so.
export interface SessionFile {
  id: string;
  name: string;
  mime: string;
  sizeBytes: number;
  addedAt: number;
  expiresAt: number; // addedAt + 8 days
  // Whether we could read it as text for agent context. Binary files (images,
  // archives) still upload and attach, but carry no inline excerpt.
  isText: boolean;
}

export interface ProjectSummary {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  fileCount: number;
}

export interface ProjectDetail extends ProjectSummary {
  // Standing instructions the agent should treat as always-on context for any
  // task run "in" this project.
  instructions: string;
  fileIds: string[];
  /** The organization the project belongs to; absent on projects from before organizations. */
  organizationId?: string | null;
}

// What the user attached to a single run. The renderer sends only references
// (ids/urls); main resolves the actual content when it enriches the prompt, so
// large file text never rides the IPC round-trip twice.
export type RunAttachment =
  | { kind: 'file'; fileId: string; name: string }
  | { kind: 'project'; projectId: string; name: string }
  | { kind: 'screenshot'; url: string };

export interface AgentRunRequest {
  browserTask?: BrowserTaskId;
  conversationId: string;
  userMessage: string;
  model: ModelId;
  skillId?: string;
  // Optional context the user attached via the "+" menu. Additive: an empty or
  // absent list runs exactly as before.
  attachments?: RunAttachment[];
  /** Step budget for this task; defaults to the Settings value. */
  budget?: number;
  /** The funding document the user has open, so answers can be about it. */
  focusRfpId?: string;
}

export interface AppInfo {
  name: string;
  version: string;
  electronVersion: string; // shown only on the About page
  chromeVersion: string; // shown only on the About page
  platform: NodeJS.Platform;
  thirdPartyNotices: { name: string; version: string; license: string }[];
}

// The shape exposed by preload as window.bullebrowser
export interface BrowserBridge {
  connectors: {
    list(): Promise<ConnectorState[]>;
    add(name: string, url: string): Promise<ConnectorState[]>;
    remove(id: string): Promise<ConnectorState[]>;
    set(id: ConnectorId, enabled: boolean): Promise<ConnectorState[]>;
    open(id: ConnectorId): Promise<TabState>;
  };
  tabs: {
    list(): Promise<TabState[]>;
    create(url?: string): Promise<TabState>;
    close(id: string): Promise<void>;
    switch(id: string): Promise<void>;
    navigate(id: string, url: string): Promise<void>;
    reload(id: string): Promise<void>;
    back(id: string): Promise<void>;
    forward(id: string): Promise<void>;
    reorder(orderedIds: string[]): Promise<void>;
    onUpdated(cb: (tabs: TabState[]) => void): () => void;
  };
  layout: {
    setBounds(bounds: LayoutBounds): Promise<void>;
  };
  history: {
    list(limit?: number): Promise<HistoryEntry[]>;
    clear(): Promise<void>;
  };
  bookmarks: {
    list(): Promise<Bookmark[]>;
    add(b: { url: string; title: string }): Promise<Bookmark>;
    remove(id: string): Promise<void>;
  };
  settings: {
    get(): Promise<AppSettings>;
    set(patch: Partial<AppSettings>): Promise<AppSettings>;
  };
  secrets: {
    hasApiKey(provider?: ProviderId | 'brave'): Promise<boolean>;
    setApiKey(key: string, provider?: ProviderId | 'brave'): Promise<void>;
    clearApiKey(provider?: ProviderId | 'brave'): Promise<void>;
  };
  passwords: {
    list(): Promise<SavedLoginSummary[]>;
    remove(id: string): Promise<void>;
    /** Pick an exported .csv and import it; null if the person cancelled. */
    importFile(): Promise<{ imported: number; skipped: number } | null>;
    /** Fill a saved login; with several and none named, BulleBrowser asks which. */
    fill(tabId: string, loginId?: string): Promise<void>;
    replyOffer(id: string, choice: 'save' | 'never' | 'dismiss'): Promise<'done' | 'expired'>;
    state(tabId: string): Promise<PasswordState>;
    onState(cb: (state: PasswordState) => void): () => void;
    onOffer(cb: (offer: PasswordOffer) => void): () => void;
  };
  conversations: {
    list(): Promise<ConversationSummary[]>;
    get(id: string): Promise<ConversationDetail | null>;
    create(): Promise<ConversationDetail>;
    setScratchpad(id: string, text: string): Promise<void>;
    /** Saves the Session Scratchpad's strategy brief as a PDF. False when the save was cancelled. */
    downloadBrief(id: string): Promise<boolean>;
    delete(id: string): Promise<void>;
    /** Every chat in History; resolves to how many were deleted. */
    deleteAll(): Promise<number>;
  };
  grants: {
    list(): Promise<GrantOpportunity[]>;
    saveSource(conversationId: string, url: string): Promise<void>;
    remove(id: string): Promise<GrantOpportunity[]>;
    onChanged(cb: () => void): () => void;
  };
  agent: {
    run(req: AgentRunRequest): Promise<{ runId: string }>;
    cancel(runId: string): Promise<void>;
    control(runId: string, command: 'pause' | 'resume' | 'step' | 'replan' | 'follow' | 'unfollow'): Promise<void>;
    onStep(
      cb: (event: { runId: string; step: AgentStepEvent }) => void,
    ): () => void;
    onResult(cb: (event: AgentResultEvent) => void): () => void;
    onConfirmRequest(cb: (event: AgentConfirmRequest) => void): () => void;
    /** The agent is typing `text` into the address bar of `tabId`, over `durationMs`. */
    onAddress(cb: (event: { runId: string; tabId: string; text: string; durationMs: number }) => void): () => void;
    replyConfirm(runId: string, id: string, approved: boolean): Promise<void>;
    // Capture the active tab as a PNG so the composer can show a thumbnail and
    // attach it to the next run. Null when there's no capturable tab.
    captureScreenshot(): Promise<{ pngBase64: string; url: string } | null>;
  };
  files: {
    // Opens a native file picker; returns the files added to the session.
    pick(): Promise<SessionFile[]>;
    list(): Promise<SessionFile[]>;
    remove(id: string): Promise<void>;
  };
  projects: {
    list(): Promise<ProjectSummary[]>;
    get(id: string): Promise<ProjectDetail | null>;
    create(name: string): Promise<ProjectDetail>;
    update(id: string, patch: { name?: string; instructions?: string }): Promise<ProjectDetail | null>;
    attachFiles(id: string, fileIds: string[]): Promise<ProjectDetail | null>;
    delete(id: string): Promise<void>;
  };
  voice: {
    // Local Whisper transcription of mono 16 kHz PCM. No API key needed.
    transcribe(audio: Float32Array): Promise<{ text: string }>;
    // Bundled local neural speech. Audio and text stay on the device.
    prepareSpeech(): Promise<void>;
    synthesize(text: string): Promise<{ audio: Float32Array; sampleRate: number }>;
    // Main exchanges WebRTC SDP using the saved key; credentials stay in main.
    connectRealtime(offerSdp: string): Promise<{ answerSdp: string; callId: string }>;
    disconnectRealtime(callId: string): Promise<void>;
  };
  app: {
    info(): Promise<AppInfo>;
    quit(): Promise<void>;
  };
  updates: {
    status(): Promise<UpdateStatus>;
    onStatus(cb: (status: UpdateStatus) => void): () => void;
    prepare(version: string): Promise<void>;
    apply(version: string): Promise<void>;
    finish(version: string): Promise<void>;
    relaunch(): Promise<void>;
    retry(): Promise<void>;
    check(): Promise<void>;
    details(): Promise<{ installedVersion: string; activationIssue: string | null; completedVersion: string | null }>;
    dismiss(version: string): Promise<void>;
  };
  ui: {
    onAskAgent(cb: (prompt: string) => void): () => void;
  };
  feedback: {
    list(): Promise<FeedbackEntry[]>;
    set(input: FeedbackInput): Promise<FeedbackEntry | null>;
    clear(): Promise<void>;
    // Opens a save dialog; false when the user cancels.
    exportFile(): Promise<boolean>;
    // Opens the user's own mail app with the ratings filled in; the user sends it.
    email(): Promise<void>;
    // Whether ratings and comments are shared with the BulleBrowser team.
    sharing(): Promise<boolean>;
    setSharing(on: boolean): Promise<void>;
  };
  notes: {
    list(): Promise<AssistantNote[]>;
    remove(id: string): Promise<void>;
    clear(): Promise<void>;
  };
  // Organizations, the Knowledge Hub, opportunities, RFP analysis and the guide.
  funding: FundingBridge;
}

declare global {
  interface Window {
    bullebrowser: BrowserBridge;
  }
}
