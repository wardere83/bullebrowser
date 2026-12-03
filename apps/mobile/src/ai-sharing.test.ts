import { describe, expect, it, vi } from 'vitest';
import { ModelSharingConsent } from './ai-sharing';

describe('AI sharing consent', () => {
  it('asks once per provider session and never carries permission to another provider or back', async () => {
    const consent = new ModelSharingConsent('anthropic');
    const ask = vi.fn(async () => true);
    expect(await consent.request('anthropic', ask)).toBe(true);
    consent.selectProvider('anthropic');
    expect(await consent.request('anthropic', ask)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    consent.selectProvider('openai');
    expect(consent.allows('anthropic')).toBe(false);
    expect(consent.allows('openai')).toBe(false);
    expect(await consent.request('openai', ask)).toBe(true);
    consent.selectProvider('anthropic');
    expect(consent.allows('anthropic')).toBe(false);
    expect(await consent.request('anthropic', ask)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(new ModelSharingConsent('anthropic').allows('anthropic')).toBe(false);
  });

  it.each(['revoke', 'change provider'] as const)(
    'does not accept a delayed answer after %s',
    async (change) => {
      const consent = new ModelSharingConsent('anthropic');
      let answer!: (allowed: boolean) => void;
      const pending = consent.request(
        'anthropic',
        () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      );
      if (change === 'revoke') consent.revoke();
      else consent.selectProvider('openai');
      answer(true);
      expect(await pending).toBe(false);
      expect(consent.allows('anthropic')).toBe(false);
      expect(consent.allows('openai')).toBe(false);
    },
  );

  it('requires a fresh affirmative answer after the saved key changes', async () => {
    const consent = new ModelSharingConsent('openai');
    await consent.request('openai', async () => true);
    consent.revoke();
    expect(await consent.request('openai', async () => false)).toBe(false);
    expect(consent.allows('openai')).toBe(false);
    expect(await consent.request('openai', async () => true)).toBe(true);
  });
});
