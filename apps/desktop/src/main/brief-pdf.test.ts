import { describe, expect, it, vi } from 'vitest';
import type { StrategyPlaybook } from '@bullebrowser/agent-core';
import { BRIEF_LEVELS } from '../shared/strategy-brief.js';
import { renderBriefPdf } from './brief-pdf.js';

const NOW = Date.UTC(2026, 10, 28);

const pdf = (pages: number) =>
  Buffer.from(Array.from({ length: pages }, (_, i) => `${i + 1} 0 obj << /Type /Page >> endobj`).join('\n'), 'latin1');

const playbooks: StrategyPlaybook[] = Array.from({ length: 5 }, (_, i) => ({
  opportunity: `Program ${i + 1}`,
  headline: 'A program worth pursuing',
  winThemes: ['Lead with measured outcomes'],
  actions: [{ step: 'Register on the funder portal' }],
}));

describe('the strategy brief PDF', () => {
  it('prints once when the brief fits on two pages', async () => {
    const render = vi.fn(async () => pdf(2));
    await renderBriefPdf(playbooks, NOW, render);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('rebuilds the brief shorter while the PDF runs past two pages', async () => {
    const render = vi.fn().mockResolvedValueOnce(pdf(3)).mockResolvedValueOnce(pdf(2));
    const result = await renderBriefPdf(playbooks, NOW, render);
    expect(render).toHaveBeenCalledTimes(2);
    expect(String(render.mock.calls[0]![0])).toContain('<h3>Program 4</h3>');
    expect(String(render.mock.calls[1]![0])).toContain('<strong>Program 4</strong>');
    expect(result).toEqual(pdf(2));
  });

  it('prints only the first two pages at the shortest level', async () => {
    const render = vi.fn(async () => pdf(3));
    await renderBriefPdf(playbooks, NOW, render);
    const last = render.mock.calls.at(-1) as unknown as [string, { pageRanges?: string }?];
    expect(last[1]).toEqual({ pageRanges: '1-2' });
    expect(render.mock.calls.length).toBeLessThanOrEqual(BRIEF_LEVELS.length + 1);
  });
  it('preserves every source-backed qualification through compression and never cuts off its pages', async () => {
    const sourced = playbooks.map((entry, i) => ({ ...entry, applicantQualifications: [
      { requirement: 'Only small businesses may apply', sourceUrl: `https://agency.gov/nofo-${i}` },
      { requirement: 'An eligible sponsor is accepted', sourceUrl: `https://agency.gov/faq-${i}` },
    ] }));
    const render = vi.fn(async (_html: string, _options?: { pageRanges?: string }) => pdf(3));
    const result = await renderBriefPdf(sourced, NOW, render);
    expect(result).toEqual(pdf(3));
    for (const [html, options] of render.mock.calls) {
      expect(options).toBeUndefined();
      expect(html.match(/https:\/\/agency.gov\/(?:nofo|faq)-/g)).toHaveLength(10);
    }
  });

  it('uses a two-page evidence view when unrelated notes created the overflow', async () => {
    const sourced = [...playbooks, { ...playbooks[0]!, opportunity: 'Documented', applicantQualifications: [
      { requirement: 'Only small businesses may apply', sourceUrl: 'https://agency.gov/nofo' },
    ] }];
    const render = vi.fn(async (html: string) => pdf(html.includes('<strong>Program 5</strong>') ? 3 : 2));
    const result = await renderBriefPdf(sourced, NOW, render);
    expect(result).toEqual(pdf(2));
    expect(render.mock.calls.at(-1)?.[0]).toContain('https://agency.gov/nofo');
    expect(render.mock.calls.at(-1)?.[0]).not.toContain('<strong>Program 5</strong>');
  });

});
