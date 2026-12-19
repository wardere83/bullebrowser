import { describe, expect, it } from 'vitest';
import { checkProviderKey, friendlyTaskError } from './provider-errors';

const anthropic = `sk-ant-api03-${'a'.repeat(80)}`;
const openai = `sk-proj-${'b'.repeat(60)}`;

describe('provider keys', () => {
  it('removes spaces, line breaks and invisible characters a copy can add', () => {
    const pasted = ` ${anthropic.slice(0, 30)}\n${anthropic.slice(30, 60)}\u200B${anthropic.slice(60)}\u00A0 `;
    expect(checkProviderKey('anthropic', pasted)).toEqual({ key: anthropic });
  });
  it('catches a key pasted under the wrong provider', () => {
    expect(checkProviderKey('anthropic', openai).problem).toMatch(/OpenAI key/);
    expect(checkProviderKey('openai', anthropic).problem).toMatch(/Anthropic key/);
  });
  it('rejects admin keys, partial keys and stray text', () => {
    expect(checkProviderKey('anthropic', `sk-ant-admin01-${'c'.repeat(60)}`).problem).toMatch(
      /Admin key/,
    );
    expect(checkProviderKey('anthropic', 'sk-ant-api03').problem).toMatch(/complete/);
    expect(checkProviderKey('openai', `Bearer ${openai}`).problem).toMatch(/start with/);
    expect(checkProviderKey('openai', openai)).toEqual({ key: openai });
  });
});

describe('task errors', () => {
  it('explains a rejected key instead of showing raw JSON', () => {
    const raw =
      '401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"},"request_id":"req_1"}';
    const message = friendlyTaskError(raw, 'anthropic');
    expect(message).toContain('Anthropic did not accept the saved API key');
    expect(message).toContain('Settings → AI provider keys');
    expect(message).not.toContain('{');
  });
  it('explains credit, rate limit and overload errors', () => {
    expect(
      friendlyTaskError(
        '400 {"error":{"type":"invalid_request_error","message":"Your credit balance is too low"}}',
        'anthropic',
      ),
    ).toMatch(/out of credit/);
    expect(friendlyTaskError('429 {"error":{"type":"rate_limit_error"}}', 'openai')).toMatch(
      /Wait a minute/,
    );
    expect(friendlyTaskError('529 {"error":{"type":"overloaded_error"}}', 'anthropic')).toMatch(
      /busy/,
    );
    expect(friendlyTaskError('Navigation timed out.', 'anthropic')).toBe('Navigation timed out.');
  });
});

describe('isKeyRejected', () => {
  it('recognizes a rejected key and nothing else', async () => {
    const { isKeyRejected } = await import('./provider-errors');
    expect(
      isKeyRejected(
        '401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}',
      ),
    ).toBe(true);
    expect(isKeyRejected('Incorrect API key provided')).toBe(true);
    expect(isKeyRejected('429 rate_limit_error')).toBe(false);
    expect(isKeyRejected('402 {"error":"trial_exhausted"}')).toBe(false);
  });
});
