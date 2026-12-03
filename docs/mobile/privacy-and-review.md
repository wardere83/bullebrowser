# BulleBrowser iOS privacy and App Review declaration draft

Prepared December 3, 2026. Publisher: Bulle Consulting, LLC. Bundle ID: `com.bullebrowser.mobile`.

**Status: source-audited draft for the iPhone/iPad release.** This document is not a published App Privacy declaration, a grant of content rights, an Apple approval, or a completed government security assessment. The policy source and proposed native manifest have been prepared; the owner-specific decisions below remain explicit. The policy must be deployed at its public URL before relying on that URL for submission.

## 1. What the source actually does

| Data flow | Verified implementation | Consequence for disclosure |
|---|---|---|
| Provider credentials | `apps/mobile/native/ios/MobileAgentPlugin.swift` saves the selected OpenAI/Anthropic key in Keychain using `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`. It adds that key to the matching provider's HTTPS authorization header. | The key is stored locally but is also transmitted to authorize requests. Do not say it never leaves the device. |
| Model transport | The same native plugin allows only Anthropic `/v1/messages` and OpenAI `/v1/chat/completions`. Requests use an ephemeral URLSession, without its cookie store or URL cache, and reject redirects. | This protects the local transport; it does not control a provider's server retention. Bulle Consulting is not a relay for these requests. |
| AI content | `apps/mobile/src/App.tsx` passes the user prompt, existing conversation, selected file name/text and browser task context to the shared agent. `runtime.ts` returns page titles, URLs and readable content; later model requests can include those results. | Both the current prompt and previously obtained context can reach the selected provider. Signed-in pages may contain personal information. |
| Consent | `apps/mobile/src/ai-sharing.ts`, `App.tsx` and `transport.ts` identify the provider, request an affirmative sharing choice and check permission before model calls. Permission is session-only and resets on provider changes, key changes/removal, or revocation. | Declining preserves the draft and attachment. Revocation stops active work but cannot erase a request already received by a provider. |
| Mobile adult gate | The implemented source uses Apple's Declared Age Range on iOS/iPadOS 26+ and allows only a reported adult lower bound of at least 18. Earlier supported systems use an explicit local adult declaration. Final signed-device verification remains separate. | Only eligibility/method is retained in memory. No DOB/ID collection, independent identity verification, or age-data transmission to the AI provider is implemented. |
| Settings and connectors | `UserDefaults.standard` stores access choices and enabled/custom website connectors. | Local app preferences; no evidence of a Bulle account or cross-device sync. |
| Browser storage | Native tabs use `WKWebsiteDataStore.default()`. Clear browser data closes tabs and removes all data types in that store. | Cookies, caches, website storage and sign-ins persist until cleared. Clearing them is distinct from clearing assistant state. |
| Chat and attached files | Mobile conversation and selected TXT/Markdown/CSV text are React state, without a saved chat database. File selection is limited to a chosen text file under 100 KB. Attachment state clears after a task. | The original source file is not deleted. The conversation can remain in memory until the app process/session ends; provider copies follow provider rules. |
| App-operated telemetry | The audited mobile source has no feedback receiver, advertising SDK, advertising identifier, usage-analytics SDK or cloud-sync path. | No app-operated tracking is indicated by the source. Websites and API providers remain separate recipients. |

The desktop facts in the integrated policy are intentionally separate. Desktop stores conversations and funding records locally and has a feedback service. Its chat attachments expire after eight days, with deletion performed on the next attachment-store cleanup. Feedback sharing defaults on; clearing it queues a server deletion, which requires a successful connection. The feedback IP hash changes daily, but there is no timed deletion of historical rate-limit rows in the reviewed service code. The current desktop Voice Mode instantiates `LocalVoiceSession`; microphone transcription is local, while resulting text tasks can reach the selected AI provider. Unused realtime-voice backend code is not described as a current user-facing feature.

Evidence: `apps/desktop/src/main/storage/session-files.ts`, `storage/secrets.ts`, `storage/feedback.ts`, `feedback-sync.ts`, `services/feedback/src/worker.mjs`, `services/feedback/schema.sql`, `apps/desktop/src/renderer/components/RealtimeVoice.tsx`, `renderer/lib/local-voice.ts`, and `apps/desktop/src/main/voice.ts`.

## 2. Provider retention: facts established, not assumptions

The mobile app uses API products, not the consumer ChatGPT or Claude chat interfaces. The public consumer privacy policies explicitly distinguish customer content processed under business agreements. The user's own API organization/account terms and configuration matter. [S1–S5]

- **OpenAI:** Chat Completions appears in the official retention table with no training by default and 30-day abuse-monitoring retention. Logs can contain prompts/responses and derived metadata. Legal or safety exceptions can extend retention; approved retention controls and endpoint/model limitations may change it. Do not promise zero retention merely because the app does not set `store: true`. [S1]
- **Anthropic:** Default API input/output deletion is within 30 days, subject to agreement, feature, safety/usage-policy and legal exceptions. Some designated models have specific retention requirements. Approved zero-retention arrangements are organization-specific and are not inferred from the shape of a key. Commercial API inputs/outputs are not used for training by default, with separate opt-in/feedback exceptions. [S2–S4]
- Neither provider's individual account configuration was inspected for this release. The app permits different users to supply different accounts. No provider retention exemption, private processing location, or lack of account linkage has been established.
- A provider API key authenticates an account or project. The app does not de-identify prompts before sending them. Treating these authenticated requests as unlinked would need evidence beyond local encryption.
- **API operational data is not an owner guess:** Both providers document historical token/request usage associated with account/project/API-key identifiers. Anthropic's commercial/API-specific privacy guidance also describes mandatory IP-derived country/region processing for security. These sources support the additional categories below. Neither establishes an exact universal retention deadline for all operational records, so the policy promises none. [S19–S21]

## 3. Proposed App Privacy answers

**Proposed opening answer: Yes, data is collected by the app's integrated AI providers when users enable that feature.** Optional use of a core AI feature is not the same as Apple's limited optional-disclosure exception. The default provider retention described above extends beyond a single real-time request.

Apple requires the declaration to include relevant partners. On-device-only data is treated differently from transmitted retained data. Apple's open-web exception covers ordinary navigation; it should not be used to omit a separate API transmission of browsing or search context to an integrated AI provider. [S6]

### Baseline reflected in the proposed manifest

| App Store category | Specific evidence and proposed treatment |
|---|---|
| **Other User Content** | Prompts, conversation content and selected text attachments sent to the AI service. |
| **Browsing History** | Website URLs, titles and read-page content included in AI context. This is not a claim that Bulle Consulting receives every visited page. |
| **Search History** | Research/search requests and generated query context included in AI exchanges. |
| **User ID** | Conservative mapping for the provider-account/project association carried by the API credential. Apple has no named “API key” category. This mapping is a reasoned application of the account-identifier definition, not an Apple ruling about this exact app. |
| **Coarse Location** | Anthropic's commercial/API-specific policy describes IP-derived country/region information used for security and regional availability. This is provider processing, not a claim that the app sends GPS coordinates. [S19] |
| **Other Usage Data** | Historical API token/request counts are associated with account/project/API-key identifiers and used for service usage accounting. Both providers document these records. [S20–S21] |
| **Other Data Types** | Proposed catch-all for retained provider abuse classifications/security metadata derived from requests. OpenAI describes classifier outputs in abuse logs; Anthropic describes retained trust/safety scores. The mapping is our interpretation of Apple's residual category, not an exact provider-supplied App Store label. [S1–S2, S6] |

For these seven proposed categories:

- **Purpose:** App Functionality.
- **Linked to the user:** Yes, conservatively, because the provider receives account-authenticated requests and the content is not anonymized before transmission.
- **Used for tracking:** No on the audited design. No advertising linkage or data-broker flow was found. Account association for authentication is not, by itself, tracking.
- Do not select advertising, marketing, analytics or Other Purposes merely as a precaution. Add a purpose if actual provider use or an enabled configuration supports it.

The table reflects documented standard API behavior. The categorization of account credentials and derived security metadata is explicitly a reasoned mapping. It does not claim that every BYO account has identical optional settings. No app-originated crash, performance, advertising-ID or general interaction-event stream was found; those categories have not been invented merely because a provider operates servers. A provider's usage-report API having “Analytics” in its name does not, by itself, establish every Apple Analytics purpose for this app's data.

### Remaining release checks and owner decisions

1. **Release-team verification:** Compare the final binary's requests and aggregate privacy report to these seven proposed types. No owner is being asked to infer an AI provider's internal logs. If a provider clarifies additional diagnostics or non-functionality uses for the actual API flow, update the corresponding category/purpose from that evidence. Do not describe “not established” as “does not occur.”
2. **Intended content workflows:** The owner can confirm whether the release is specifically promoted or configured to process email/messages, contact lists, or another named personal-data type. Audit that concrete workflow before adding its specific category. Generic free-form prompts alone do not require guessing every kind of information a user might type; ordinary open-web navigation also has different treatment from content copied to the AI API.
3. **Optional provider settings:** The reviewed app does not request provider training opt-ins or control every BYO organization's account settings. No special zero-retention or no-linkage configuration is assumed. If Bulle Consulting later supplies a managed account or deliberately enables an additional data use, review that arrangement before changing the declaration.
4. **App Store record scope:** The current target is iOS/iPadOS; tvOS has been removed. Include every platform under this same record. The independently distributed desktop app's feedback and voice do not establish mobile collection.
5. **Owner-controlled support operations:** Confirm that `hello@bulleconsulting.com` is the intended privacy/support mailbox and that requests can be actioned. The policy does not promise an unverified log-retention or deletion deadline. Content Rights and the actual reviewer access are separate concrete owner inputs below.

Do not publish “Data Not Collected.” This file supplies a concrete proposed declaration, not an instruction for the owner to guess technical facts. Reconcile it with the final release and approve the factual selections before using App Privacy's **Publish** action. Saving the policy URL is separate. [S7]

## 4. Native privacy manifest prepared

`apps/mobile/native/ios/PrivacyInfo.xcprivacy` now records the seven proposed categories above using Apple's defined keys. Each has `NSPrivacyCollectedDataTypeLinked = true`, `NSPrivacyCollectedDataTypeTracking = false`, and `NSPrivacyCollectedDataTypePurposeAppFunctionality`. Global `NSPrivacyTracking` remains false and tracking domains remain empty.

The existing **UserDefaults / CA92.1** required-reason entry is retained: the code reads/writes preferences belonging to this app. No invented data types, collection-purpose values or required-reason codes were added. Apple's documented manifest format requires a dictionary per data type with type, linkage, tracking and purpose fields. [S8–S10] The age gate keeps its eligibility result on the device and does not justify declaring a newly transmitted age or date-of-birth category. Reassess that conclusion if a later implementation sends age data off device.

This is a **proposed release-source declaration**, not the owner's completed App Store attestation. Its comment points here. Reconcile additional verified provider categories with both this file and the App Store answers before releasing. The app's own native HTTP transport sends the AI content, so this is not omitted on the theory that a third-party SDK will declare it. Check the final Xcode archive's aggregated Privacy Report for SDK manifests and ensure the app's file is in the target resources. The source-level plist validation is not a replacement for that archive report.

## 5. Age-rating answers

**Product decision authorized by the owner: mobile use is restricted to adults 18 and older.** Apply the 18+ override where App Store Connect offers it and state this minimum in the app and policy. This is BulleBrowser's product rule, not a statement that OpenAI and Anthropic impose identical terms. OpenAI's consumer minimum and Anthropic's consumer minimum differ; this app uses their APIs, which have separate commercial terms and may have separate requirements for services offered to minors. The mobile release is not being designed as a service for minors.

| Field | Source-supported proposed answer |
|---|---|
| Unrestricted Web Access | **Yes:** arbitrary HTTPS navigation. |
| User-Generated Content | **No:** no community publishing or broad distribution. |
| Messaging and Chat | **No:** AI conversation only; no inter-user chat. |
| Social Media / Shared Location | **No:** no native feed or person-to-person location sharing. |
| Advertising | No app-operated promotion found; arbitrary webpages can contain ads. Check any app-selected placements. |
| Parental Controls | **No:** task permissions are not guardian controls. |
| Age Assurance | **Yes once the described age gate ships.** Apple's definition explicitly includes its Declared Age Range API. |
| Dating, gambling, contests, loot boxes | No such native feature found. |
| Sensitive-content frequencies | Review actual AI output and app-selected content before choosing frequencies. |

These are source-based interpretations, not Apple preapproval. Open-web access ordinarily implies 16+ on OS 26+ or 17+ earlier; the owner's stricter 18+ minimum remains applicable. Regional labels can differ. [S11]

### Age gate and privacy behavior

The implemented source uses `AgeRangeService.requestAgeRange(ageGates: 18, in: ...)` on iOS/iPadOS 26+. A non-nil lower bound of at least 18 permits entry. Declined sharing, an under-18 or unknown range, and API errors keep the app locked; there is no self-declaration fallback on those systems. The Declared Age Range capability and `com.apple.developer.declared-age-range` entitlement must be present in the signed target. On older supported iOS/iPadOS and Android, a local adult self-declaration is used. These platform paths must be checked in the final native build. [S17]

The implementation retains only eligibility and method in process memory, without persisting raw bounds, DOB or an identity document, or sending them to an AI provider. Backgrounding and relevant account/key changes invalidate eligibility, stop assistant requests and current page loads, hide retained tabs and revoke AI-sharing consent. Open pages and form state remain in memory; the tab list returns after a successful age check. Website cookies remain until Clear browser data, which still closes tabs and removes website data. Hiding a retained WKWebView is not a universal guarantee against further webpage network traffic. The policy link stays accessible while locked. This is a local age-eligibility check, not an assertion that Bulle Consulting has verified a person's identity. The App Store rating itself does not perform that runtime check.

Apple explains that its framework can return information declared by a person or parent and, in some cases, confirmed by Apple. Do not describe every returned adult range as government-ID verification. Apple's currently applicable regional obligations and SDK requirements need to remain part of the release review; an 18+ rating is not evidence that they have all been met. [S17–S18]

Apple explicitly requires consideration of AI assistant/chatbot behavior when judging sensitive content. The remaining content review should record the exact release build, model/provider, date, representative prompt, actual response/refusal and observed frequency for the relevant categories: profanity, horror, substance references, medical/wellness information, mature themes, sexual content, and violence. The present research has not performed that review. An 18+ override can increase the assigned rating but cannot substitute for truthful content answers. [S12–S13]

## 6. Content Rights: factual explanation and unsigned owner declaration

BulleBrowser opens user-selected third-party websites and uses provider APIs under a user's own credentials. Enabling a connector opens a website; it is not evidence of a partnership, license, endorsement or right to republish that service's content. AI output and source material can carry separate restrictions. No permission from a website, provider or copyright owner is created by this document.

Apple requires necessary rights or another lawful basis in each distribution region; its rules also address access under a service's terms. A generic browser cannot truthfully choose “no third-party content accessed” solely because it does not own the websites. The source audit does not prove the affirmative rights attestation. [S14–S15]

### Owner statement to confirm only after the factual basis is established

> On behalf of Bulle Consulting, LLC, I confirm that BulleBrowser contains, shows, or accesses third-party content. For the app's included materials, integrated services and intended uses, the company has the necessary rights or is otherwise legally permitted to use that content in each country or region where the app will be offered. I have reviewed the relevant licenses, provider/service terms and any required authorizations for those uses. I can provide supporting authorization to Apple if requested. I understand that this confirmation does not establish permission for uses outside those rights or terms.

This is our **unsigned declaration draft**, not a transcription of Apple's button label. It has not been signed or affirmed by Hassan. Before affirming it, record:

| Item needing an owner basis | Evidence to record |
|---|---|
| App icon, logo, screenshots, promotional artwork, fonts and other bundled assets | Ownership or license/source permitting the intended store and app use. Native screen captures do not prove rights to every separately included asset. |
| AI-provider integrations and any model/API restrictions | Applicable commercial/API terms and an account arrangement permitting the actual client use. |
| Specifically integrated services, sources or protected content | Relevant terms/permission for the app's intended access, extraction, reuse and any downloads—not merely that a page can load. |
| Launch territories | The countries actually selected in App Store Connect; no unsupported assertion of worldwide compliance. |

No security-assessment certificate, completed Chinese regulatory filing, content license or provider authorization is attached or implied.

## 7. Review information text prepared for App Store Connect

The following description can be used after the release build contains the audited changes and the public policy matches it:

> BulleBrowser is a native iPhone/iPad browser and research assistant for adults 18 and older. On iOS/iPadOS 26+, the app requests an adult age range through Apple's Declared Age Range service; declined, unknown or under-18 results block entry. Older supported systems use an explicit adult declaration. After the age check, users can browse HTTPS websites without a BulleBrowser account. Enable Browsing in Settings to use browser tasks. OpenAI or Anthropic assistance is optional and uses the user's own provider API key, stored in Keychain. A provider-specific consent dialog describes the prompt, conversation, page and selected-text-file information sent directly to that provider. Users can decline, revoke sharing or remove the key. Settings can clear website cookies/storage. Privacy Policy is accessible even from the age gate and at https://bullebrowser.com/privacy/. Connectors open enabled websites and require the user's own sign-in where applicable. This audited release has no social feed, inter-user messaging, native advertising, subscriptions or in-app purchases.

**Access not yet supplied:** No review-only provider credential or signed-in service account is included. Supply a review arrangement permitted by the provider's account/API terms, with access to the configured model, through Apple's private App Review Information. Do not put secrets in the public description, repository or this package, or claim demo access exists before it is supplied. A paid consumer chatbot subscription is not proof of API access.

Review route:

1. Use an adult test account/device. On iOS/iPadOS 26+, complete Apple's age-range prompt so the app receives an adult lower bound. There is no review bypass for a denied or unknown age result. On an earlier supported OS, make the adult declaration.
2. Open Settings and enable Browsing. Return to the browser and open an ordinary public HTTPS page.
3. Open the privacy policy without requiring AI consent; it should also remain available from the age gate.
4. For AI review, select the provider corresponding to the supplied review credential and save it. Recheck age when prompted after a key/account change. Start a short task on public material.
5. Confirm the provider disclosure appears before sharing. Decline once and verify the draft remains; then permit sharing and inspect the actual result.
6. Revoke AI sharing, remove the review key, and clear browser data after review. These controls do not erase data retained by the provider. Returning after backgrounding requires the age check again.

These are instructions, not a claim that device testing or Apple review has passed. Do not mark the build fully reviewable while its required reviewer access is missing.

## 8. Policy publication and declaration sequence

The standalone HTML/TXT policy is ready for owner review. Its canonical destination is **https://bullebrowser.com/privacy/**. Merely attaching a policy file to chat does not publish that page. Deploy the verified website change through the normal release process, then confirm the live route contains the iPhone/iPad section and is accessible without sign-in. Use that URL in App Store Connect.

After resolving the specific declaration questions, save the policy URL and publish the reviewed App Privacy responses. Finalize the age questionnaire after the actual AI-content review and confirm Content Rights only with the owner's factual basis. Add for Review prepares a draft; the separate Submit for Review action sends it to Apple. [S7, S16]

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
