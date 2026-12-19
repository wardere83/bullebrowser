import type { ProviderId } from '@bullebrowser/agent-core';

export const PRIVACY_POLICY_URL = 'https://bullebrowser.com/privacy/';

export const AI_PROVIDERS: Record<ProviderId, { name: string; privacyUrl: string }> = {
  anthropic: {
    name: 'Anthropic',
    privacyUrl:
      'https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data',
  },
  openai: {
    name: 'OpenAI',
    privacyUrl: 'https://developers.openai.com/api/docs/guides/your-data',
  },
};

export interface ConsentStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export type ModelRoute = 'direct' | 'included';
export function modelRoute(hasKey: boolean): ModelRoute {
  return hasKey ? 'direct' : 'included';
}
type ConsentPair = `${ProviderId}:${ModelRoute}`;
const CONSENT_KEY = 'bullebrowser.mobile.aiSharing.v2';

/**
 * Permission to send task data to one AI provider over one disclosed route.
 * It is remembered on this device until the user revokes it or changes that provider's key, and
 * checked again before every outgoing model request. Permission for one provider never
 * applies to the other or to another route. Provider-only v1 grants are not reused.
 */
export class ModelSharingConsent {
  private granted = new Set<ConsentPair>();
  private revision = 0;

  constructor(
    private provider: ProviderId,
    private storage?: ConsentStorage,
  ) {
    try {
      const saved: unknown = JSON.parse(storage?.getItem(CONSENT_KEY) ?? '[]');
      if (Array.isArray(saved))
        for (const entry of saved)
          if (
            entry === 'anthropic:direct' ||
            entry === 'anthropic:included' ||
            entry === 'openai:direct' ||
            entry === 'openai:included'
          )
            this.granted.add(entry);
    } catch {
      /* A damaged entry grants nothing. */
    }
  }

  private persist(): void {
    try {
      if (this.granted.size) this.storage?.setItem(CONSENT_KEY, JSON.stringify([...this.granted]));
      else this.storage?.removeItem(CONSENT_KEY);
    } catch {
      /* Storage unavailable: permission lasts for this session only. */
    }
  }

  /** Switching providers keeps each provider's own answer but cancels a pending question. */
  selectProvider(provider: ProviderId): void {
    if (provider === this.provider) return;
    this.provider = provider;
    this.revision++;
  }

  /** Revoke one provider (after its key changes) or, with no argument, every provider. */
  revoke(provider?: ProviderId): void {
    if (provider) {
      this.granted.delete(`${provider}:direct`);
      this.granted.delete(`${provider}:included`);
    } else this.granted.clear();
    this.revision++;
    this.persist();
  }

  allows(provider: ProviderId, route: ModelRoute): boolean {
    return this.granted.has(`${provider}:${route}`) && this.provider === provider;
  }

  async request(
    provider: ProviderId,
    route: ModelRoute,
    ask: () => Promise<boolean>,
  ): Promise<boolean> {
    if (provider !== this.provider) return false;
    if (this.granted.has(`${provider}:${route}`)) return true;
    const revision = this.revision;
    const accepted = await ask();
    // A provider/key change or revocation invalidates a pending approval.
    if (!accepted || revision !== this.revision || provider !== this.provider) return false;
    this.granted.add(`${provider}:${route}`);
    this.persist();
    return true;
  }
}
