import { isGrantSearchService, qualifiesAsGrant } from '@bullebrowser/agent-core';
import { cleanUrl } from './report-url.js';
import type { AgentStepEvent } from './agent-events.js';

export const SAVED_SOURCE_NOTE = 'Saved as a source. Check the original page for eligibility, deadline and application status.';

export function grantSourceUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || isGrantSearchService(url)) return null;
    url.hash = '';
    // A signed/private link isn't a durable funding source and shouldn't be stored.
    return cleanUrl(url.href)?.href === url.href ? url.href : null;
  } catch {
    return null;
  }
}


export function readFundingSources(steps: readonly AgentStepEvent[]) {
  const sources = new Map<string, { url: string; title: string; evidence: string }>();
  for (const step of steps) {
    if (step.kind !== 'tool_result' || step.toolName !== 'read_page') continue;
    const page = step.output as { url?: unknown; title?: unknown; text?: unknown } | undefined;
    const url = grantSourceUrl(page?.url);
    if (!url || typeof page?.text !== 'string' || !page.text.trim()) continue;
    const title = typeof page.title === 'string' ? page.title.trim().slice(0, 200) : '';
    const evidence = `${title}\n${page.text.trim().slice(0, 400)}`.trim();
    const program = title || new URL(url).hostname;
    if (!qualifiesAsGrant(program, evidence)) continue;
    sources.set(url, { url, title: program, evidence });
  }
  return [...sources.values()];
}
