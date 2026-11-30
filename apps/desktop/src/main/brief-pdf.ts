// The strategy brief as a PDF of at most two pages. The brief is built to fit
// a word budget, but how much fits on a page depends on the printer, so the
// printed PDF is counted: while it runs past two pages the brief is rebuilt
// one level shorter. If sourced qualification rules alone require more space,
// keep the complete evidence rather than clipping pages or exceptions.

import type { StrategyPlaybook } from '@bullebrowser/agent-core';
import { BRIEF_LEVELS, BRIEF_MAX_PAGES, briefHtml, buildBrief, type StrategyBrief } from '../shared/strategy-brief.js';
import { pdfPageCount } from './pdf-pages.js';

export type PdfRenderer = (html: string, options?: { pageRanges?: string }) => Promise<Buffer>;

export async function renderBriefPdf(
  playbooks: readonly StrategyPlaybook[],
  now: number,
  render: PdfRenderer,
  options: { product?: string; brief?: StrategyBrief } = {},
): Promise<Buffer> {
  let brief = options.brief ?? buildBrief(playbooks, now);
  for (;;) {
    const pdf = await render(briefHtml(brief, options.product));
    if (pdfPageCount(pdf) <= BRIEF_MAX_PAGES) return pdf;
    if (brief.level >= BRIEF_LEVELS.length - 1) {
      if ([...brief.opportunities, ...brief.alsoConsidered].some((item) => item.qualifications.length)) return pdf;
      return render(briefHtml(brief, options.product), { pageRanges: `1-${BRIEF_MAX_PAGES}` });
    }
    brief = buildBrief(playbooks, now, { level: brief.level + 1 });
  }
}
