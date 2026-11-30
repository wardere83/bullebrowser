// The strategy playbook: what the user sees in the thinking area while a task
// runs. The model's private reasoning stays private; this is a deliberate,
// user-facing read of the opportunity being browsed (a grant, an RFP, a
// contract, a partner) and the moves that would win it, written for the person
// and updated as the agent learns more.

import type { AgentStepHandler, ApiTool } from './types.js';

export const STRATEGY_TOOL = 'share_strategy';

export interface StrategyAction {
  step: string;
  /** Who does it, in plain words ("you", "your finance lead"). */
  owner?: string;
  /** When, as the source states it or as a plain suggestion. */
  when?: string;
}

export interface ApplicantQualification {
  /** A requirement or allowance explicitly stated by the funder. */
  requirement: string;
  /** Official notice, solicitation, or addendum where the rule was read. */
  sourceUrl: string;
}

export interface StrategyPlaybook {
  /** Funding includes government solicitations; general covers other strategy work. */
  scope?: 'funding' | 'general';
  /** The opportunity's own name, as the source gives it. One playbook per opportunity. */
  opportunity?: string;
  /** Who funds it. */
  funder?: string;
  /** The award as the source states it ("Up to $250,000"). */
  award?: string;
  /** One line: the opportunity and the angle that wins it. */
  headline: string;
  /** Legacy or explicitly requested applicant-specific assessment. Never used as search relevance. */
  fit?: string;
  outlook?: 'strong' | 'promising' | 'long shot' | 'not a fit';
  /** Match to the stated search topic and filters, not an assessment of the applicant. */
  searchRelevance?: 'high' | 'moderate' | 'low';
  applicantQualifications?: ApplicantQualification[];
  /** At least one additional sourced rule could not fit in the bounded playbook. */
  moreApplicantQualifications?: true;
  /** What an application package must contain: documents, match, letters, data, registrations. */
  requirements?: string[];
  /** The creative angles that would make this application stand out. */
  winThemes: string[];
  /** Concrete, ordered steps the user can execute. */
  actions: StrategyAction[];
  /** Dates that matter, as the source gives them. */
  deadlines?: string[];
  /** What could sink it, each with its counter. */
  risks?: string[];
  /** The single best next move, right now. */
  nextMove?: string;
  /** Pages the strategy rests on. */
  sources?: string[];
}

const MAX_ITEMS = 8;
const MAX_TEXT = 400;

const text = (value: unknown, max = MAX_TEXT): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean ? clean.slice(0, max) : undefined;
};
const list = (value: unknown): string[] =>
  Array.isArray(value) ? value.map((item) => text(item)).filter((item): item is string => !!item).slice(0, MAX_ITEMS) : [];

/** Canonical page identity; an anchor can identify the relevant section of the same page. */
export function strategySourcePage(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return undefined;
    if (/^#[a-z0-9_.:-]+$/i.test(url.hash)) url.hash = '';
    // Match the same public page whether the tool audit redacted signing credentials or not.
    for (const key of [...url.searchParams.keys()]) {
      if (/token|secret|api.?key|signature|credential|authorization|access.?key/i.test(key)) url.searchParams.set(key, '[REDACTED]');
    }
    return url.href;
  } catch { return undefined; }
}

function qualificationList(value: unknown, sourceRead: (url: string) => boolean): { rows: ApplicantQualification[]; more: boolean } {
  if (!Array.isArray(value)) return { rows: [], more: false };
  const rows: ApplicantQualification[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const { requirement: rawRequirement, sourceUrl: rawUrl } = raw as Record<string, unknown>;
    if (typeof rawRequirement !== 'string' || typeof rawUrl !== 'string' || rawUrl.length > 2048) continue;
    const requirement = rawRequirement.replace(/\s+/g, ' ').trim();
    if (!requirement || requirement.length > MAX_TEXT) continue;
    try {
      const url = new URL(rawUrl);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) continue;
      const key = `${requirement.toLowerCase()}\n${url.href}`;
      if (seen.has(key) || !sourceRead(url.href)) continue;
      seen.add(key);
      if (rows.length === MAX_ITEMS) return { rows, more: true };
      rows.push({ requirement, sourceUrl: url.href });
    } catch { continue; }
  }
  return { rows, more: false };
}

/** Bounds and cleans what the model sent, so the panel never renders raw input. */
export function normalizeStrategy(input: Record<string, unknown>, sourceRead: (url: string) => boolean = () => true): StrategyPlaybook {
  const headline = text(input.headline, 200);
  if (!headline) throw new Error('A strategy needs a headline.');
  const outlook = ['strong', 'promising', 'long shot', 'not a fit'].includes(input.outlook as string)
    ? (input.outlook as StrategyPlaybook['outlook'])
    : undefined;
  const actions = (Array.isArray(input.actions) ? input.actions : [])
    .map((raw): StrategyAction | null => {
      if (typeof raw === 'string') return text(raw) ? { step: text(raw)! } : null;
      if (!raw || typeof raw !== 'object') return null;
      const item = raw as Record<string, unknown>;
      const step = text(item.step);
      if (!step) return null;
      return { step, ...(text(item.owner, 80) ? { owner: text(item.owner, 80) } : {}), ...(text(item.when, 80) ? { when: text(item.when, 80) } : {}) };
    })
    .filter((item): item is StrategyAction => !!item)
    .slice(0, MAX_ITEMS);
  const searchRelevance = ['high', 'moderate', 'low'].includes(input.searchRelevance as string)
    ? input.searchRelevance as StrategyPlaybook['searchRelevance']
    : undefined;
  const { rows: applicantQualifications, more } = qualificationList(input.applicantQualifications, sourceRead);
  const sources = list(input.sources).filter((url) => /^https?:\/\//i.test(url));
  const scope = input.scope === 'funding' || input.scope === 'general' ? input.scope : undefined;
  return {
    ...(scope ? { scope } : {}),
    ...(text(input.opportunity, 160) ? { opportunity: text(input.opportunity, 160) } : {}),
    ...(text(input.funder, 160) ? { funder: text(input.funder, 160) } : {}),
    ...(text(input.award, 120) ? { award: text(input.award, 120) } : {}),
    headline,
    ...(text(input.fit) ? { fit: text(input.fit) } : {}),
    ...(outlook ? { outlook } : {}),
    ...(searchRelevance ? { searchRelevance } : {}),
    ...(applicantQualifications.length ? { applicantQualifications } : {}),
    ...(more ? { moreApplicantQualifications: true as const } : {}),
    ...(list(input.requirements).length ? { requirements: list(input.requirements) } : {}),
    winThemes: list(input.winThemes),
    actions,
    ...(list(input.deadlines).length ? { deadlines: list(input.deadlines) } : {}),
    ...(list(input.risks).length ? { risks: list(input.risks) } : {}),
    ...(text(input.nextMove) ? { nextMove: text(input.nextMove) } : {}),
    ...(sources.length ? { sources } : {}),
  };
}

/** How the model is told to use the playbook. Stable text: it sits in the cached system prompt. */
export const STRATEGY_INSTRUCTIONS =
  'Strategy playbook: share one playbook per opportunity read (up to five) and update it if a source changes the facts. ' +
  'For non-funding strategy, such as a partnership, market or client, set `scope` to general, give a useful angle and practical next steps, and omit funding eligibility fields. ' +
  'For grants, funding and public solicitations, set `scope` to funding even when eligibility is unknown. In a funding playbook, separately report which applicants the funder says are eligible and how closely the listing matches the search topic and filters. ' +
  'In `applicantQualifications`, report only explicitly stated rules, each with the exact official notice, guidance or addendum URL you read. ' +
  'Cover entity types, nonprofit or 501(c)(3) status or fiscal sponsor allowances, geography, organization stage, experience and other thresholds when stated. ' +
  'Preserve qualifiers such as alternatives, exceptions, minimums and preferences. State that a requirement does not apply only when the source explicitly says so. ' +
  'Omit rules that you cannot verify; do not infer eligibility from a search match, title, missing rule or assumed applicant. ' +
  'Use `searchRelevance` only for how well the opportunity matches the explicit topic, location and filters in the request, not the applicant. ' +
  'If no applicant details were supplied, do not guess them or use `fit` or `outlook`. Only assess personal fit if the user explicitly asks and supplies the necessary facts. ' +
  'Put submission documents, registrations, letters, match and other proposal content in `requirements`, separate from who can apply. ' +
  'For funding, use neutral headlines and conditional preparation and verification steps, never a claim that the user qualifies or should apply based on search relevance. ' +
  'Never invent dates, amounts, requirements or source URLs. Skip the playbook for small talk, quick facts and tasks with no opportunity to analyze.';

export function strategyTool(onStep: AgentStepHandler, sourceRead: (url: string) => boolean = () => false): ApiTool {
  return {
    name: STRATEGY_TOOL,
    description:
      'Show a source-backed strategy playbook: who the funder says can apply, search relevance, proposal requirements, ' +
      'win themes, concrete action steps, deadlines, risks and the best next move. It appears in the panel ' +
      'beside the browser while you keep working and collects in the Session Scratchpad. A call for the same ' +
      'opportunity replaces its playbook; a call for another opportunity adds one. It changes ' +
      'nothing on any website.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['scope', 'headline', 'winThemes', 'actions'],
      properties: {
        scope: { type: 'string', enum: ['funding', 'general'], description: 'Funding for grants or formal solicitations; general for other strategy.' },
        opportunity: { type: 'string', description: 'The opportunity\'s name as the source gives it.' },
        funder: { type: 'string', description: 'Who funds it.' },
        award: { type: 'string', description: 'The award amount or range exactly as the source states it.' },
        headline: { type: 'string', description: 'One line: the opportunity and the angle that wins it.' },
        fit: { type: 'string', description: 'Applicant-specific assessment only when explicitly requested and facts are supplied; otherwise omit.' },
        outlook: { type: 'string', enum: ['strong', 'promising', 'long shot', 'not a fit'], description: 'Applicant-specific assessment only when explicitly requested and facts are supplied; otherwise omit.' },
        searchRelevance: { type: 'string', enum: ['high', 'moderate', 'low'], description: 'Match to the stated search topic and filters, not applicant eligibility. Omit if unknown.' },
        applicantQualifications: {
          type: 'array',
          description: 'Only applicant eligibility rules explicitly stated by the funder, not whether the user meets them. Leave empty if unverified.',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['requirement', 'sourceUrl'],
            properties: {
              requirement: { type: 'string', description: 'One complete rule with exceptions, alternatives, and thresholds preserved.' },
              sourceUrl: { type: 'string', description: 'Exact official source URL read for this rule.' },
            },
          },
        },
        requirements: { type: 'array', items: { type: 'string' }, description: 'What an application package must contain, not who qualifies. Use source-stated documents, registrations, match, letters and data.' },
        winThemes: { type: 'array', items: { type: 'string' }, description: 'Two to five creative angles that would make this stand out to the reviewer.' },
        actions: {
          type: 'array',
          description: 'Ordered steps the user can execute.',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['step'],
            properties: {
              step: { type: 'string' },
              owner: { type: 'string', description: 'Who does it, in plain words.' },
              when: { type: 'string', description: 'When, as the source states it or as a suggestion.' },
            },
          },
        },
        deadlines: { type: 'array', items: { type: 'string' }, description: 'Dates that matter, exactly as the source gives them.' },
        risks: { type: 'array', items: { type: 'string' }, description: 'What could sink it, each with how to counter it.' },
        nextMove: { type: 'string', description: 'The single best next move, right now.' },
        sources: { type: 'array', items: { type: 'string' }, description: 'The page addresses this rests on.' },
      },
    },
    execute: async (input) => {
      if (input.scope !== 'funding' && input.scope !== 'general') throw new Error('Choose funding or general strategy scope.');
      let omittedUnread = false;
      const playbook = normalizeStrategy(input, (url) => {
        const read = sourceRead(url);
        omittedUnread ||= !read;
        return read;
      });
      onStep({ type: 'strategy', detail: playbook.headline, data: playbook });
      return omittedUnread
        ? { shown: true, note: 'Some applicant qualifications were omitted because their source page was not read. Read the exact official source and update the playbook.' }
        : { shown: true };
    },
  };
}
