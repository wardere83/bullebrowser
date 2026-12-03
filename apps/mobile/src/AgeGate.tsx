import type { AgeEligibility } from './native';
import { PrivacyFooter } from './PrivacyFooter';

export function AgeGate({
  state,
  checking,
  check,
}: {
  state: AgeEligibility | null;
  checking: boolean;
  check(declaration?: boolean): void;
}) {
  const selfDeclaration = state?.method === 'selfDeclaration';
  return (
    <main className="mobile-shell">
      <header>
        <span className="brand">BulleBrowser</span>
      </header>
      <section className="age-gate" aria-labelledby="age-title">
        <h1 id="age-title">For adults 18 and older</h1>
        <p>
          BulleBrowser’s browsing and AI features are available only to adults aged 18 or older.
        </p>
        {selfDeclaration ? (
          <p>
            This device uses your own age declaration. Confirm that you are 18 or older to continue.
            This is a self-declaration, not an identity check.
          </p>
        ) : (
          <p>
            On supported Apple devices, Apple shares an age range so BulleBrowser can check that you
            are 18 or older. BulleBrowser does not receive your birth date or identity documents.
          </p>
        )}
        <p>
          The result stays on this device for the current session and is not sent to AI providers or
          Bulle Consulting. We check again when you return to the app or change an assistant key.
        </p>
        {state?.status === 'notEligible' && (
          <p role="alert">
            Your age information does not confirm that you are 18 or older. BulleBrowser remains
            unavailable.
          </p>
        )}
        {state?.status === 'declined' && (
          <p role="status">
            Age sharing was declined. BulleBrowser remains unavailable unless an adult age range is
            shared.
          </p>
        )}
        {state?.status === 'unavailable' && (
          <p role="alert">
            We could not confirm adult eligibility. Check your account and connection, then try
            again.
          </p>
        )}
        {selfDeclaration ? (
          <div className="age-buttons">
            <button disabled={checking} onClick={() => check(false)}>
              I am under 18
            </button>
            <button disabled={checking} onClick={() => check(true)}>
              I am 18 or older
            </button>
          </div>
        ) : (
          <button disabled={checking || !state} onClick={() => check()}>
            {checking || !state ? 'Checking eligibility…' : 'Check age eligibility'}
          </button>
        )}
      </section>
      <PrivacyFooter />
    </main>
  );
}
