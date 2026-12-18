import type { ProviderId } from '@bullebrowser/agent-core';
import { AI_PROVIDERS } from './ai-sharing';

/**
 * Removes what a copy from a web page or password manager can add (spaces, line breaks from a
 * wrapped display, zero-width and non-breaking characters) and checks the key belongs to the
 * provider it is saved for. Returns the cleaned key, or a message explaining the problem.
 */
export function checkProviderKey(
  provider: ProviderId,
  raw: string,
): { key: string; problem?: undefined } | { key?: undefined; problem: string } {
  const key = raw.replace(/[\s\u200B-\u200D\u2060\uFEFF\u00A0]+/g, '');
  const name = AI_PROVIDERS[provider].name;
  if (!key) return { problem: `Paste your ${name} API key.` };
  if (key.length < 20 || key.length > 512 || !/^[A-Za-z0-9_-]+$/.test(key))
    return {
      problem: `This doesn’t look like a complete ${name} API key. Copy the whole key again and paste it here.`,
    };
  if (provider === 'anthropic') {
    if (key.startsWith('sk-ant-admin'))
      return {
        problem:
          'This is an Anthropic Admin key, which cannot run tasks. Create a regular API key in the Anthropic Console (Settings → API keys).',
      };
    if (!key.startsWith('sk-ant-'))
      return {
        problem: key.startsWith('sk-')
          ? 'This looks like an OpenAI key. Paste it under “OpenAI key” instead.'
          : 'Anthropic API keys start with “sk-ant-”. Copy the key again from the Anthropic Console.',
      };
  } else {
    if (key.startsWith('sk-ant-'))
      return {
        problem: 'This looks like an Anthropic key. Paste it under “Anthropic key” instead.',
      };
    if (!key.startsWith('sk-'))
      return {
        problem: 'OpenAI API keys start with “sk-”. Copy the key again from the OpenAI platform.',
      };
  }
  return { key };
}

/** True when the provider refused the API key itself (not a quota, model or network problem). */
export function isKeyRejected(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    /^401\b/.test(message.trim()) ||
    lower.includes('authentication_error') ||
    lower.includes('invalid x-api-key') ||
    lower.includes('incorrect api key')
  );
}

/**
 * Turns a provider or transport error (for example `401 {"type":"error",...}`) into a sentence a
 * person can act on. Unknown errors pass through unchanged.
 */
export function friendlyTaskError(message: string, provider: ProviderId): string {
  const name = AI_PROVIDERS[provider].name;
  const status = /^(\d{3})\b/.exec(message.trim())?.[1];
  const lower = message.toLowerCase();
  // Included access (BulleBrowser's gateway) answers in its own words.
  if (lower.includes('trial_exhausted'))
    return 'You have used your free BulleBrowser research tasks on this device. Add your own Anthropic or OpenAI key in Settings → AI provider keys to keep going.';
  if (status === '402' || lower.includes('"capacity"'))
    return 'BulleBrowser’s included AI access is at capacity right now. Try again later, or add your own key in Settings → AI provider keys.';
  if (lower.includes('gateway_unconfigured') || lower.includes('model_not_allowed'))
    return `BulleBrowser’s included access is not available for this assistant right now. Choose another assistant, or add your own ${name} key in Settings → AI provider keys.`;
  if (
    status === '401' ||
    lower.includes('authentication_error') ||
    lower.includes('invalid x-api-key') ||
    lower.includes('incorrect api key')
  )
    return `${name} did not accept the saved API key. It may have been mistyped, deleted, or created for a different account. In Settings → AI provider keys, paste a new ${name} key and try again.`;
  if (status === '403' || lower.includes('permission_error'))
    return `${name} refused this request for the saved key. Check that the key’s workspace or project can use this model, or try another assistant in Settings.`;
  if (
    lower.includes('credit balance') ||
    lower.includes('insufficient_quota') ||
    lower.includes('billing')
  )
    return `Your ${name} account is out of credit or has no billing set up. Add credit in the ${name} console, then try again.`;
  if (status === '404' || lower.includes('not_found_error') || lower.includes('model_not_found'))
    return `${name} could not find the selected model for this key. Choose another assistant in Settings and try again.`;
  if (status === '429' || lower.includes('rate_limit'))
    return `${name} is limiting requests for this key right now. Wait a minute, then try again.`;
  if (status === '529' || status === '503' || status === '500' || lower.includes('overloaded'))
    return `${name} is busy or temporarily unavailable. Try again in a moment.`;
  if (status === '400' && lower.includes('invalid_request_error'))
    return `${name} could not process this request. Try a shorter task or another assistant.`;
  return message;
}
