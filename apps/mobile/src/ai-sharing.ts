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

/** Session-only permission, checked again before every outgoing model request. */
export class ModelSharingConsent {
  private granted = false;
  private revision = 0;

  constructor(private provider: ProviderId) {}

  selectProvider(provider: ProviderId): void {
    if (provider === this.provider) return;
    this.provider = provider;
    this.revoke();
  }

  revoke(): void {
    this.granted = false;
    this.revision++;
  }

  allows(provider: ProviderId): boolean {
    return this.granted && this.provider === provider;
  }

  async request(provider: ProviderId, ask: () => Promise<boolean>): Promise<boolean> {
    if (provider !== this.provider) return false;
    if (this.granted) return true;
    const revision = this.revision;
    const accepted = await ask();
    // A provider/key change or revocation invalidates a pending approval.
    if (!accepted || revision !== this.revision || provider !== this.provider) return false;
    this.granted = true;
    return true;
  }
}
