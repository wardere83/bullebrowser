import { describe, expect, it, vi } from 'vitest';
import { focusedSearchQuery, goalInstructions, taskGoal } from './task-goal.js';
import { isFundingDiscoveryTask } from './funding-sources.js';
import { researchSourceMinimum } from './research.js';
import { requestIntent } from './intent.js';
import { explainFundingPage } from './local-agent.js';
import { webSearchTool } from './search.js';

describe('what the user is trying to get done', () => {
  it.each([
    ['help me understand this grant', 'understand'],
    ['Can you explain the NSF CAREER grant to me?', 'understand'],
    ['What does this RFP require?', 'understand'],
    ['Are we eligible for the Gates Foundation grant?', 'understand'],
    ['What is the deadline for this grant?', 'understand'],
    ['Help me apply for this grant', 'prepare'],
    ['Draft a letter of intent for the Smith Foundation grant', 'prepare'],
    ['What do I need to submit for this RFP?', 'prepare'],
    ['Find grants for youth programs in Seattle', 'discover'],
    ['Are there any grants for rural clinics?', 'discover'],
    ['Find grants for youth programs and help me apply', 'discover'],
    ['Open grants.gov', 'operate'],
    ['Click "Apply now"', 'operate'],
  ] as const)('%s → %s', (request, goal) => {
    expect(taskGoal(request)).toBe(goal);
  });

  it('treats explaining one grant as reading that grant, not discovering three more', () => {
    expect(isFundingDiscoveryTask('help me understand this grant')).toBe(false);
    expect(isFundingDiscoveryTask('Find grants for youth programs in Seattle')).toBe(true);
    expect(researchSourceMinimum(undefined, 'help me understand this grant')).toBe(1);
    expect(researchSourceMinimum(undefined, 'Help me apply for the NSF CAREER grant')).toBe(1);
    expect(researchSourceMinimum(undefined, 'Find grants for youth programs in Seattle')).toBe(3);
    expect(researchSourceMinimum(undefined, 'Help me compare these two grants')).toBe(3);
  });

  it('answers work on an attachment from the attachment', () => {
    expect(requestIntent('Help me understand the attached RFP')).toBe('question');
    expect(requestIntent('help me understand this grant')).toBe('browse');
  });

  it('asks the model for the explanation or the deliverable, never a pasted search', () => {
    const understand = goalInstructions('help me understand this grant');
    expect(understand).toMatch(/Never type or paste the user's message into a search engine/);
    expect(understand).toMatch(/start with the page open in the browser/);
    expect(understand).toMatch(/who may apply, the amount, the deadline/);
    expect(understand).toMatch(/Opening pages is a means, not the answer/);
    expect(goalInstructions('Help me apply for this grant')).toMatch(/produce the deliverable itself in the chat/);
  });
});

describe('search queries', () => {
  it.each([
    ['Can you help me understand the NSF CAREER grant?', 'NSF CAREER grant'],
    ['help me understand this grant', 'grant'],
    ['Please search the web for Seattle youth grants', 'Seattle youth grants'],
    ['I want you to find grants for rural clinics in Ohio', 'grants for rural clinics in Ohio'],
    ['Tell me about the Gates Foundation education grants please', 'Gates Foundation education grants'],
  ])('%s → %s', (request, query) => {
    expect(focusedSearchQuery(request)).toBe(query);
  });

  it('leaves real queries alone', () => {
    for (const query of ['find my iphone', 'Washington youth workforce grants', 'NSF CAREER deadline 2027', 'What Is Life book']) expect(focusedSearchQuery(query)).toBe(query);
  });

  it('never sends the conversation to the search engine', async () => {
    const browserSearch = vi.fn(async () => ({ results: [] }));
    await webSearchTool({ browserSearch }).execute({ query: 'Can you help me understand the NSF CAREER grant?' });
    expect(browserSearch).toHaveBeenCalledWith('NSF CAREER grant', 5);
  });
});

describe('explaining a grant page without a connected assistant', () => {
  it('lays out the page\'s own facts', () => {
    const reply = explainFundingPage({
      title: 'Youth Futures Fund',
      url: 'https://foundation.example.org/youth-futures',
      text: 'Youth Futures Fund\nThe fund supports after-school programs for teens.\nAwards of up to $25,000 are available.\nEligible applicants are nonprofit organizations in Washington.\nNo matching funds are required.\nApplications are due March 15, 2027.\nApplicants must submit a project narrative and a budget through the online portal.',
    }, new Date('2026-12-19T12:00:00Z'))!;
    expect(reply).toContain('**Youth Futures Fund**');
    expect(reply).toContain('**What it funds:** The fund supports after-school programs for teens.');
    expect(reply).toContain('**Amount:** Awards of up to $25,000 are available.');
    expect(reply).toContain('**Who can apply:** Eligible applicants are nonprofit organizations in Washington.');
    expect(reply).toContain('**Status:** Open; the stated deadline is 2027-03-15.');
    expect(reply).toContain('**What to prepare:** Project narrative; Budget and budget justification.');
    expect(reply).toContain('Source: https://foundation.example.org/youth-futures');
    expect(reply).not.toMatch(/out of credit/i);
  });

  it('returns nothing for a page that is not a funding opportunity', () => {
    expect(explainFundingPage({ text: 'Welcome to our bakery. Fresh bread daily.' })).toBeNull();
  });
});
