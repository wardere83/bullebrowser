import { product } from '@bullebrowser/brand-tokens';
import { pageMetadata } from '@/lib/metadata';

export const metadata = pageMetadata({
  title: 'Privacy',
  description:
    'How BulleBrowser for desktop, iPhone and iPad stores local data, contacts websites, and shares information with the AI provider you choose.',
  path: '/privacy/',
});

export default function PrivacyPage() {
  return (
    <div className="bg-surface-light">
      <div className="prose-lite mx-auto max-w-3xl px-6 py-16">
        <h1 className="text-4xl font-bold tracking-tight">BulleBrowser Privacy Policy</h1>
        <p className="mt-4 text-sm text-ink-secondary">Updated December 4, 2026</p>
        <p>
          BulleBrowser is provided by Bulle Consulting, LLC. This policy covers our desktop app, our
          iPhone and iPad app, and this website. Platform differences are explained below. Questions
          or privacy requests can be sent to{' '}
          <a href={'mailto:' + product.contactEmail}>{product.contactEmail}</a>.
        </p>
        <p>
          Browsing requests go from your device to the destination website. AI requests made with
          your own API key go directly to your provider. Included-access AI requests go through
          the BulleBrowser relay described below. Information can also leave your device when you
          search, send desktop feedback, or contact us.
        </p>

        <h2>Mobile age requirement</h2>
        <p>
          BulleBrowser for iPhone and iPad is for adults aged 18 and older. This is BulleBrowser’s
          minimum age for the mobile product. Your connected AI provider’s applicable API terms and
          any additional eligibility requirements also apply.
        </p>
        <p>
          On iOS and iPadOS 26 or later, the app asks Apple’s Declared Age Range service whether the
          shared age range meets the 18-year minimum. If an adult age range is not available,
          sharing is declined or the check fails, browsing and assistant features remain locked. On
          earlier supported iOS and iPadOS versions, the app instead asks you to confirm that you
          are at least 18. This confirmation is a declaration, not an identity-document check. You
          can read this privacy policy without passing the age check.
        </p>
        <p>
          BulleBrowser does not ask for a date of birth or identity document. The age check runs on
          your device, once. The app keeps only a yes-or-no adult result in the app’s local settings
          on that device; it does not retain the raw age range or send this result to Bulle
          Consulting or an AI provider. On iPhone and iPad, a change of the signed-in Apple Account
          clears the result and the check runs again; deleting the app also removes it. Leaving the
          app pauses a running assistant task but does not repeat the age check. Apple’s service
          uses age information supplied or confirmed through Apple and is subject to Apple’s own
          practices. BulleBrowser does not independently verify your identity.
        </p>

        <h2>Local data on desktop</h2>
        <p>
          The desktop app stores settings, browsing history, bookmarks, conversations, attached
          files and local funding-work records in its application data folder. Provider keys are
          encrypted using the operating system credential protection available to the app. Other
          local records do not receive an additional layer of encryption from BulleBrowser; protect
          them with your device sign-in and disk encryption.
        </p>
        <ul>
          <li>
            macOS: <code>~/Library/Application Support/{product.name}</code>
          </li>
          <li>
            Windows: <code>%APPDATA%\{product.name}</code>
          </li>
          <li>
            Linux: <code>~/.config/{product.name}</code>
          </li>
        </ul>
        <p>
          Older installations may also hold organization profiles, documents, saved opportunities
          and analyses. Removing a screen does not delete previously stored records. Desktop chat
          attachments expire after eight days and are removed when the attachment store next runs
          its cleanup, including on its next use after the app has been closed. Backups or sync
          tools may copy local app data.
        </p>

        <h2>Local data on iPhone and iPad</h2>
        <p>
          Access preferences and your enabled or custom connector choices are saved on your device.
          Website cookies, caches, sign-in sessions and website storage are held in the app’s WebKit
          website data store. Open tabs and their navigation state are maintained while the app
          runs; the current mobile app does not create a separate saved browsing-history database or
          synchronize tabs through a Bulle Consulting service.
        </p>
        <p>
          Mobile assistant messages are kept in the current app session’s memory rather than a saved
          chat-history database. Grant opportunities your assistant saves (funder name, program,
          website address and the details it read on the funder’s public pages) are kept in the
          app’s local storage on your device until you remove them or delete the app; they are not
          sent to Bulle Consulting. When file access is enabled, you can select a TXT, Markdown or
          CSV file. The app reads the selected file’s name and text for your task; it does not
          receive unrestricted access to files on your device. Selected file text is cleared from
          the attachment state when the task finishes or when you remove the attachment. Your
          original file is not deleted. Content already included in the conversation or sent to a
          provider is managed separately.
        </p>
        <p>
          Your connected AI provider’s API key is stored in the iOS Keychain with access restricted
          to an unlocked device and without Keychain synchronization to other devices. The key is
          sent to its corresponding provider to authorize API requests. It is not sent to Bulle
          Consulting or placed in the websites you visit. Ordinary settings and website data have
          the operating system’s protection and may be affected by your device backup settings.
        </p>

        <h2>Websites, searches and connected services</h2>
        <p>
          Opening a page, whether you or the assistant opens it, sends a request to that website.
          The site and its service providers can receive your IP address and request information,
          set cookies, display ads, and process information you enter or submit. Search terms go to
          the selected search service. Text entered as a search in the mobile address bar is sent to
          its configured search service. Assistant source discovery may also contact public search
          services or official funding sources. Avoid placing confidential information in public
          search queries.
        </p>
        <p>
          Mobile connectors open websites you enable; signing in is handled by those services.
          Enabling a connector does not give BulleBrowser access to another installed app’s private
          storage. When you allow a task to read or operate a signed-in webpage, the information
          available on that page may become part of the task. External links can also open another
          app after you review the destination. Those services have their own terms and privacy
          practices.
        </p>

        <h2>Included AI access on iPhone and iPad</h2>
        <p>
          You can use the included AI allowance without a BulleBrowser account or your own API
          key. With your permission, BulleBrowser sends task content through its Cloudflare-hosted
          relay to the selected AI provider and returns the response to your device. The relay
          does not store task content. The provider’s own data handling and retention terms apply.
        </p>
        <p>
          The relay stores a random installation ID and a task count to manage the free allowance.
          It remembers task IDs for 24 hours to count each task once. To prevent abuse and manage
          capacity, it also keeps daily counters keyed by IP address for up to 26 hours per write
          and service-wide monthly counters for up to 40 days per write. These records are used
          to operate the service. We do not associate the installation ID with your identity or
          use it for tracking.
        </p>

        <h2>Your connected AI provider</h2>
        <p>
          Basic browsing and supported local browsing commands work without an AI provider key.
          Connecting your own provider key enables model-powered assistance. Requests go directly
          from your device to that provider under your account and its applicable terms. Bulle
          Consulting does not receive a copy of these requests through the app.
        </p>
        <p>
          Depending on the task, a request can include your prompt, conversation history, website
          addresses and titles, relevant page or form content, selected file text, and results of
          browser actions. On desktop, it can also include attached files or excerpts from local
          documents and records. Page content can include personal information from services where
          you are signed in. Depending on the service and task you authorize, this can include email
          messages, contact records, accounting information, and purchase or order records. Send
          only material that you are authorized and comfortable to share. The provider receives your
          API credential and network information and may associate requests with your provider
          account.
        </p>
        <p>
          Providers maintain account-linked API usage records, such as request and token counts, to
          operate the service and account for usage. Their safety systems can retain abuse
          classifications and related security records. Your connected AI service may use your IP
          address to infer an approximate country or region for security checks and regional
          availability. This is network-based location information; BulleBrowser does not request
          device GPS permission for this purpose. These service-side records are separate from the
          messages kept on your device.
        </p>
        <p>
          On iPhone and iPad, the app asks for permission naming the selected provider before an
          AI-backed task can send information. Your choice is remembered on that device for that
          provider only; the other provider needs its own permission, and replacing or removing a
          provider’s key asks again. You can revoke AI sharing in Settings at any time. Revocation
          stops the active task and requires permission again for a later AI task; it cannot
          withdraw information already sent. Basic browsing remains available without agreeing to AI
          sharing.
        </p>
        <p>
          Provider retention is separate from storage on your device. Under standard API settings,
          request and response content may be retained for up to 30 days for service operation or
          abuse monitoring. Legal or safety obligations, selected features or models, and your
          organization’s agreement can change or extend that period. Account, usage and security
          records can have separate retention periods. BulleBrowser does not verify or promise zero
          data retention for your account. Review the data controls and retention terms for the
          provider account you connect.
        </p>
        <p>
          API content is governed by your provider’s commercial terms and data-processing
          arrangements, which can differ from consumer chatbot settings. Account and other personal
          information is also subject to that provider’s privacy practices.
        </p>

        <h2>Desktop feedback and information you send us</h2>
        <p>
          Desktop users can rate an assistant reply or strategy playbook and add a comment. Ratings
          are stored locally. Unless sharing is turned off in Settings, the rating and comment are
          also sent to Bulle Consulting with the app version, operating system and a hashed
          identifier for the rated item. The reply or playbook itself is not sent, and the app does
          not automatically add your account or contact details. A comment can contain personal
          information if you include it.
        </p>
        <p>
          The feedback service uses a salted hash of the sending IP address that changes daily to
          limit abuse. Feedback and rate-limit records do not have a fixed automatic expiry in the
          current service. Clearing feedback in the desktop app removes the local ratings and queues
          deletion of previously shared ratings when the service can be reached; it does not clear
          separate hosting logs or rate-limit records. Contact us about those records. The iPhone
          and iPad app does not include this desktop feedback service.
        </p>
        <p>
          If you email us, we receive your message, contact information and any attachments you
          choose to send. We use this information to respond and address your request. Do not send
          API keys or passwords in support messages.
        </p>

        <h2>Updates, downloads and voice</h2>
        <p>
          The desktop app contacts our distribution provider to check for and download updates. When
          you choose to install a ready update, the app restarts and restores its saved tabs and
          current conversation. Mobile installation and updates are handled through Apple’s
          distribution services when you obtain the app there.
        </p>
        <p>
          Desktop dictation and the current Voice Mode transcribe microphone audio on your device.
          Speech features may download model files from a public hosting service. A resulting text
          prompt can be sent to your connected AI provider when it starts an assistant task, under
          the same data-sharing rules as a typed prompt. The iPhone and iPad app described here does
          not implement these desktop voice features.
        </p>

        <h2>This website, advertising and tracking</h2>
        <p>
          Our hosting provider may retain standard server logs, including IP address, user agent and
          requested path. Our distribution provider receives installer-download requests. The
          download page obtains release information from this website, and your browser stores your
          language choice locally. This website sets no cookies of its own and contains no analytics
          scripts.
        </p>
        <p>
          BulleBrowser does not include app-operated advertising, behavioral advertising trackers,
          or an app-usage analytics SDK. This does not prevent websites you visit or providers you
          connect from processing information under their own policies. Desktop feedback, provider
          API requests and website logs described above are distinct from app-usage analytics.
        </p>

        <h2>Removing data and changing your choices</h2>
        <ul>
          <li>
            <strong>iPhone and iPad:</strong> In Settings, remove each saved provider key, revoke AI
            sharing, or turn off the relevant task access. Clear browser data removes website
            cookies, caches and storage and closes the tabs. It does not delete the current
            assistant conversation or data already sent to websites or providers. The current
            session’s in-memory conversation ends when the app process is closed. Remove keys before
            deleting the app, and revoke a key in your provider account if it should no longer work
            anywhere. Offloading an app is not a request to delete its data.
          </li>
          <li>
            <strong>Desktop:</strong> Settings lets you remove stored provider keys, clear browsing
            history and clear feedback. To remove all local app records, quit BulleBrowser and
            delete its application data folder listed above. Uninstalling the desktop app alone does
            not remove that folder. If you supplied credentials through an environment variable,
            remove those separately.
          </li>
          <li>
            <strong>Other copies:</strong> Manage backups separately. Website and AI-provider
            records are subject to those services’ deletion tools, agreements and retention rules.
            Removing a local key does not revoke the provider account or erase earlier requests.
            Contact us to request access, correction or deletion of information we hold directly,
            such as support correspondence or desktop feedback.
          </li>
        </ul>

        <h2>Changes and contact</h2>
        <p>
          We update this policy when our data handling changes. The date above identifies this
          version. Bulle Consulting, LLC can be contacted at{' '}
          <a href={'mailto:' + product.contactEmail}>{product.contactEmail}</a> or 600 1st Ave,
          Suite 330 PMB 750753, Seattle, Washington 98104-2246, US.
        </p>
      </div>
    </div>
  );
}
