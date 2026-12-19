import type { TaskOutcome } from './task-outcome.js';
import type { BrowserTaskId } from './browser-tasks.js';
import type { z } from 'zod';
import type { ToolCallRecord } from './agent-loop.js';
import type { ClientOptions } from '@anthropic-ai/sdk';

/** Mints short-lived Claude access tokens; the SDK caches and refreshes them. */
export type AnthropicCredentials = NonNullable<ClientOptions['credentials']>;

export type ProviderId = 'anthropic' | 'openai';

export type ClaudeModelId =
  | 'claude-opus-5-5'
  | 'claude-sonnet-5-5'
  | 'claude-haiku-5-5';

/**
 * Assistants saved by earlier versions, and what each one is now. Settings,
 * conversations and requests from before the upgrade still name these, so
 * every model id that arrives from storage or the renderer goes through
 * normalizeModelId() first.
 */
const LEGACY_MODEL_IDS: Record<string, ClaudeModelId> = {
  'claude-opus-4-7': 'claude-opus-5-5',
  'claude-opus-4-8': 'claude-opus-5-5',
  'claude-opus-5': 'claude-opus-5-5',
  'claude-sonnet-4-6': 'claude-sonnet-5-5',
  'claude-sonnet-5': 'claude-sonnet-5-5',
  'claude-haiku-4-5-20251001': 'claude-haiku-5-5',
  'claude-haiku-4-5': 'claude-haiku-5-5',
};

export type OpenAiModelId = 'gpt-4o' | 'gpt-4o-mini';

export type ModelId = ClaudeModelId | OpenAiModelId;

/**
 * The planner's bookkeeping tool. Marking a goal complete is not part of the
 * user's task, so its refusals never count as a failed browser operation.
 */
export const PLAN_STEP_TOOL = 'update_plan_step';

/** The current id for a saved or requested assistant; unknown values get the default. */
export function normalizeModelId(model: unknown, fallback: ModelId = 'claude-opus-5-5'): ModelId {
  if (typeof model !== 'string') return fallback;
  if (ASSISTANTS.some((assistant) => assistant.id === model)) return model as ModelId;
  return LEGACY_MODEL_IDS[model] ?? fallback;
}

export function providerFor(model: ModelId): ProviderId {
  return model.startsWith('claude') ? 'anthropic' : 'openai';
}

// What the user picks between. The labels are deliberately white-labelled —
// no vendor names anywhere client-facing — so the underlying model can be
// swapped or upgraded without the product's surface changing. The `provider`
// field is what actually routes the call; `label` is the only part a user sees.
export const ASSISTANTS: { id: ModelId; label: string; provider: ProviderId }[] = [
  { id: 'claude-opus-5-5', label: 'BulleBrowser Pro', provider: 'anthropic' },
  { id: 'claude-sonnet-5-5', label: 'BulleBrowser Balanced', provider: 'anthropic' },
  { id: 'claude-haiku-5-5', label: 'BulleBrowser Fastest', provider: 'anthropic' },
  { id: 'gpt-4o', label: 'BulleBrowser Open', provider: 'openai' },
  { id: 'gpt-4o-mini', label: 'BulleBrowser Open Fast', provider: 'openai' },
];

// Client-facing name for a provider's credential. Used in "connect your key"
// copy, which must not name the vendor either.
export function assistantLabelFor(model: ModelId): string {
  return ASSISTANTS.find((a) => a.id === model)?.label ?? 'BulleBrowser AI';
}

export type ToolName =
  | 'getActiveTab'
  | 'listTabs'
  | 'getPageText'
  | 'getPageMetadata'
  | 'getSelection'
  | 'listLinks'
  | 'queryDom'
  | 'summarizePage'
  | 'extractStructuredData'
  | 'navigate'
  | 'clickElement'
  | 'typeIntoField'
  | 'read_page'
  | 'click'
  | 'type'
  | 'extract'
  | 'screenshot'
  | 'new_tab'
  | 'switch_tab'
  | 'list_tabs'
  | 'close_tab'
  | 'go_back'
  | 'go_forward'
  | 'reload'
  | 'scroll'
  | 'press_key'
  | 'wait_for'
  | 'select_option'
  | 'find_elements'
  | 'preview_action'
  | 'write_file'
  | 'read_file'
  | 'list_files'
  | 'upload_file'
  | 'clipboard_copy'
  | 'clipboard_read'
  | 'clipboard_paste';

export interface ToolDefinition<TInput, TOutput> {
  name: ToolName;
  description: string;
  inputSchema: z.ZodType<TInput>;
  outputSchema: z.ZodType<TOutput>;
  destructive?: boolean;
}

export interface TabSummary {
  id: string;
  title: string;
  url: string;
  active: boolean;
}

export interface ToolContext {
  beforeTool?: () => Promise<void>;
  afterBrowserAction?: (name: string, input: Record<string, unknown>, callId: string) => Promise<void>;
  /** Host presentation after consent and policy checks, before a real browser action. */
  beforeBrowserAction?: (name: string, input: Record<string, unknown>) => Promise<void>;
  activeTabId: string;
  signal: AbortSignal;
  runtime: ToolRuntime;
}

export interface ToolRuntime {
  navigate(tabId: string, url: string, opts?: { wait?: WaitMode }): Promise<{ url: string; title: string }>;
  readPage(tabId: string): Promise<{ title: string; url: string; text: string }>;
  // `url` is where the page ended up once whatever the click triggered settled.
  click(tabId: string, target: string, opts?: { wait?: WaitMode }): Promise<{ matched: string; url?: string }>;
  type(tabId: string, target: string, text: string): Promise<{ matched: string }>;
  extract(
    tabId: string,
    schema: Record<string, unknown>,
  ): Promise<{ data: unknown }>;
  screenshot(tabId: string): Promise<{ pngBase64: string }>;
  newTab(url?: string): Promise<TabSummary>;
  switchTab(tabId: string): Promise<TabSummary>;
  listTabs(): Promise<TabSummary[]>;
  closeTab(tabId: string): Promise<{ closed: boolean }>;
  goBack(tabId: string): Promise<{ url: string }>;
  goForward(tabId: string): Promise<{ url: string }>;
  reload(tabId: string): Promise<{ url: string }>;
  scroll(
    tabId: string,
    options: { direction: 'up' | 'down' | 'top' | 'bottom'; amount?: number },
  ): Promise<{ scrolledTo: number }>;
  pressKey(tabId: string, key: KeyName): Promise<{ pressed: string }>;
  waitFor(
    tabId: string,
    condition: { selector?: string; text?: string; networkIdle?: boolean; timeoutMs?: number },
  ): Promise<{ matched: boolean }>;
  /** Ask the user to approve a consequential action, showing what it does. */
  confirmDestructive(message: string, preview?: ActionPreview): Promise<boolean>;

  /**
   * Per-site permission check. Each site has a level (read, click, type,
   * full); when an action needs more than the site has, the runtime asks the
   * user to upgrade it. 'confirmed' means the user approved this exact action
   * in that prompt (so no second confirmation is needed).
   */
  checkPermission?(tabId: string, level: PermissionLevel, ask: PermissionAsk): Promise<'granted' | 'confirmed' | 'denied'>;

  /** Describe what a consequential action would send (dry run / preview). */
  previewAction?(tabId: string, target: string | null): Promise<ActionPreview>;

  /** Metadata without extracting the page body; hosts without it use the legacy read fallback. */
  getPageMetadata?(tabId: string): Promise<{ title: string; url: string }>;

  // Optional richer browser adapters for future native wiring.
  getSelection?(tabId: string): Promise<{ text: string }>;
  listLinks?(tabId: string): Promise<{ text: string; href: string }[]>;
  queryDom?(tabId: string, selector: string): Promise<{ matches: number }>;

  // Choose an option in a <select> (by its visible label or value).
  selectOption?(tabId: string, target: string, option: string): Promise<{ matched: string }>;
  // Visible interactive elements, each tagged with a stable ref ("@12") that
  // click / type / select_option accept as their target.
  findElements?(tabId: string, query?: string): Promise<{ elements: string[] }>;
  // What a click (target) or a key press on the focused element (target null)
  // would actually act on, so the consent policy judges the real element —
  // not just the words the model happened to use to name it.
  inspectTarget?(tabId: string, target: string | null, key?: 'Enter' | 'Space'): Promise<TargetFacts>;
}

export type PermissionLevel = 'read' | 'click' | 'type' | 'full';

/**
 * How long an action waits for the page afterwards. 'idle' (default): the
 * load, then network quiet and a moment of DOM quiet. 'load': the load event
 * only. 'none': return straight away (pages that never go idle).
 */
export type WaitMode = 'idle' | 'load' | 'none';

export interface PermissionAsk {
  /** Plain description of what the agent wants to do. */
  action: string;
  preview?: ActionPreview;
}

/** Exactly what a consequential action will send, shown before it runs. */
export interface ActionPreview {
  /** What will happen, e.g. 'Submit the "Create account" form'. */
  summary: string;
  pageUrl?: string;
  /** Where the data goes (form action) and how. */
  url?: string;
  method?: string;
  fields?: { label: string; value: string }[];
  changes?: { label: string; before: string; after: string }[];
  files?: { name: string; size?: number }[];
  note?: string;
}

export interface TargetFacts {
  /** Visible label of the element (text, aria-label, value). */
  label: string;
  /** True when acting on it submits a form that carries the user's data
   *  (anything beyond a lone search box). */
  submitsForm: boolean;
  /** True when the gesture presses a control (a click, or Enter/Space on a
   *  focused button or link), so its label is judged like a click's. */
  activates?: boolean;
}

export const KEY_NAMES = [
  'Enter',
  'Tab',
  'Escape',
  'Backspace',
  'Delete',
  'Space',
  'ArrowDown',
  'ArrowUp',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageDown',
  'PageUp',
] as const;
export type KeyName = (typeof KEY_NAMES)[number];

export interface AgentMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
}

export interface AgentStep {
  callId?: string;
  durationMs?: number;
  type: 'source' | 'warning' | 'plan' | 'thinking' | 'strategy' | 'tool_call' | 'tool_result' | 'text' | 'error' | 'done' | 'budget' | 'page_instructions';
  toolName?: ToolName;
  detail?: string;
  data?: unknown;
}

export type AgentStepHandler = (step: AgentStep) => void;

// A tool supplied by the host at run time — e.g. a CRM API endpoint exposed to
// the agent for the API-first integration. The agent loop only routes calls to
// it; the host's execute() does the work (makes the authenticated HTTP request
// server-side). This is how the agent operates a CRM through its API rather than
// by driving the page.
export interface ApiTool {
  /** Search transmits queries off-device and must share browsing consent. */
  requiresBrowseAccess?: boolean;
  name: string;
  description: string;
  /** JSON Schema (object) describing the arguments. */
  inputSchema: Record<string, unknown>;
  execute: (input: Record<string, unknown>) => Promise<unknown>;
  /** Endpoints that write or delete data set this so the run confirms first. */
  destructive?: boolean;
}

/**
 * One piece of reference material for a run: an organization's approved
 * profile, a passage from its documents, a funding document. `label` names the
 * source and may use letters, digits and `_ : . / @ -` (anything else becomes
 * `_`), e.g. "profile" or "knowledge:annual-report.pdf:p12".
 */
export interface ReferenceContextItem {
  label: string;
  text: string;
}

export interface AgentInput {
  /** Use a separate goal planner and fast executor, with verified synthesis. */
  planning?: boolean;
  /**
   * Whether the open page is read into the request up front (default true).
   * Hosts turn it off for conversation and standalone questions, so a
   * "hello" never sends the page in front of the user to the model.
   */
  pageContext?: boolean;
  shouldReplan?: () => boolean;
  /** Host must not mark incomplete or unverified execution as completed. */
  onCompletion?: (outcome: TaskOutcome) => void;
  browserTask?: BrowserTaskId;
  /** Require live multi-source research for research prompts. */
  researchMode?: boolean;
  apiKey?: string;
  /**
   * Short-lived Claude access in place of a saved key, such as workload
   * identity federation in CI. Claude models only; a saved key takes priority.
   */
  anthropicCredentials?: AnthropicCredentials;
  /** Native host transport: credentials remain in the OS vault, outside page JavaScript. */
  modelFetch?: typeof fetch;
  model: ModelId;
  /**
   * How hard the model thinks on each turn. Defaults to "high" for planned
   * browsing tasks and "medium" otherwise. One value for the whole run, so the
   * cached prompt stays valid from turn to turn.
   */
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  /** Show the live strategy playbook while the task runs (default true). */
  strategyPanel?: boolean;
  /** The current time, for the date line in the instructions (tests pin it). */
  now?: Date;
  systemPrompt: string;
  history: { role: 'user' | 'assistant'; content: string }[];
  userMessage: string;
  /**
   * User's own words before host-added attachments; used for product questions
   * and for the commands the keyless assistant understands.
   */
  userRequest?: string;
  // Reference material the host supplies for this run. It comes from uploaded
  // documents, so each item is sealed as untrusted data and travels with the
  // user's message, never in the system prompt; keep it out of `userMessage`
  // and `userRequest`. Items are sent whole, so the host decides how much one
  // run should carry. Additive: an absent or empty list runs exactly as
  // before. The keyless assistant does not read it.
  referenceContext?: ReferenceContextItem[];
  context: ToolContext;
  onStep: AgentStepHandler;
  // Extra tools offered to the model alongside the built-in browser tools —
  // typically CRM API endpoints. Executed by their own execute(), not the
  // browser, so they bypass the browsing-consent gate.
  extraTools?: ApiTool[];
  // Asked once per run, immediately before the first tool that would touch
  // the web. Returning false doesn't fail the run — the agent simply answers
  // from its own knowledge instead of browsing. Omit to allow browsing
  // without asking (headless / test callers).
  requestBrowseAccess?: () => Promise<boolean>;
  /** Step budget for this task (weighted; see budget.ts). Default 40. */
  budget?: number;
  /** Every executed tool call, for the run log. */
  onToolRecord?: (record: ToolCallRecord) => void;
  /** The full text of every page read successfully in this task, for funding source verification. */
  onSourceRead?: (page: { url: string; title?: string; text: string }) => void;
}

export interface PlanStep {
  id: string;
  toolName: ToolName;
  input: Record<string, unknown>;
  expected: string;
}

export interface ExecutionPlan {
  goal: string;
  rationale: string;
  steps: PlanStep[];
}

export interface VerificationResult {
  ok: boolean;
  reason?: string;
}

export interface PolicyDecision {
  allowed: boolean;
  reason?: string;
  requiresConfirmation: boolean;
}

/** @deprecated The flat cap is replaced by the weighted step budget (budget.ts). */
export const MAX_TOOL_CALLS_PER_TASK = 25;
