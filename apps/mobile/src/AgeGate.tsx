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
  if (state?.method === 'apple' && state.status === 'declined') {
    return (
      <main className="mobile-shell">
        <header>
          <span className="brand">BulleBrowser</span>
        </header>
        <section className="age-gate" aria-labelledby="age-title">
          <h1 id="age-title">Share your age range to continue</h1>
          <p role="status">
            Apple reports that your age range was not shared. BulleBrowser needs confirmation that
            you are 18 or older. Your birth date stays private.
          </p>
          <ol>
            <li>Open Settings and tap your name.</li>
            <li>Tap Personal Information, then Age Range for Apps.</li>
            <li>Tap BulleBrowser and choose Share Age Range Again if available.</li>
            <li>Return here, tap the button below and choose Share when Apple asks.</li>
          </ol>
          <button disabled={checking} onClick={() => check()}>
            {checking ? 'Checking eligibility…' : 'Check age eligibility again'}
          </button>
          <p>
            If you can’t change this setting, check your Apple Account or contact Apple Support.
            Browsing and AI stay locked until Apple confirms an adult age range.
          </p>
        </section>
        <PrivacyFooter />
      </main>
    );
  }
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
          You only need to do this once on this device. BulleBrowser keeps only a yes-or-no adult
          result, on this device, and never sends it to AI providers or Bulle Consulting.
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
