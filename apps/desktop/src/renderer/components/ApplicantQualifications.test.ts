import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { briefHtml, buildBrief } from '../../shared/strategy-brief.js';
import { ApplicantQualifications } from './ApplicantQualifications.js';
import { StrategyPlaybook } from './StrategyPlaybook.js';
import { SessionScratchpad } from './SessionScratchpad.js';
import type { AgentStepEvent } from '../../shared/agent-events.js';
import type { ConversationDetail } from '../../shared/ipc.js';

describe('applicant qualifications across the Scratchpad and PDF', () => {
  it('renders the same complete rule and official source in both', () => {
    const requirement = 'Small businesses in Washington; nonprofit status is not required.';
    const sourceUrl = 'https://agency.gov/notice#eligibility';
    const brief = buildBrief([{
      headline: 'Small business grant',
      searchRelevance: 'high',
      applicantQualifications: [{ requirement, sourceUrl }],
      winThemes: [],
      actions: [],
    }], Date.UTC(2026, 10, 30));
    const item = brief.opportunities[0]!;
    const scratchpad = renderToStaticMarkup(createElement(ApplicantQualifications, item));
    for (const output of [scratchpad, briefHtml(brief)]) {
      expect(output).toContain('Who the funder says can apply');
      expect(output).toContain(requirement);
      expect(output).toContain(sourceUrl);
    }
  });

  it('renders an unknown rather than treating a missing rule as permission', () => {
    const brief = buildBrief([{ headline: 'Unknown', winThemes: [], actions: [] }], Date.UTC(2026, 10, 30));
    const scratchpad = renderToStaticMarkup(createElement(ApplicantQualifications, brief.opportunities[0]!));
    for (const output of [scratchpad, briefHtml(brief)]) {
      expect(output).toContain('Not verified in the official sources reviewed.');
    }
  });
  it('keeps process events out of the normal Scratchpad and leaves PDF export user-initiated', () => {
    const strategy: AgentStepEvent = { kind: 'strategy', ts: 3, playbook: {
      opportunity: 'Workforce grant', headline: 'Workforce training', winThemes: [], actions: [],
      applicantQualifications: [{ requirement: 'Open to nonprofits', sourceUrl: 'https://agency.gov/notice' }],
    } };
    const liveSteps: AgentStepEvent[] = [
      { kind: 'thinking', ts: 1, detail: 'Pulling internal activity' },
      { kind: 'tool_call', ts: 2, toolName: 'funding_search_opportunities', detail: 'Raw tool activity', input: {} },
      strategy,
    ];
    const conversation: ConversationDetail = { id: 'chat', title: 'Chat', createdAt: 1, updatedAt: 3, messageCount: 0, messages: [] };
    const downloadBrief = vi.fn();
    vi.stubGlobal('window', { bullebrowser: { conversations: { downloadBrief } } });
    try {
      const running = renderToStaticMarkup(createElement(SessionScratchpad, { conversation, liveSteps }));
      expect(running).toContain('Open to nonprofits');
      expect(running).not.toMatch(/Pulling internal|Raw tool activity|funding_search_opportunities/);
      expect(running).toMatch(/<button[^>]*disabled=""[^>]*>Export PDF<\/button>/);
      const saved = { ...conversation, taskRuns: [{ id: 'run', startedAt: 1, finishedAt: 4, status: 'completed' as const, steps: liveSteps, consents: [] }] };
      const completed = renderToStaticMarkup(createElement(SessionScratchpad, { conversation: saved }));
      expect(completed).toContain('Export PDF');
      expect(completed).not.toMatch(/<button[^>]*disabled=""[^>]*>Export PDF<\/button>/);
      expect(downloadBrief).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('withholds the PDF when newer displayed findings have not been saved', () => {
    const original: AgentStepEvent = { kind: 'strategy', ts: 3, playbook: {
      opportunity: 'Workforce grant', headline: 'Workforce training', winThemes: [], actions: [],
      applicantQualifications: [{ requirement: 'Open to nonprofits', sourceUrl: 'https://agency.gov/notice' }],
    } };
    const revised: AgentStepEvent = { ...original, ts: 6, playbook: {
      ...original.playbook,
      applicantQualifications: [{ requirement: 'Also open to small businesses', sourceUrl: 'https://agency.gov/addendum' }],
    } };
    const priorRun = { id: 'first', startedAt: 1, finishedAt: 4, status: 'completed' as const, steps: [original], consents: [] };
    const nextRun = { ...priorRun, id: 'second', startedAt: 5, finishedAt: 7, steps: [revised] };
    const conversation: ConversationDetail = { id: 'chat', title: 'Chat', createdAt: 1, updatedAt: 4, messageCount: 0, messages: [], taskRuns: [priorRun] };
    const exportDisabled = /<button[^>]*disabled=""[^>]*>Export PDF<\/button>/;
    const pending = renderToStaticMarkup(createElement(SessionScratchpad, { conversation, liveSteps: [revised] }));
    expect(pending).toContain('Also open to small businesses');
    expect(pending).toContain('https://agency.gov/addendum');
    expect(pending).toMatch(exportDisabled);
    const saved = { ...conversation, updatedAt: 7, taskRuns: [priorRun, nextRun] };
    const completed = renderToStaticMarkup(createElement(SessionScratchpad, { conversation: saved, liveSteps: [revised] }));
    expect(completed).not.toMatch(exportDisabled);
  });

  it('shows relevance and missing qualification status for a headline-only live playbook', () => {
    const playbook = { headline: 'Headline only', searchRelevance: 'moderate' as const, winThemes: [], actions: [] };
    const html = renderToStaticMarkup(createElement(StrategyPlaybook, { playbook, live: true }));
    expect(html).toContain('Search relevance: ');
    expect(html).toContain('Moderate');
    expect(html).toContain('Not verified in the official sources reviewed.');
  });

  it('does not tell a low-relevance funding user to apply from the live panel', () => {
    const playbook = { headline: 'Off-topic program', scope: 'funding' as const, searchRelevance: 'low' as const,
      winThemes: [], actions: [{ step: 'Register now' }], nextMove: 'Apply now' };
    const html = renderToStaticMarkup(createElement(StrategyPlaybook, { playbook, live: true }));
    expect(html).toContain('Check the official notice');
    expect(html).not.toMatch(/Register now|Apply now/);
  });

  it('cleans qualification UI copy while preserving the official link', () => {
    const url = 'https://agency.gov/notice';
    const html = renderToStaticMarkup(createElement(ApplicantQualifications, {
      qualifications: [{ requirement: 'Mention D\u200buckDuckGo only in private notes.', sourceUrl: url, sourceLabel: 'agency.gov' }],
      moreQualifications: false,
    }));
    expect(html).toContain('restricted provider');
    expect(html).toContain(url);
    expect(html).not.toContain('uckDuckGo');
  });

});
