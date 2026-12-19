import { describe, expect, it } from 'vitest';
import { grantSourceUrl, readFundingSources } from './grant-sources.js';
import type { AgentStepEvent } from './agent-events.js';

describe('grant source evidence', () => {
  it('normalizes HTTPS and rejects common excluded or unsafe targets', () => {
    expect(grantSourceUrl('https://agency.gov/grants#deadline')).toBe('https://agency.gov/grants');
    expect(grantSourceUrl('http://agency.gov/grants')).toBeNull();
    expect(grantSourceUrl('https://user:pass@agency.gov/grants')).toBeNull();
    expect(grantSourceUrl('https://instrumentl.com/grants')).toBeNull();
    expect(grantSourceUrl('https://agency.gov/grants?access_token=secret')).toBeNull();
  });

  it('offers only read funding pages as manual saves, never search snippets or mere navigation', () => {
    const result = (toolName: string, url: string, title: string, text: string): AgentStepEvent =>
      ({ kind: 'tool_result', toolName, output: { url, title, text }, ts: 1 });
    expect(readFundingSources([
      result('web_search', 'https://agency.gov/grants/search', 'Funding', 'Snippet'),
      result('navigate', 'https://agency.gov/grants/nav', 'Funding', 'No read'),
      result('read_page', 'https://agency.gov/grants/empty', 'Funding', '  '),
      result('read_page', 'https://agency.gov/contact', 'Contact us', 'Staff directory.'),
      result('read_page', 'https://agency.gov/youth-grants#dates', 'Youth Awards', 'The Youth Awards grant supports local programs.'),
      result('read_page', 'https://agency.gov/youth-grants', 'Youth Awards', 'The Youth Awards grant supports local programs.'),
      result('read_page', 'https://agency.gov/loans', 'Youth Awards', 'The Youth Awards is a forgivable loan.'),
      result('read_page', 'https://agency.gov/rfp', 'Youth Awards RFP', 'Submit a bid for the Youth Awards procurement.'),
      result('read_page', 'https://agency.gov/mixed', 'Community Fund', 'The Community Fund grant is only available with a mandatory loan.'),
    ])).toEqual([{
      url: 'https://agency.gov/youth-grants',
      title: 'Youth Awards',
      evidence: 'Youth Awards\nThe Youth Awards grant supports local programs.',
    }]);
  });
});
