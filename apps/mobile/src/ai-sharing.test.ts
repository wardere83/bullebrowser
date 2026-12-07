import { describe, expect, it, vi } from 'vitest';
import { ModelSharingConsent, type ConsentStorage } from './ai-sharing';

function memory(): ConsentStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

describe('AI sharing consent', () => {
  it('asks once per provider and never carries permission to the other provider', async () => {
    const consent = new ModelSharingConsent('anthropic');
    const ask = vi.fn(async () => true);
    expect(await consent.request('anthropic', 'direct', ask)).toBe(true);
    expect(await consent.request('anthropic', 'direct', ask)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    consent.selectProvider('openai');
    expect(consent.allows('anthropic', 'direct')).toBe(false);
    expect(consent.allows('openai', 'direct')).toBe(false);
    expect(await consent.request('anthropic', 'direct', ask)).toBe(false);
    expect(await consent.request('openai', 'direct', ask)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(2);
    consent.selectProvider('anthropic');
    expect(consent.allows('anthropic', 'direct')).toBe(true);
    expect(consent.allows('openai', 'direct')).toBe(false);
  });

  it('does not reuse a direct grant for included access or the reverse', async () => {
    const consent = new ModelSharingConsent('anthropic');
    await consent.request('anthropic', 'direct', async () => true);
    expect(consent.allows('anthropic', 'included')).toBe(false);
    expect(await consent.request('anthropic', 'included', async () => false)).toBe(false);
    consent.revoke('anthropic');
    await consent.request('anthropic', 'included', async () => true);
    expect(consent.allows('anthropic', 'direct')).toBe(false);
    expect(consent.allows('anthropic', 'included')).toBe(true);
  });

  it('remembers each answer on this device until it is revoked', async () => {
    const storage = memory();
    const first = new ModelSharingConsent('anthropic', storage);
    await first.request('anthropic', 'direct', async () => true);
    const relaunched = new ModelSharingConsent('anthropic', storage);
    expect(relaunched.allows('anthropic', 'direct')).toBe(true);
    relaunched.revoke();
    expect(new ModelSharingConsent('anthropic', storage).allows('anthropic', 'direct')).toBe(false);
    expect(storage.data.size).toBe(0);
  });

  it('ignores damaged or unknown saved values', () => {
    const storage = memory();
    storage.setItem('bullebrowser.mobile.aiSharing.v1', '["anthropic", "openai"]');
    storage.setItem('bullebrowser.mobile.aiSharing.v2', '["someone-else", 7]');
    expect(new ModelSharingConsent('anthropic', storage).allows('anthropic', 'direct')).toBe(false);
    storage.setItem('bullebrowser.mobile.aiSharing.v2', '{not json');
    expect(new ModelSharingConsent('openai', storage).allows('openai', 'direct')).toBe(false);
  });

  it.each(['revoke', 'change provider'] as const)(
    'does not accept a delayed answer after %s',
    async (change) => {
      const consent = new ModelSharingConsent('anthropic');
      let answer!: (allowed: boolean) => void;
      const pending = consent.request(
        'anthropic',
        'direct',
        () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      );
      if (change === 'revoke') consent.revoke();
      else consent.selectProvider('openai');
      answer(true);
      expect(await pending).toBe(false);
      expect(consent.allows('anthropic', 'direct')).toBe(false);
      expect(consent.allows('openai', 'direct')).toBe(false);
    },
  );

  it('requires a fresh affirmative answer after that provider’s key changes', async () => {
    const consent = new ModelSharingConsent('openai');
    await consent.request('openai', 'direct', async () => true);
    consent.revoke('openai');
    expect(await consent.request('openai', 'direct', async () => false)).toBe(false);
    expect(consent.allows('openai', 'direct')).toBe(false);
    expect(await consent.request('openai', 'direct', async () => true)).toBe(true);
  });
});
