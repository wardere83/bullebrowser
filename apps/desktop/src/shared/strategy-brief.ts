// The Session Scratchpad's strategy brief.
//
// While the assistant works on funding opportunities it shares a strategy
// playbook for each promising one (what wins it, what a successful proposal
// must have, the dates and the next move). The scratchpad gathers those
// playbooks for the whole conversation, puts them in the order to pursue them,
// and turns them into a one or two page brief the user can download as a PDF.
//
// Everything here is pure: the panel and the PDF are built from the same brief.

import type { StrategyPlaybook } from '@bullebrowser/agent-core';
import { cleanUrl } from './report-url.js';

interface RunLike {
  startedAt: number;
  steps: readonly { kind: string; ts?: number; playbook?: StrategyPlaybook }[];
}

const RELEVANCE_ORDER = { high: 0, moderate: 1, low: 2 } as const;
const RELEVANCE_LABEL = { high: 'High', moderate: 'Moderate', low: 'Low' } as const;
export const QUALIFICATIONS_LABEL = 'Who the funder says can apply';
export const QUALIFICATIONS_UNKNOWN = 'Not verified in the official sources reviewed.';
export const QUALIFICATIONS_MORE = 'See the official notice for remaining rules and exceptions.';

/** How many opportunities the brief covers in full; the rest are listed briefly. */
export const BRIEF_FULL_LIMIT = 4;
/** How many points each part of an opportunity keeps in the brief. */
export const BRIEF_POINTS = 4;

/**
 * The brief must fit on two Letter pages. A playbook can carry long points, so
 * the brief is built at the fullest of these levels whose text fits the word
 * budget, and the PDF is checked again after it is printed (see the brief PDF
 * handler), moving down a level while it runs past two pages.
 */
export interface BriefLevel {
  /** Opportunities covered in full; the rest are named in one line each. */
  full: number;
  /** Points kept in each part of an opportunity. */
  points: number;
  risks: number;
  /** Longest a single point may run, in characters, cut at a word. */
  chars: number;
}

export const BRIEF_LEVELS: readonly BriefLevel[] = [
  { full: BRIEF_FULL_LIMIT, points: BRIEF_POINTS, risks: 3, chars: 220 },
  { full: 3, points: 3, risks: 2, chars: 190 },
  { full: 2, points: 3, risks: 2, chars: 170 },
  { full: 2, points: 2, risks: 1, chars: 150 },
  { full: 1, points: 2, risks: 1, chars: 130 },
];

/** About what two Letter pages of the brief's layout hold, with room to spare. */
export const BRIEF_WORD_BUDGET = 950;

/** The most pages the downloaded brief may run to. */
export const BRIEF_MAX_PAGES = 2;

const keyOf = (playbook: StrategyPlaybook): string =>
  (playbook.opportunity || playbook.headline).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Every playbook shared in the conversation, one per opportunity: a later
 * playbook for the same opportunity replaces the earlier one.
 */
export function collectPlaybooks(runs: readonly RunLike[]): StrategyPlaybook[] {
  const latest = new Map<string, { playbook: StrategyPlaybook; at: number }>();
  const ordered = [...runs].sort((a, b) => a.startedAt - b.startedAt);
  for (const run of ordered) {
    for (const step of run.steps) {
      if (step.kind !== 'strategy' || !step.playbook?.headline || !isFundingPlaybook(step.playbook)) continue;
      const key = keyOf(step.playbook);
      if (!key) continue;
      const previous = latest.get(key);
      latest.set(key, { playbook: step.playbook, at: previous?.at ?? step.ts ?? run.startedAt });
    }
  }
  return [...latest.values()].map((entry) => entry.playbook);
}

/** A closing/due date, not a webinar, opening date, or other dated milestone. */
export function deadlineTime(playbook: StrategyPlaybook, now = Date.now()): number | null {
  const lines = playbook.deadlines ?? [];
  const close = /\b(?:due|clos(?:e|es|ing)|deadline|must be (?:received|submitted)|submit by|(?:applications?|proposals?) by)\b/i;
  // Break composite schedules apart before excluding preliminary milestones.
  const candidates = lines.flatMap((line) => line.split(/[;\n]|\s+(?:·|\|)\s+|,\s+(?=(?:full\s+)?(?:applications?|proposals?)\s)/i)).filter((line) => close.test(line) && !/\b(?:questions?|webinar|briefing|letter of intent|LOI|intent to apply)\b/i.test(line));
  // Legacy playbooks sometimes store a bare ISO date as the deadline.
  if (!candidates.length && lines.length === 1 && /^\s*20\d{2}-\d{2}-\d{2}\s*$/.test(lines[0]!)) candidates.push(lines[0]!);
  const dates: number[] = [];
  for (const line of candidates) {
    const iso = line.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
    if (iso) { dates.push(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))); continue; }
    const words = line.match(/\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/i);
    if (words) {
      const parsed = Date.parse(`${words[1]} ${words[2]}, ${words[3]} UTC`);
      if (!Number.isNaN(parsed)) { dates.push(parsed); continue; }
    }
    const numeric = line.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/);
    if (numeric) dates.push(Date.UTC(Number(numeric[3]), Number(numeric[1]) - 1, Number(numeric[2])));
  }
  dates.sort((left, right) => left - right);
  return dates.find((date) => date >= now - 86_400_000) ?? dates.at(-1) ?? null;
}

const deadlinePassed = (playbook: StrategyPlaybook, now: number): boolean => {
  const due = deadlineTime(playbook, now);
  return due !== null && due < now - 86_400_000;
};

const negativeAssessment = (playbook: StrategyPlaybook): boolean =>
  playbook.outlook === 'not a fit' || playbook.outlook === 'long shot';

/** Sort by relevance to the search, then by deadline, without equating relevance and eligibility. */
export function rankPlaybooks(playbooks: readonly StrategyPlaybook[], now: number): StrategyPlaybook[] {
  return playbooks
    .map((playbook, index) => ({ playbook, index, due: deadlineTime(playbook, now) }))
    .sort((a, b) => {
      const dateOrder = Number(deadlinePassed(a.playbook, now)) - Number(deadlinePassed(b.playbook, now));
      if (dateOrder) return dateOrder;
      const relevance = (p: StrategyPlaybook) => p.searchRelevance ? RELEVANCE_ORDER[p.searchRelevance] ?? 3 : 3;
      const byRelevance = relevance(a.playbook) - relevance(b.playbook);
      if (byRelevance) return byRelevance;
      if (a.due !== null && b.due !== null && a.due !== b.due) return a.due - b.due;
      if ((a.due === null) !== (b.due === null)) return a.due === null ? 1 : -1;
      return a.index - b.index;
    })
    .map((entry) => entry.playbook);
}

export interface BriefQualification {
  requirement: string;
  sourceUrl: string;
  sourceLabel: string;
}

/** Recheck old stored events at the UI/PDF boundary, without clipping a rule mid-exception. */
export function briefQualifications(playbook: StrategyPlaybook, limit: number): { qualifications: BriefQualification[]; moreQualifications: boolean } {
  const verified: BriefQualification[] = [];
  for (const item of playbook.applicantQualifications ?? []) {
    if (typeof item?.requirement !== 'string' || !item.requirement.trim() || item.requirement.length > 400 || typeof item.sourceUrl !== 'string' || item.sourceUrl.length > 2048) continue;
    const url = cleanUrl(item.sourceUrl, true);
    if (url) verified.push({ requirement: item.requirement, sourceUrl: url.href, sourceLabel: url.hostname });
  }
  return { qualifications: verified.slice(0, limit), moreQualifications: playbook.moreApplicantQualifications === true || verified.length > limit };
}

export const isFundingPlaybook = (playbook: StrategyPlaybook): boolean => {
  if (playbook.scope) return playbook.scope === 'funding';
  if (playbook.searchRelevance || playbook.applicantQualifications?.length) return true;
  // Only carry older playbooks into the funding brief when they carry recognizable funding evidence.
  return !!playbook.funder || /\b(?:grants?|funding|RFP|RFQ|NOFO|request for (?:proposals?|qualifications?))\b/i
    .test(`${playbook.opportunity ?? ''} ${playbook.headline}`);
};

const BRIEF_QUALIFICATION_LIMIT = 8;
type BriefListing = ReturnType<typeof briefQualifications> & { name: string; relevance: string };

export const searchRelevanceLabel = (playbook: StrategyPlaybook): string =>
  playbook.searchRelevance ? RELEVANCE_LABEL[playbook.searchRelevance] ?? 'Not assessed' : 'Not assessed';

const reviewable = (playbook: StrategyPlaybook, now: number): boolean =>
  !deadlinePassed(playbook, now) && !negativeAssessment(playbook) &&
  (playbook.searchRelevance === 'high' || playbook.searchRelevance === 'moderate');

export interface BriefOpportunity extends BriefListing {
  rank: number;
  funder?: string;
  award?: string;
  angle: string;
  requirements: string[];
  winThemes: string[];
  actions: string[];
  deadlines: string[];
  risks: string[];
  nextMove?: string;
  sources: string[];
}

export interface StrategyBrief {
  /** The index in BRIEF_LEVELS the brief was built at. */
  level: number;
  title: string;
  date: string;
  summary: string[];
  /** Points that hold across the opportunities, in priority order. */
  priorities: string[];
  opportunities: BriefOpportunity[];
  /** Further opportunities named in one line each, to keep the brief to two pages. */
  alsoConsidered: BriefListing[];
}

const sentence = (text: string): string => {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const capital = clean.charAt(0).toUpperCase() + clean.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
};

/** The text cut to at most `max` characters, at a word, ending in an ellipsis when cut. */
export function clipText(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.!?-]+$/, '')}…`;
}

const nameOf = (playbook: StrategyPlaybook): string => playbook.opportunity || playbook.headline;

/** Consistent guardrails in the Scratchpad and shareable funding reports. */
export function fundingFollowThrough(playbook: StrategyPlaybook, now: number): { actions: StrategyPlaybook['actions']; nextMove: string } {
  if (deadlinePassed(playbook, now)) return { actions: [], nextMove: 'Check for a new round before proceeding.' };
  if (negativeAssessment(playbook)) return { actions: [], nextMove: 'Do not proceed unless the eligibility or fit concern is resolved.' };
  if (!reviewable(playbook, now)) return { actions: [], nextMove: 'Check the official notice and confirm relevance and eligibility before proceeding.' };
  if (playbook.outlook === 'strong' || playbook.outlook === 'promising') {
    return { actions: playbook.actions, nextMove: playbook.nextMove || 'Confirm applicant eligibility in the official notice before proceeding.' };
  }
  return {
    actions: [
      { step: 'Check the official notice for eligible entities and any exceptions.' },
      { step: 'Verify the submission deadline and any required preliminary steps.' },
    ],
    nextMove: 'Confirm applicant eligibility in the official notice before proceeding.',
  };
}

function opportunityOf(playbook: StrategyPlaybook, rank: number, level: BriefLevel, now: number): BriefOpportunity {
  const { actions, nextMove } = fundingFollowThrough(playbook, now);
  const point = (text: string) => clipText(sentence(text), level.chars);
  return {
    rank,
    name: clipText(nameOf(playbook), 120),
    ...(playbook.funder ? { funder: clipText(playbook.funder, 80) } : {}),
    ...(playbook.award ? { award: clipText(playbook.award, 80) } : {}),
    relevance: searchRelevanceLabel(playbook),
    ...briefQualifications(playbook, BRIEF_QUALIFICATION_LIMIT),
    angle: point(playbook.headline),
    requirements: (playbook.requirements ?? []).slice(0, level.points).map(point),
    winThemes: playbook.winThemes.slice(0, level.points).map(point),
    actions: actions.slice(0, level.points).map((action) => {
      const who = action.owner ? ` (${action.owner}${action.when ? `, ${action.when}` : ''})` : action.when ? ` (${action.when})` : '';
      return point(`${action.step.replace(/[.!?]$/, '')}${who}`);
    }),
    deadlines: (playbook.deadlines ?? []).slice(0, 3).map((line) => clipText(line, 100)),
    risks: (playbook.risks ?? []).slice(0, level.risks).map(point),
    nextMove: point(nextMove),
    sources: (playbook.sources ?? []).slice(0, 2),
  };
}

const wordsIn = (text: string | undefined): number => (text ? text.split(/\s+/).filter(Boolean).length : 0);

/** Estimate text volume, excluding short source link labels. */
export function briefWords(brief: StrategyBrief): number {
  let words = wordsIn(brief.title) + brief.summary.reduce((sum, line) => sum + wordsIn(line), 0);
  words += brief.priorities.reduce((sum, line) => sum + wordsIn(line), 0);
  for (const item of brief.opportunities) {
    words += wordsIn(item.name) + wordsIn(item.funder) + wordsIn(item.award) + wordsIn(item.deadlines[0]) + wordsIn(item.angle) + wordsIn(item.nextMove);
    for (const list of [item.requirements, item.winThemes, item.actions, item.risks, item.qualifications.map((rule) => rule.requirement)]) words += list.reduce((sum, line) => sum + wordsIn(line), 0);
  }
  for (const item of brief.alsoConsidered) words += wordsIn(item.name) + item.qualifications.reduce((sum, rule) => sum + wordsIn(rule.requirement), 0) + 12;
  return words;
}

const dateWords = (now: number): string =>
  new Date(now).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

/**
 * The brief for the conversation's playbooks, best first. Without a level it
 * is built at the fullest level that fits the two page word budget; the PDF
 * handler passes a level to step down further when the printed brief still
 * runs long.
 */
export function buildBrief(playbooks: readonly StrategyPlaybook[], now: number, options: { level?: number } = {}): StrategyBrief {
  if (options.level !== undefined) return briefAt(playbooks, now, Math.max(0, Math.min(BRIEF_LEVELS.length - 1, Math.floor(options.level))));
  let brief = briefAt(playbooks, now, 0);
  for (let level = 1; level < BRIEF_LEVELS.length && briefWords(brief) > BRIEF_WORD_BUDGET; level += 1) {
    brief = briefAt(playbooks, now, level);
  }
  return brief;
}

function briefAt(playbooks: readonly StrategyPlaybook[], now: number, levelIndex: number): StrategyBrief {
  const level = BRIEF_LEVELS[levelIndex]!;
  const ranked = rankPlaybooks(playbooks, now);
  const review = ranked.filter((item) => reviewable(item, now));
  const eligibleForReview = new Set(review);
  const detailedFirst = [...review, ...ranked.filter((item) => !eligibleForReview.has(item))];
  const full = detailedFirst.slice(0, level.full).map((playbook, index) => opportunityOf(playbook, index + 1, level, now));
  const rest = detailedFirst.slice(level.full).map((playbook) => ({
    name: clipText(nameOf(playbook), 120),
    relevance: searchRelevanceLabel(playbook),
    ...briefQualifications(playbook, BRIEF_QUALIFICATION_LIMIT),
  }));

  const summary: string[] = [];
  if (ranked.length) {
    const count = ranked.length;
    summary.push(`This brief covers ${count} funding ${count === 1 ? 'opportunity' : 'opportunities'} and separates search relevance from the funder's applicant qualifications.`);
    const first = review[0];
    summary.push(first
      ? `Review ${clipText(nameOf(first), 120)} first based on search relevance. This does not establish that any applicant qualifies.`
      : 'No opportunity is recommended for pursuit. Check the official notices before deciding whether to proceed.');
  }

  // These are checks, not application recommendations. Unknown, weak and expired
  // results never contribute an application task to the brief's starting steps.
  const priorities = review.slice(0, level.full).map((item) =>
    `Verify applicant qualifications and the current deadline for ${clipText(nameOf(item), 120)}.`);

  return {
    level: levelIndex,
    title: 'Funding Strategy Brief',
    date: dateWords(now),
    summary,
    priorities: priorities.slice(0, level.full + 1),
    opportunities: full,
    alsoConsidered: rest,
  };
}

const escape = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const bullets = (items: string[]): string =>
  items.length ? `<ul>${items.map((item) => `<li>${escape(item)}</li>`).join('')}</ul>` : '';

function qualificationsHtml(item: BriefListing): string {
  const rules = item.qualifications.map((rule) => {
    const url = cleanUrl(rule.sourceUrl, true);
    const source = url ? ` <a href="${escape(url.href)}">${escape(rule.sourceLabel)}</a>` : '';
    return `<li>${escape(rule.requirement)}${source}</li>`;
  });
  return `<div class="part eligibility"><h4>${QUALIFICATIONS_LABEL}</h4>${rules.length ? `<ul>${rules.join('')}</ul>` : `<p>${QUALIFICATIONS_UNKNOWN}</p>`}${item.moreQualifications ? `<p>${QUALIFICATIONS_MORE}</p>` : ''}</div>`;
}

const part = (label: string, items: string[]): string =>
  items.length ? `<div class="part"><h4>${escape(label)}</h4>${bullets(items)}</div>` : '';

/**
 * The brief as a printable page: letter size, brand colours, sized to stay
 * within one or two pages. Nothing in it runs script or loads from the web.
 */
export function briefHtml(brief: StrategyBrief, product = 'BulleBrowser'): string {
  const opportunities = brief.opportunities
    .map((item) => {
      const facts = [item.funder ? `Funder: ${item.funder}` : '', item.award ? `Award: ${item.award}` : '', item.deadlines[0] ? `Key date: ${item.deadlines[0]}` : '']
        .filter(Boolean)
        .map(escape)
        .join(' &nbsp;·&nbsp; ');
      return `<section class="opportunity">
  <div class="head"><span class="rank">${item.rank}</span><h3>${escape(item.name)}</h3><span class="tag">Search relevance: ${escape(item.relevance)}</span></div>
  ${facts ? `<p class="facts">${facts}</p>` : ''}
  <p class="angle">${escape(item.angle)}</p>
  ${qualificationsHtml(item)}
  <div class="grid">
    ${part('What a successful proposal needs', item.requirements)}
    ${part('How to stand out', item.winThemes)}
    ${part('Steps to take', item.actions)}
    ${part('Risks to manage', item.risks)}
  </div>
  ${item.nextMove ? `<p class="next"><strong>Next move:</strong> ${escape(item.nextMove)}</p>` : ''}
</section>`;
    })
    .join('\n');
  const rest = brief.alsoConsidered.length
    ? `<section class="rest"><h2>Also considered</h2><ul>${brief.alsoConsidered
        .map((item) => `<li><strong>${escape(item.name)}</strong> · Search relevance: ${escape(item.relevance)}${qualificationsHtml(item)}</li>`)
        .join('')}</ul></section>`
    : '';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escape(brief.title)}</title>
<style>
  @page { size: Letter; margin: 0.6in 0.65in; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "DM Sans", "Helvetica Neue", Arial, sans-serif; color: #191825; font-size: 10pt; line-height: 1.42; }
  header { border-bottom: 3px solid #20BAD1; padding-bottom: 8px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: flex-end; }
  header h1 { margin: 0; font-size: 19pt; letter-spacing: -0.01em; }
  header .meta { color: #818891; font-size: 9pt; text-align: right; }
  h2 { font-size: 11pt; text-transform: uppercase; letter-spacing: 0.06em; color: #1A9BAE; margin: 14px 0 6px; }
  .summary p { margin: 0 0 6px; }
  .priorities { background: #EFF7F8; border-left: 4px solid #E8D833; padding: 8px 12px; margin: 10px 0 4px; }
  .priorities ol { margin: 4px 0 0 18px; padding: 0; }
  .priorities li { margin: 2px 0; }
  .opportunity { border: 1px solid #DCE9EC; border-radius: 8px; padding: 10px 12px; margin: 10px 0; page-break-inside: avoid; }
  .head { display: flex; align-items: center; gap: 8px; }
  .head h3 { margin: 0; font-size: 12pt; flex: 1; }
  .rank { background: #20BAD1; color: #fff; border-radius: 50%; width: 20px; height: 20px; display: inline-flex; align-items: center; justify-content: center; font-size: 9pt; font-weight: 700; }
  .tag { background: #071422; color: #fff; border-radius: 10px; padding: 1px 8px; font-size: 8pt; }
  .facts { color: #818891; font-size: 8.5pt; margin: 4px 0 0; }
  .angle { margin: 6px 0; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 16px; }
  .part h4 { margin: 4px 0 2px; font-size: 9pt; color: #1A9BAE; }
  .part ul, .rest ul { margin: 0 0 0 16px; padding: 0; }
  .part li { margin: 1px 0; font-size: 9pt; }
  .eligibility p { margin: 1px 0; font-size: 9pt; }
  .eligibility a { color: #0E6473; }
  .eligibility li { break-inside: avoid; }
  .next { margin: 6px 0 0; font-size: 9.5pt; }
  .rest li { margin: 2px 0; font-size: 9pt; }
  footer { margin-top: 12px; border-top: 1px solid #DCE9EC; padding-top: 6px; color: #818891; font-size: 8pt; }
</style></head>
<body>
<header><h1>${escape(brief.title)}</h1><div class="meta">${escape(product)}<br>${escape(brief.date)}</div></header>
<section class="summary"><h2>Executive summary</h2>${brief.summary.map((line) => `<p>${escape(line)}</p>`).join('')}</section>
${brief.priorities.length ? `<div class="priorities"><strong>Start with</strong><ol>${brief.priorities.map((line) => `<li>${escape(line)}</li>`).join('')}</ol></div>` : ''}
<h2>Opportunities by search relevance</h2>
${opportunities}
${rest}
<footer>Prepared with ${escape(product)}. Search relevance is not applicant eligibility. Confirm all qualifications, requirements and dates on the funder's own page.</footer>
</body></html>`;
}
