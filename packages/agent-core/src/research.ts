import type { BrowserTaskId } from './browser-tasks.js';
import { taskGoal } from './task-goal.js';
import type { AgentStep } from './types.js';
import type { StepBudget } from './budget.js';
import { isBlockedDestination } from './destinations.js';
import { isGrantSearchService } from './funding-sources.js';

export function isResearchRequest(request: string): boolean {
  const simpleCommand = /^(?:please\s+)?(?:summari[sz]e|read|click|type|open|go to|navigate to|list tabs)\b/i.test(request);
  if (simpleCommand || /^(?:hi|hello|thanks|thank you|good morning)[!.\s]*$/i.test(request.trim())) return false;
  return /\b(?:research|browse|search|find|compare|investigate|look\s+for|discover|verify|latest|current|grants?|funders?|funding\s+opportunities)\b/i.test(request);
}

/** Match evidence requirements to the scope the user selected. */
// The user confined the task to one named place: "use only this directory",
// "use this site only", "do not browse elsewhere". Only an unmistakable single
// place counts: a demonstrative ("this", "that", "my") or "elsewhere". Broad
// constraints such as "use only official sources", "do not browse outside
// government websites" or "the website of each funder" keep the minimum.
const PLACE = String.raw`(?:site|website|page|directory|portal|listing|domain)`;
const SINGLE_SCOPE = new RegExp([
  String.raw`\b(?:use|browse|search|stay on|stick to)\s+only\s+(?:this|that|my)\b[^.\n]{0,40}?\b${PLACE}\b`,
  String.raw`\bonly\s+(?:use|browse|search)\s+(?:this|that|my)\b[^.\n]{0,40}?\b${PLACE}\b`,
  String.raw`\b(?:use|browse|search|stay on|stick to)\s+(?:this|that|my)\b[^.\n]{0,40}?\b${PLACE}\s+only\b`,
  String.raw`\b(?:do not|don't|never)\s+(?:browse|search|go|navigate)\s+(?:elsewhere|anywhere else|outside\s+(?:this|that|my)\b[^.\n]{0,40}?\b${PLACE}\b)`,
].join('|'), 'i');
// Words naming alternative sources ("or any other official website", "each
// funder page"), as opposed to unrelated quantifiers ("for any reason",
// "find all grants").
const SOURCE_WORDS = String.raw`(?:web\s?sites?|sites?|pages?|sources?|portals?|domains?|directories|directory|listings?|funders?)`;
const BROAD = new RegExp(String.raw`\b(?:any|every|each|all|other)\s+(?:other\s+)?(?:official\s+|government\s+|public\s+)?${SOURCE_WORDS}\b|\bof\s+(?:each|every|all)\b`, 'i');

/**
 * The one place a request is confined to, or null. A "site" (website,
 * directory, portal, domain) means its landing page is incidental; a "page"
 * (this page or listing, or "do not browse elsewhere") is the target itself.
 */
export function singleScope(request: string): 'page' | 'site' | null {
  const match = SINGLE_SCOPE.exec(request);
  if (!match) return null;
  // Judge the whole clause: "use only this portal or any other official
  // website" permits several sites even though its start reads as one.
  const clause = request.slice(match.index).split(/[.;\n]/)[0] ?? match[0];
  if (BROAD.test(clause)) return null;
  return /\b(?:site|website|directory|portal|domain)\b/i.test(match[0]) ? 'site' : 'page';
}

/** Whether the user confined the task to one named site, page or directory. */
export function isSingleScopeRequest(request: string): boolean {
  return singleScope(request) !== null;
}

/** Whether the user asks for a comparison, ignoring "do not compare". */
function asksToCompare(request: string): boolean {
  for (const match of request.matchAll(/\bcompar(?:e|es|ing|ison)\b/gi)) {
    const before = request.slice(Math.max(0, (match.index ?? 0) - 24), match.index);
    if (!/\b(?:do not|don't|not|no|never|without)\b[^.;\n]*$/i.test(before)) return true;
  }
  return false;
}

export function researchSourceMinimum(task: BrowserTaskId | undefined, request: string): number {
  if (task === 'explore_page') return 1;
  // Explaining one grant or finishing one application needs that item's own
  // sources, not three unrelated pages.
  if (!task && !asksToCompare(request) && ['understand', 'prepare'].includes(taskGoal(request))) return 1;
  const comparing = task === 'compare_grants' || asksToCompare(request);
  if (comparing) {
    // The same page written twice ("…/x, and …/x.") is one source to read.
    const provided = new Set((request.match(/https?:\/\/[^\s<>]+/g) ?? []).flatMap((raw) => {
      try {
        const url = new URL(raw.replace(/[),.;!?]+$/, ''));
        url.hash = '';
        return [url.href];
      } catch { return []; }
    }));
    if (provided.size >= 2) return Math.min(3, provided.size);
    // A comparison reads at least two programs, even within one site.
    if (isSingleScopeRequest(request)) return 2;
    return 3;
  }
  // Three independent sources cannot be required once the user forbids going
  // anywhere else; an agent that obeys would otherwise be reported as failed.
  if (isSingleScopeRequest(request)) return 1;
  return 3;
}

/** Only successful live page reads count; search snippets and repeated reads do not. */
export class ResearchProgress {
  readonly sources = new Set<string>();
  private denied = false;
  private reminders = 0;
  constructor(readonly enabled: boolean, private readonly allowClarification = true, private readonly fundingOnly = false, readonly minimumSources = 3) {}

  get instructions(): string {
    if (this.minimumSources === 1) return 'For a task about one page, read the requested page and follow only links needed to satisfy the user goal. Do not require unrelated sources. Verify the requested details and explain unreadable or missing information.';
    if (this.minimumSources === 2) return 'For the requested comparison, open and read both supplied sources, verify each requested comparison point and explain any missing information. Do not require an unrelated third source.';
    return 'For research and grant discovery, actively browse multiple relevant sources. Search, open the results, follow official program and eligibility links, and read at least three distinct source pages when available. Search snippets alone are not evidence. Cross-check deadlines, eligibility and amounts against official sources. Explain gaps or blocked pages. Ask a brief clarification if essential criteria are missing. Respect the task budget and never claim unperformed browsing.';
  }

  observe(step: AgentStep): void {
    if (step.type === 'error' && (step.data as { code?: string } | undefined)?.code === 'USER_DECLINED') this.denied = true;
    if (step.type !== 'tool_result' || step.toolName !== 'read_page') return;
    const page = step.data as { url?: string; text?: string } | undefined;
    if (!page?.text?.trim() || !page.url) return;
    try {
      const url = new URL(page.url);
      if (this.fundingOnly && isGrantSearchService(url)) return;
      if (!['http:', 'https:'].includes(url.protocol) || isBlockedDestination(url) || /(^|\.)(?:google\.[a-z.]+|bing\.com)$/.test(url.hostname)) return;
      url.hash = '';
      this.sources.add(url.href);
    } catch { /* Invalid addresses cannot count as sources. */ }
  }

  private clarification(text: string): boolean {
    return this.allowClarification && text.length < 600 && /\?/.test(text) && /\b(?:which|what|where|could you|can you|please (?:share|provide)|tell me)\b/i.test(text);
  }

  followUp(text: string, budget: StepBudget): string | null {
    if (!this.enabled || this.sources.size >= this.minimumSources || this.denied || this.clarification(text) || budget.used >= budget.total * 0.75 || this.reminders >= 2) return null;
    this.reminders += 1;
    return `Continue the requested live browser research before answering. You have read ${this.sources.size} distinct source pages; aim for at least ${this.minimumSources} relevant source pages. Use navigate, read_page and links to check actual sources, not just search snippets. If access fails, report the limitation; do not invent results. Stay within the remaining step budget.`;
  }

  finish(text: string): string {
    if (!this.enabled || this.sources.size >= this.minimumSources || this.clarification(text)) return text;
    if (!this.sources.size) return this.denied
      ? 'Browsing access was declined. I could not verify live sources for this research.'
      : 'I could not verify live source pages for this research. Please retry browsing or provide a source URL; I do not have verified findings to report.';
    return `Research is incomplete: I verified ${this.sources.size} source ${this.sources.size === 1 ? 'page' : 'pages'}. Further source checks are still needed.\n\n${text}`;
  }
}
