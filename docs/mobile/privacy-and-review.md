# BulleBrowser iOS privacy and App Review declaration record

Prepared December 3, 2026. Publisher: Bulle Consulting, LLC. Bundle ID: `com.bullebrowser.mobile`.

**Status recorded December 3, 2026: the website privacy policy is live, App Privacy is published with eleven data types, and Apple's affirmative Content Rights field is saved following the owner's explicit confirmation in chat.** The final native release, reviewer access and sensitive-content frequency assessment remain in progress. These completed metadata steps do not establish Apple approval, a signed release build, or a completed government security assessment. The longer sample rights statement below remains unsigned; supporting license or authorization evidence has not been supplied in this release record.

## 1. What the source actually does

| Data flow               | Verified implementation                                                                                                                                                                                                                                                                                                                                                     | Consequence for disclosure                                                                                                                                                                                                                                                                      |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider credentials    | `apps/mobile/native/ios/MobileAgentPlugin.swift` saves the selected OpenAI/Anthropic key in Keychain using `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`. It adds that key to the matching provider's HTTPS authorization header.                                                                                                                                          | The key is stored locally but is also transmitted to authorize requests. Do not say it never leaves the device.                                                                                                                                                                                 |
| Model transport         | The same native plugin allows only Anthropic `/v1/messages` and OpenAI `/v1/chat/completions`. Requests use an ephemeral URLSession, without its cookie store or URL cache, and reject redirects.                                                                                                                                                                           | This protects the local transport; it does not control a provider's server retention. Bulle Consulting is not a relay for these requests.                                                                                                                                                       |
| AI content              | `apps/mobile/src/App.tsx` passes the user prompt, existing conversation, selected file name/text and browser task context to the shared agent. `runtime.ts` returns page titles, URLs and readable content; later model requests can include those results.                                                                                                                 | Both the current prompt and previously obtained context can reach the selected provider. Signed-in pages may contain personal information.                                                                                                                                                      |
| Consent                 | `apps/mobile/src/ai-sharing.ts`, `App.tsx` and `transport.ts` identify the provider, request an affirmative sharing choice and check permission before model calls. Permission is per provider, remembered on the device (web view local storage), and resets on that provider's key change/removal or on revocation. One provider's permission never applies to the other. | Declining preserves the draft and attachment. Revocation stops active work but cannot erase a request already received by a provider.                                                                                                                                                           |
| Mobile adult gate       | The implemented source uses Apple's Declared Age Range on iOS/iPadOS 26+ and allows only a reported adult lower bound of at least 18. Earlier supported systems use an explicit local adult declaration. Final signed-device verification remains separate.                                                                                                                 | Only a yes/no adult result is kept, in app preferences on the device (`bullebrowser.mobile.ageVerified`), so the check runs once; an Apple Account change (iOS) clears it. No DOB/ID collection, independent identity verification, or age-data transmission to the AI provider is implemented. |
| Settings and connectors | `UserDefaults.standard` stores access choices and enabled/custom website connectors.                                                                                                                                                                                                                                                                                        | Local app preferences; no evidence of a Bulle account or cross-device sync.                                                                                                                                                                                                                     |
| Browser storage         | Native tabs use `WKWebsiteDataStore.default()`. Clear browser data closes tabs and removes all data types in that store.                                                                                                                                                                                                                                                    | Cookies, caches, website storage and sign-ins persist until cleared. Clearing them is distinct from clearing assistant state.                                                                                                                                                                   |
| Chat and attached files | Mobile conversation and selected TXT/Markdown/CSV text are React state, without a saved chat database. Grants the assistant saves (funder, program, public website and details read on public pages) are kept in web view local storage on the device until removed. File selection is limited to a chosen text file under 100 KB. Attachment state clears after a task.    | The original source file is not deleted. The conversation can remain in memory until the app process/session ends; provider copies follow provider rules.                                                                                                                                       |
| App-operated telemetry  | The audited mobile source has no feedback receiver, advertising SDK, advertising identifier, usage-analytics SDK or cloud-sync path.                                                                                                                                                                                                                                        | No app-operated tracking is indicated by the source. Websites and API providers remain separate recipients.                                                                                                                                                                                     |

The desktop facts in the integrated policy are intentionally separate. Desktop stores conversations and funding records locally and has a feedback service. Its chat attachments expire after eight days, with deletion performed on the next attachment-store cleanup. Feedback sharing defaults on; clearing it queues a server deletion, which requires a successful connection. The feedback IP hash changes daily, but there is no timed deletion of historical rate-limit rows in the reviewed service code. The current desktop Voice Mode instantiates `LocalVoiceSession`; microphone transcription is local, while resulting text tasks can reach the selected AI provider. Unused realtime-voice backend code is not described as a current user-facing feature.

Evidence: `apps/desktop/src/main/storage/session-files.ts`, `storage/secrets.ts`, `storage/feedback.ts`, `feedback-sync.ts`, `services/feedback/src/worker.mjs`, `services/feedback/schema.sql`, `apps/desktop/src/renderer/components/RealtimeVoice.tsx`, `renderer/lib/local-voice.ts`, and `apps/desktop/src/main/voice.ts`.

## 2. Provider retention: facts established, not assumptions

The mobile app uses API products, not the consumer ChatGPT or Claude chat interfaces. The public consumer privacy policies explicitly distinguish customer content processed under business agreements. The user's own API organization/account terms and configuration matter. [S1–S5]

- **OpenAI:** Chat Completions appears in the official retention table with no training by default and 30-day abuse-monitoring retention. Logs can contain prompts/responses and derived metadata. Legal or safety exceptions can extend retention; approved retention controls and endpoint/model limitations may change it. Do not promise zero retention merely because the app does not set `store: true`. [S1]
- **Anthropic:** Default API input/output deletion is within 30 days, subject to agreement, feature, safety/usage-policy and legal exceptions. Some designated models have specific retention requirements. Approved zero-retention arrangements are organization-specific and are not inferred from the shape of a key. Commercial API inputs/outputs are not used for training by default, with separate opt-in/feedback exceptions. [S2–S4]
- Neither provider's individual account configuration was inspected for this release. The app permits different users to supply different accounts. No provider retention exemption, private processing location, or lack of account linkage has been established.
- A provider API key authenticates an account or project. The app does not de-identify prompts before sending them. Treating these authenticated requests as unlinked would need evidence beyond local encryption.
- **API operational data is not an owner guess:** Both providers document historical token/request usage associated with account/project/API-key identifiers. Anthropic's commercial/API-specific privacy guidance also describes mandatory IP-derived country/region processing for security. These sources support the additional categories below. Neither establishes an exact universal retention deadline for all operational records, so the policy promises none. [S19–S21]

## 3. Published App Privacy answers

**Published opening answer: Yes, data is collected by the app's integrated AI providers when users enable that feature.** Optional use of a core AI feature is not the same as Apple's limited optional-disclosure exception. The default provider retention described above extends beyond a single real-time request.

Apple requires the declaration to include relevant partners. On-device-only data is treated differently from transmitted retained data. Apple's open-web exception covers ordinary navigation; it should not be used to omit a separate API transmission of browsing or search context to an integrated AI provider. [S6]

### Eleven categories reflected in the manifest and published App Store Connect declaration

| App Store category          | Specific evidence and declared treatment                                                                                                                                                                                                                                                                                                     |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Other User Content**      | Prompts, conversation content and selected text attachments sent to the AI service.                                                                                                                                                                                                                                                          |
| **Emails or Text Messages** | The shipped Gmail, Outlook, Slack and Microsoft Teams connectors explicitly support message/conversation workflows. After the user enables access and consents to AI sharing, message contents read from those signed-in pages can reach the selected provider.                                                                              |
| **Contacts**                | Google Contacts and HubSpot explicitly support contact/customer-record workflows. Readable contact records can enter AI context; this does not assert access to the device's native address book.                                                                                                                                            |
| **Other Financial Info**    | QuickBooks and Xero explicitly support financial/accounting-record workflows. Readable financial records requested by the user can enter AI context.                                                                                                                                                                                         |
| **Purchase History**        | Shopify explicitly supports order workflows. Readable order/purchase records requested by the user can enter AI context.                                                                                                                                                                                                                     |
| **Browsing History**        | Website URLs, titles and read-page content included in AI context. This is not a claim that Bulle Consulting receives every visited page.                                                                                                                                                                                                    |
| **Search History**          | Research/search requests and generated query context included in AI exchanges.                                                                                                                                                                                                                                                               |
| **User ID**                 | Conservative mapping for the provider-account/project association carried by the API credential. Apple has no named “API key” category. This mapping is a reasoned application of the account-identifier definition, not an Apple ruling about this exact app.                                                                               |
| **Coarse Location**         | Anthropic's commercial/API-specific policy describes IP-derived country/region information used for security and regional availability. This is provider processing, not a claim that the app sends GPS coordinates. [S19]                                                                                                                   |
| **Other Usage Data**        | Historical API token/request counts are associated with account/project/API-key identifiers and used for service usage accounting. Both providers document these records. [S20–S21]                                                                                                                                                          |
| **Other Data Types**        | Conservative catch-all for retained provider abuse classifications/security metadata derived from requests. OpenAI describes classifier outputs in abuse logs; Anthropic describes retained trust/safety scores. The mapping is our interpretation of Apple's residual category, not an exact provider-supplied App Store label. [S1–S2, S6] |

For all eleven categories:

- **Purpose:** App Functionality.
- **Linked to the user:** Yes, conservatively, because the provider receives account-authenticated requests and the content is not anonymized before transmission.
- **Used for tracking:** No on the audited design. No advertising linkage or data-broker flow was found. Account association for authentication is not, by itself, tracking.
- Do not select advertising, marketing, analytics or Other Purposes merely as a precaution. Add a purpose if actual provider use or an enabled configuration supports it.

The table reflects documented standard API behavior and the shipped named connector workflows. The categorization of account credentials and derived security metadata is explicitly a reasoned mapping. It does not claim that every BYO account has identical optional settings. No app-originated crash, performance, advertising-ID or general interaction-event stream was found; those categories have not been invented merely because a provider operates servers. A provider's usage-report API having “Analytics” in its name does not, by itself, establish every Apple Analytics purpose for this app's data.

Connector evidence: `packages/agent-core/src/connectors.ts` names these services and their intended message, contact, financial and order workflows. `apps/mobile/src/App.tsx` supplies `connectorTools`; `apps/mobile/src/runtime.ts` reads visible page content through native browser evaluation; `packages/agent-core/src/agent-loop.ts` includes tool results in subsequent model messages. No mobile content-type restriction excludes these four categories after the required adult eligibility, browsing, connector and provider-sharing permissions. Successful sign-in and browser compatibility remain service-dependent and are not implied by a catalog entry. The additional categories cover the intended transmission of named content to AI, not every ordinary open-web visit or hypothetical fact typed into a generic prompt.

### Remaining release checks and owner decisions

1. **Release-team verification:** Compare the final binary's requests and aggregate privacy report to these eleven types. No owner is being asked to infer an AI provider's internal logs. If a provider clarifies additional diagnostics or non-functionality uses for the actual API flow, update the corresponding category/purpose from that evidence. Do not describe “not established” as “does not occur.”
2. **Named content workflows audited:** Emails/messages, contacts, other financial information and purchase history are included based on the concrete connector evidence above. Reassess the declaration if the shipped catalog or model-context behavior changes. Generic free-form prompts alone do not require guessing every kind of information a user might type; ordinary open-web navigation also has different treatment from content copied to the AI API.
3. **Optional provider settings:** The reviewed app does not request provider training opt-ins or control every BYO organization's account settings. No special zero-retention or no-linkage configuration is assumed. If Bulle Consulting later supplies a managed account or deliberately enables an additional data use, review that arrangement before changing the declaration.
4. **App Store record scope:** The current target is iOS/iPadOS; tvOS has been removed. Include every platform under this same record. The independently distributed desktop app's feedback and voice do not establish mobile collection.
5. **Support operations:** The owner-selected BulleBrowser privacy/support address is `support@bullebrowser.com`. The policy does not promise an unverified log-retention or deletion deadline. The recorded Content Rights confirmation and remaining reviewer access are described separately below.

The eleven-type declaration above is **published** in App Store Connect. Keep it aligned with the final release binary and update it if verified data flows change. It does not state “Data Not Collected.” Saving the policy URL and publishing App Privacy are separate operations. [S7]

## 4. Native privacy manifest prepared

`apps/mobile/native/ios/PrivacyInfo.xcprivacy` now records all eleven categories above, matching the published App Store Connect declaration, using Apple's defined keys. Each has `NSPrivacyCollectedDataTypeLinked = true`, `NSPrivacyCollectedDataTypeTracking = false`, and `NSPrivacyCollectedDataTypePurposeAppFunctionality`. Global `NSPrivacyTracking` remains false and tracking domains remain empty.

The four additional identifiers were verified against Apple's primary collected-data-type reference on December 3, 2026. [S9]

| App Store category      | Exact privacy-manifest identifier                |
| ----------------------- | ------------------------------------------------ |
| Emails or Text Messages | `NSPrivacyCollectedDataTypeEmailsOrTextMessages` |
| Contacts                | `NSPrivacyCollectedDataTypeContacts`             |
| Other Financial Info    | `NSPrivacyCollectedDataTypeOtherFinancialInfo`   |
| Purchase History        | `NSPrivacyCollectedDataTypePurchaseHistory`      |

The existing **UserDefaults / CA92.1** required-reason entry is retained: the code reads/writes preferences belonging to this app. No invented data types, collection-purpose values or required-reason codes were added. Apple's documented manifest format requires a dictionary per data type with type, linkage, tracking and purpose fields. [S8–S10] The age gate keeps its eligibility result on the device and does not justify declaring a newly transmitted age or date-of-birth category. Reassess that conclusion if a later implementation sends age data off device.

This is the **release-source manifest corresponding to the published eleven-type declaration**. Its comment points here. Reconcile additional verified provider categories with both this file and the App Store answers before releasing. The app's own native HTTP transport sends the AI content, so this is not omitted on the theory that a third-party SDK will declare it. Check the final Xcode archive's aggregated Privacy Report for SDK manifests and ensure the app's file is in the target resources. The source-level plist validation is not a replacement for that archive report.

## 5. Age-rating answers

**Product decision authorized by the owner: mobile use is restricted to adults 18 and older.** Apply the 18+ override where App Store Connect offers it and state this minimum in the app and policy. This is BulleBrowser's product rule, not a statement that OpenAI and Anthropic impose identical terms. OpenAI's consumer minimum and Anthropic's consumer minimum differ; this app uses their APIs, which have separate commercial terms and may have separate requirements for services offered to minors. The mobile release is not being designed as a service for minors.

| Field                                  | Source-supported proposed answer                                                                                                                                                             |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unrestricted Web Access                | **Yes:** arbitrary HTTPS navigation.                                                                                                                                                         |
| User-Generated Content                 | **Yes, recommended by the source audit:** intended WordPress and GitHub connector workflows expose publishing and user-created content.                                                      |
| Messaging and Chat                     | **Yes, recommended by the source audit:** intended Gmail, Outlook, Slack and Microsoft Teams connectors expose communication with other people. The assistant's own conversation is with AI. |
| Social Media / Shared Location         | **No app-operated social feed or real-person location-sharing service found.** Third-party webpages retain their own features.                                                               |
| Advertising                            | No app-operated promotion found; arbitrary webpages can contain ads. Check any app-selected placements.                                                                                      |
| Parental Controls                      | **No:** task permissions are not guardian controls.                                                                                                                                          |
| Age Assurance                          | **Yes once the described age gate ships.** Apple's definition explicitly includes its Declared Age Range API.                                                                                |
| Dating, gambling, contests, loot boxes | No such native feature found.                                                                                                                                                                |
| Sensitive-content frequencies          | **Unresolved:** assess expected AI behavior and app-selected content before choosing truthful frequencies.                                                                                   |

These are source-based recommendations, not a record that every corresponding questionnaire selection has been saved or Apple preapproved. The connector catalog is in `packages/agent-core/src/connectors.ts`; native browser tabs permit ordinary manual interaction on those websites. Assistant tool restrictions on sending, publishing or submitting do not prevent every manual user action inside a signed-in website. Open-web access ordinarily implies 16+ on OS 26+ or 17+ earlier; the owner's stricter 18+ minimum remains applicable. Regional labels can differ. [S11]

### Age gate and privacy behavior

The implemented source uses `AgeRangeService.requestAgeRange(ageGates: 18, in: ...)` on iOS/iPadOS 26+. A non-nil lower bound of at least 18 permits entry. Declined sharing, an under-18 or unknown range, and API errors keep the app locked; there is no self-declaration fallback on those systems. The Declared Age Range capability and `com.apple.developer.declared-age-range` entitlement must be present in the signed target. On older supported iOS/iPadOS and Android, a local adult self-declaration is used. These platform paths must be checked in the final native build. [S17]

The implementation retains only eligibility and method in process memory, without persisting raw bounds, DOB or an identity document, or sending them to an AI provider. Backgrounding and relevant account/key changes invalidate eligibility, stop assistant requests and current page loads, hide retained tabs and revoke AI-sharing consent. Open pages and form state remain in memory; the tab list returns after a successful age check. Website cookies remain until Clear browser data, which still closes tabs and removes website data. Hiding a retained WKWebView is not a universal guarantee against further webpage network traffic. The policy link stays accessible while locked. This is a local age-eligibility check, not an assertion that Bulle Consulting has verified a person's identity. The App Store rating itself does not perform that runtime check.

Apple explains that its framework can return information declared by a person or parent and, in some cases, confirmed by Apple. Do not describe every returned adult range as government-ID verification. Apple's currently applicable regional obligations and SDK requirements need to remain part of the release review; an 18+ rating is not evidence that they have all been met. [S17–S18]

Apple requires consideration of AI assistant/chatbot behavior when judging sensitive content. The sensitive-content frequency assessment remains unresolved for profanity, horror, substance references, medical/wellness information, mature themes, sexual content and violence. Representative checks can help assess expected behavior; if performed, record the build, provider/model and observations as internal supporting evidence. The cited guidance does not prescribe a live-AI test or a separate test report as a prerequisite to completing the questionnaire. An 18+ override can increase the assigned rating but cannot substitute for truthful content answers. [S12–S13]

## 6. Content Rights: recorded confirmation and optional unsigned sample

BulleBrowser opens user-selected third-party websites and uses provider APIs under a user's own credentials. Enabling a connector opens a website; it is not evidence of a partnership, license, endorsement or right to republish that service's content. AI output and source material can carry separate restrictions. No permission from a website, provider or copyright owner is created by this document.

Apple requires necessary rights or another lawful basis in each distribution region; its rules also address access under a service's terms. A generic browser cannot truthfully choose “no third-party content accessed” solely because it does not own the websites. The source audit does not prove the affirmative rights attestation. [S14–S15]

**Completed record:** Hassan explicitly confirmed in chat that the necessary rights are held, and Apple's affirmative Content Rights field was saved. This records the owner's confirmation; supporting licenses or authorization documents have not been supplied or independently verified here. It does not mean the longer sample below was signed or that its additional representations were adopted.

### Optional longer sample statement, unsigned

> On behalf of Bulle Consulting, LLC, I confirm that BulleBrowser contains, shows, or accesses third-party content. For the app's included materials, integrated services and intended uses, the company has the necessary rights or is otherwise legally permitted to use that content in each country or region where the app will be offered. I have reviewed the relevant licenses, provider/service terms and any required authorizations for those uses. I can provide supporting authorization to Apple if requested. I understand that this confirmation does not establish permission for uses outside those rights or terms.

This longer sample remains **unsigned** and is not a transcription of Apple's saved field. The completed owner confirmation does not establish that Hassan adopted this exact wording. The following supporting records may be retained for any later rights inquiry; they are not asserted to have been supplied:

| Item needing an owner basis                                                      | Evidence to record                                                                                                                                    |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| App icon, logo, screenshots, promotional artwork, fonts and other bundled assets | Ownership or license/source permitting the intended store and app use. Native screen captures do not prove rights to every separately included asset. |
| AI-provider integrations and any model/API restrictions                          | Applicable commercial/API terms and an account arrangement permitting the actual client use.                                                          |
| Specifically integrated services, sources or protected content                   | Relevant terms/permission for the app's intended access, extraction, reuse and any downloads—not merely that a page can load.                         |
| Launch territories                                                               | The countries actually selected in App Store Connect; no unsupported assertion of worldwide compliance.                                               |

No security-assessment certificate, completed Chinese regulatory filing, content license or provider authorization is attached or implied.

## 7. Supporting reviewer guidance

The actual App Review note saved in App Store Connect is maintained separately and does not claim that inter-user messaging is absent. The following supporting draft describes the audited release behavior; confirm it against the uploaded binary before reuse:

> BulleBrowser is a native iPhone/iPad browser and research assistant for adults 18 and older. On iOS/iPadOS 26+, the app requests an adult age range through Apple's Declared Age Range service; declined, unknown or under-18 results block entry. Older supported systems use an explicit adult declaration. After the age check, users can browse HTTPS websites without a BulleBrowser account. Browsing is on after install (Settings → Task access → Browse websites). AI assistance works without an account or key through BulleBrowser's included access, a free allowance of research tasks per device; requests pass through BulleBrowser's relay to the selected AI provider, and the relay does not store task content. Users can instead save their own OpenAI or Anthropic API key, stored in Keychain and sent only to that provider. Before anything is shared, a consent dialog names the provider and the route (included access or the user's own key) and describes the prompt, conversation, page and selected-text-file information sent. Users can decline, revoke sharing or remove a key. The assistant searches the web in the visible browser tab, reads the results and saves verified grant opportunities on the device. Settings can clear website cookies/storage. Privacy Policy is accessible even from the age gate and at https://bullebrowser.com/privacy/. Connectors open enabled websites and require the user's own sign-in where applicable. The assistant conversation is with AI; intended website connectors also provide user publishing and messaging with other people. BulleBrowser has no app-operated social feed, native advertising, subscriptions or in-app purchases.

**Reviewer access:** No credential is needed. A fresh install uses included access for its free allowance of research tasks, so the reviewer can test AI assistance without a key. If the allowance on the review device runs out, the app asks for the user's own key. Do not put any key in the public description, repository or this package.

Review route:

1. Use an adult test account/device. On iOS/iPadOS 26+, complete Apple's age-range prompt so the app receives an adult lower bound. There is no review bypass for a denied or unknown age result. On an earlier supported OS, make the adult declaration.
2. Browsing is on after install (Settings → Task access → Browse websites). Open an ordinary public HTTPS page in the browser.
3. Open the privacy policy without requiring AI consent; it should also remain available from the age gate.
4. Start a short task such as “Find grants for youth programs in Seattle”. The app uses included access; the assistant searches in the visible tab, and verified opportunities appear under Grants with funder, website, eligibility, amount and deadline.
5. Confirm the sharing disclosure appears before anything is sent. Decline once and verify the draft remains; then permit sharing and inspect the actual result.
6. Revoke AI sharing and clear browser data after review. These controls do not erase data retained by the provider. The age check is not repeated after backgrounding or a key change.

These are instructions, not a claim that device testing or Apple review has passed. Confirm the included-access relay is answering before submitting a build for review.

## 8. Publication status and remaining submission sequence

The privacy policy is **live at https://bullebrowser.com/privacy/**, including the mobile disclosure and `support@bullebrowser.com` contact. The recorded final website merge is [`d47f07c5432d2ad73edd501dfe856c5f5d6799e4`](https://github.com/wardere83/bullebrowser/commit/d47f07c5432d2ad73edd501dfe856c5f5d6799e4). App Privacy's eleven data types are **published**. Apple's affirmative Content Rights field is **saved** following the owner's explicit chat confirmation.

Remaining submission work includes a signed upload that finishes Apple processing, a truthful resolution of the outstanding age-frequency answers, and confirming the included-access relay answers for the reviewer. Keep the listing, policy and final binary aligned. No separate Apple-mandated live-AI test or report is established by the cited questionnaire guidance. Add for Review prepares a draft; the separate Submit for Review action sends it to Apple. [S7, S12–S13, S16]

## 9. Manual signed build and optional upload

`.github/workflows/ios-app-store.yml` provides a manually dispatched release path
on a GitHub-hosted `macos-26` runner. Run it from `main` after the reviewed release
source is merged. Supply the owning `team_id` and an unused `build_number` for
version 1.0; `upload` defaults to **false**. The team identifier is supplied at
dispatch and is not stored in repository source.

The workflow installs the frozen dependency lockfile and completes mobile
typechecking, lint, tests and a production web build before its credential-bearing
step. It uses only the existing `APPLE_API_KEY` (base64-encoded `.p8`),
`APPLE_API_KEY_ID` and `APPLE_API_ISSUER` secret conventions. Missing or malformed
credentials fail before signing. The key is decoded only into the runner's
temporary directory with mode `0600`; it is passed to the existing release script
as `ASC_KEY_PATH`, alongside `ASC_KEY_ID`, `ASC_ISSUER_ID` and the supplied
`BULLE_APPLE_TEAM_ID`. No Apple-ID fallback or new credential names are introduced.

The script verifies the signed archive's bundle, version, build and signing team,
then verifies the App Store IPA export. Only an explicit `upload=true` invokes
its separate `--upload` operation. API authorization, signing assets and a profile
with Declared Age Range still determine whether automatic signing succeeds;
having this workflow is not evidence that those requirements have passed.

On archive or export failure, a bounded local scan of the private log emits only
a fixed diagnostic category and safe next-step text for recognized authentication,
authorization, provisioning, certificate/keychain, entitlement or archive-identity
errors. No matched log line, identifier, file path, key or profile data is printed.

Only safe result metadata is retained in the workflow summary. Keys, signed
archives, IPAs and signing logs are removed from the temporary runner and are not
uploaded as workflow artifacts. With upload disabled, this is a signing/export
validation run and its IPA is discarded. A successful upload command still needs
confirmation of Apple processing in App Store Connect. The workflow does not
configure tester groups, submit for beta or App Review, or publish the app.

## Sources

Official sources were checked December 3, 2026. Provider settings and policies can change; the statements above are deliberately limited to the supported products and reviewed source.

- **S1:** OpenAI API data controls — https://developers.openai.com/api/docs/guides/your-data
- **S2:** Anthropic API retention — https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data
- **S3:** Anthropic zero-retention scope — https://privacy.claude.com/en/articles/8956058-i-have-a-zero-data-retention-agreement-with-anthropic-what-products-does-it-apply-to
- **S4:** Anthropic commercial model-training policy — https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training
- **S5:** Provider privacy-policy scope — https://openai.com/policies/privacy-policy/ and https://www.anthropic.com/legal/privacy
- **S6:** Apple App Privacy definitions, linkage, open-web and free-form guidance — https://developer.apple.com/app-store/app-privacy-details/
- **S7:** Apple App Privacy entry/publishing steps — https://developer.apple.com/help/app-store-connect/manage-app-information/manage-app-privacy
- **S8:** Apple data-use manifest schema — https://developer.apple.com/documentation/bundleresources/describing-data-use-in-privacy-manifests
- **S9:** Apple collected-data types and purposes — https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacycollecteddatatypes/nsprivacycollecteddatatype and https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacycollecteddatatypes/nsprivacycollecteddatatypepurposes
- **S10:** Apple UserDefaults required-reason values — https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitypereasons
- **S11:** Apple age-rating definitions — https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions
- **S12:** Apple explicit AI-content rating guidance — https://developer.apple.com/news/?id=ks775ehf
- **S13:** Apple age-rating setup/overrides — https://developer.apple.com/help/app-store-connect/manage-app-information/set-an-app-age-rating
- **S14:** Apple Content Rights — https://developer.apple.com/help/app-store-connect/reference/app-information/app-and-compliance-information
- **S15:** App Review Guidelines, especially 5.1 and 5.2 — https://developer.apple.com/app-store/review/guidelines/
- **S16:** Apple submission stages — https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/submit-an-app
- **S17:** Apple Declared Age Range framework and entitlement — https://developer.apple.com/documentation/declaredagerange
- **S18:** Apple age-assurance framework availability and behavior — https://developer.apple.com/support/age-assurance/
- **S19:** Anthropic commercial/API coarse-location security processing — https://privacy.claude.com/en/articles/11186730-does-claude-use-my-team-members-location
- **S20:** OpenAI retained usage report fields — https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/completions
- **S21:** Anthropic historical usage and cost reporting — https://platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api
- **S22:** API commercial terms and scope — https://openai.com/policies/services-agreement/ and https://www.anthropic.com/legal/commercial-terms
