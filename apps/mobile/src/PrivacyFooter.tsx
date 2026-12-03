import { PRIVACY_POLICY_URL } from './ai-sharing';

export function PrivacyFooter() {
  return (
    <footer>
      <span>© 2026 BulleBrowser</span>
      <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer">
        Privacy policy
      </a>
    </footer>
  );
}
