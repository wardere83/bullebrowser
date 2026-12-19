import { useState } from 'react';
import { ASSISTANTS, type ProviderId } from '@bullebrowser/agent-core';
import { AI_PROVIDERS } from './ai-sharing';
import { checkProviderKey } from './provider-errors';

const KEY_PAGES: Record<ProviderId, { url: string; hint: string }> = {
  anthropic: { url: 'https://console.anthropic.com/settings/keys', hint: 'Starts with sk-ant-' },
  openai: { url: 'https://platform.openai.com/api-keys', hint: 'Starts with sk-' },
};

function ProviderKey({
  provider,
  saved,
  disabled,
  save,
}: {
  provider: ProviderId;
  saved: boolean;
  disabled: boolean;
  save(key: string): Promise<void>;
}) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const name = AI_PROVIDERS[provider].name;
  const assistants = ASSISTANTS.filter((entry) => entry.provider === provider)
    .map((entry) => entry.label)
    .join(', ');
  async function apply(input: string) {
    let next = '';
    if (input) {
      const checked = checkProviderKey(provider, input);
      if (checked.problem !== undefined) {
        setNote(checked.problem);
        return;
      }
      next = checked.key;
    }
    setBusy(true);
    setNote('');
    try {
      await save(next);
      setValue('');
      setNote(next ? 'Key saved on this device.' : 'Key removed.');
    } catch (err) {
      setNote((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="provider-key">
      <div className="provider-key-head">
        <h3>{name} key</h3>
        <span className={`chip ${saved ? 'ok' : ''}`}>{saved ? 'Saved' : 'Not added'}</span>
      </div>
      <p className="subtle">Used by {assistants}.</p>
      <label>
        <span className="sr-only">{name} API key</span>
        <input
          type="password"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder={saved ? 'Paste a new key to replace it' : `Paste your ${name} API key`}
          aria-describedby={`${provider}-key-hint`}
          value={value}
          disabled={disabled || busy}
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
      <small id={`${provider}-key-hint`}>
        {KEY_PAGES[provider].hint}.{' '}
        <a href={KEY_PAGES[provider].url} target="_blank" rel="noopener noreferrer">
          Get a key from {name}
        </a>
      </small>
      <div className="row">
        <button
          className="primary"
          disabled={!value.trim() || disabled || busy}
          onClick={() => void apply(value)}
        >
          {saved ? 'Replace key' : 'Save key'}
        </button>
        {saved && (
          <button disabled={disabled || busy} onClick={() => void apply('')}>
            Remove
          </button>
        )}
      </div>
      {note && <p role="status">{note}</p>}
    </div>
  );
}

export function ProviderKeys({
  hasKey,
  disabled,
  save,
}: {
  hasKey: Record<ProviderId, boolean>;
  disabled: boolean;
  save(provider: ProviderId, key: string): Promise<void>;
}) {
  return (
    <section className="settings-section" aria-labelledby="keys-title">
      <h2 id="keys-title">AI provider keys</h2>
      <p>
        Optional. Without a key, BulleBrowser uses its included access, a free allowance of research
        tasks on this device. Use your own key subject to your provider’s limits. Keys are kept in
        your device’s protected credential store and sent only to that provider.
      </p>
      {(['anthropic', 'openai'] as const).map((provider) => (
        <ProviderKey
          key={provider}
          provider={provider}
          saved={hasKey[provider]}
          disabled={disabled}
          save={(key) => save(provider, key)}
        />
      ))}
    </section>
  );
}
