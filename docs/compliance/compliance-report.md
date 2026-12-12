# Maya compliance report: App Store, Google Play and Sri Lanka PDPA

*Checked 2026-12-12 against the current Apple guidelines (16 Oct 2026), Google Play policies (latest update 9 Dec 2026) and the PDPA No. 9 of 2022 as amended by Act No. 22 of 2025. Code checked on branch `feat/firebase-native`. This is an engineering review, not legal advice: have a Sri Lankan lawyer confirm the PDPA points before 1 January 2027.*

## Bottom line

**Seven fixes cover almost everything that Apple, Google and the PDPA require.** Five of them are needed by all three, so each piece of work counts three times.

**The PDPA deadline comes first.** On **1 January 2027**, the PDPA's processing rules (Part I) and its controller and processor rules (Part III) come into force (Gazette 2498/16). That is 20 days from today, and before the mobile apps launch. Data-subject rights (Part II), the direct-marketing rules (Part IV) and penalties (Part VII) have **no start date yet**.

**The biggest new finding:** under the PDPA, *any* personal data about a child under 16 is a "special category". Its only practical lawful basis is a parent's or guardian's consent. The app doesn't ask for age today. That is a product decision you need to make before 1 January.

## 1. The seven fixes

| # | Fix | Apple | Google Play | PDPA | Needed by |
|---|---|---|---|---|---|
| 1 | **Privacy notice and consent screen** before the first call: what we collect, Google Gemini and other third parties, overseas processing, 7-day retention, how to withdraw. Store a consent record | 5.1.2(i), 2.5.14 | User Data: prominent disclosure | s.11 + Schedule V; Schedule III; s.26 | **1 Jan 2027** |
| 2 | **Privacy policy** rewritten to cover the 13 items in Schedule V, linked in the app, on the website and in both stores | 5.1.1(i) | User Data: privacy policy | s.11, Schedule V | **1 Jan 2027** |
| 3 | **Under-16 decision**: either 16+ only (age question at sign-up), or parental consent for under-16s | 5.1.4, age rating | Families / target audience | Schedule II(a), "child" = under 16 | **1 Jan 2027** |
| 4 | **Account and data deletion** in the app, plus a web page for deletion requests | 5.1.1(v) | Account deletion (in app **and** web link) | s.9, s.12(1)(h) | Store launch; PDPA soon |
| 5 | **Retention enforced**: recordings deleted after 7 days (R2 lifecycle rule or cron job). Set retention periods for transcripts, feedback and logs | 5.1.1(i) | Data safety: deletion | s.9 | **1 Jan 2027** |
| 6 | **Store billing for Premium** through RevenueCat (Apple IAP + Google Play Billing). No links or steering to PayHere in the apps | 3.1.1, 3.1.1(a) | Payments policy, section 2 and section 4 | — | Store launch |
| 7 | **"Report this reply"** on Maya's messages, inside the call or feedback screen | 1.2 (by analogy) | AI-Generated Content (required) | s.12(1)(f) complaints | Store launch |

Paperwork the PDPA needs **by 1 January 2027**, with no app changes:

- a Data Protection Management Programme: records of processing, internal controls, complaints and breach handling (s.12)
- a DPIA, because our speech assessment is profiling (s.24)
- processor contracts with every provider (s.21)
- a Data Protection Officer appointment decision (s.20)

## 2. Sri Lanka PDPA

### 2.1 What starts on 1 January 2027

> "…appoint January 01st, 2027 as the date on which the provisions of Section 2, Section 3, Part I (Processing of Personnel Data) and part III (Controllers and Processors) of the aforesaid Act shall come into operation." (Gazette Extraordinary No. 2498/16, 22 July 2026)

| Part | Covers | Status |
|---|---|---|
| s.2, s.3 | Who the Act applies to; it overrides other laws | **From 1 Jan 2027** |
| Part I (s.4–12) | Lawful processing, purpose, minimisation, accuracy, retention, security, transparency, accountability | **From 1 Jan 2027** |
| Part III (s.20–26) | DPO, processors, breach notification, DPIA, cross-border transfers | **From 1 Jan 2027** |
| Part II (s.13–19) | Data-subject rights: access, withdraw consent, correct, erase, automated decisions | No date yet |
| Part IV | Using personal data for direct-marketing messages | No date yet |
| Part VII | Penalties: up to **LKR 10 million** per non-compliance, **doubled** for repeats | No date yet |
| Parts V, VI, VIII–X | The Data Protection Authority, and administration | Already in force |

**It applies to us.** Section 2 covers processing "wholly or partly within Sri Lanka", and any controller "incorporated or established" in Sri Lanka or "offer[ing] goods or services to data subjects in Sri Lanka". Maya is all three.

### 2.2 Obligations from 1 January 2027, and where Maya stands

| Section | Obligation | Maya today | What to do |
|---|---|---|---|
| s.5 + Schedule I | Every processing needs a lawful basis | No basis is documented | Coaching, recordings and feedback rest on **contract**, Schedule I(b). Analytics and crash reporting rest on **legitimate interest**, Schedule I(f), and must be listed. **Marketing push and SMS** rest on **consent**, Schedule I(a) |
| s.5(c) + Schedule III | Consent must be provable, separate from other terms, and not a condition for unrelated data; people must be told they can withdraw it | Only "By creating an account, you agree to our Terms" | Keep T&C acceptance for the contract. Ask a **separate** consent for marketing messages, and store who agreed, when and to what (planned `consent_at`, `consent_source`) |
| Schedule II + "child" | Data about a **child (under 16)** is a special category: practically, parental consent only | No age question | **Decision needed** (section 5) |
| s.6 | Specified, explicit, legitimate purposes; no incompatible reuse | Not documented | List the purposes in the privacy notice. Don't reuse recordings (for example to train models) without new consent |
| s.7 | Adequate, relevant, proportionate data | Onboarding asks for employment and goals | Keep only what personalises lessons; mark the rest optional |
| s.8 | Accurate and up to date | Learners can edit their profile in Account | ✅ |
| s.9 | Keep data only as long as needed | 7-day recording promise, **not enforced in code** | Enforce 7 days. Set and enforce periods for transcripts, feedback, session logs, SMS logs and payments (payment records follow tax law) |
| s.10 | Security: "encryption, pseudonymisation, anonymisation or access controls" | HTTPS, ephemeral Gemini tokens, secrets on server, secure store on device | ✅ mostly. Write down R2/Supabase access controls and admin access; review admin roles |
| s.11 + Schedule V | Tell people 13 things at collection (2.3) | Not done | Privacy notice and consent screen (fix 1) |
| s.12 | Data Protection Management Programme: records, internal oversight, **a complaints mechanism**, breach detection, a way to exercise rights | Complaint form exists (`POST users/complaints`) | Write the programme (one document plus a register of processing). The DPA will publish guidelines (new s.51A) |
| s.20 (amended) | Appoint a DPO if core activities are regular, systematic monitoring at scale, special-category data at scale, or categories the Authority names in guidelines | None | Likely needed: daily tracking and speech profiling, plus possibly children. The DPO may be an outside third party (amended s.56). Publish their contact and tell the Authority |
| s.21–22 | Use only processors with proper safeguards, under a written contract (subject, duration, purpose, data types) | Not checked | Accept or sign the data processing terms of Google Cloud (Gemini), Firebase, Supabase, Cloudflare, SMSAPI.lk, Ideamart/mSpace, PayHere, RevenueCat and Azure (if still used) |
| s.23 | Notify the Authority of breaches, under rules to come | No process | Write an incident runbook now. Add the timeline once the Authority's rules are out |
| s.24 (amended) | DPIA **before** processing that involves "systematic and extensive evaluation… including profiling" | None | AI assessment of speech and level is profiling: do a DPIA. Submit it **only if the Authority asks** (amended s.24(5)) |
| s.26 (replaced) | Data may leave Sri Lanka only if we comply with the Act and adopt instruments the Authority specifies; **or** with explicit consent after being told the risks; **or** when the transfer is necessary for the contract | Gemini, Firebase, Cloudflare and Supabase are overseas | Rely on **"necessary for the performance of a contract"** (s.26(3)(b)) for the core service. Name the countries in the notice. Adopt the Authority's instruments when its directive is issued |

**Voice recordings are not "biometric data" here.** The Act counts biometric data only when it is used "for the purpose of uniquely identifying a natural person". We don't identify people by voice, so adult recordings are ordinary personal data. They become special-category data only for a child.

### 2.3 What the privacy notice must contain (Schedule V, item 1)

| | Item | Maya's answer to write in |
|---|---|---|
| a | Identity and contact of the controller | IDEACIPHER (Pvt) Ltd, address, email |
| b | DPO contact | After the s.20 decision |
| c | Purposes and legal basis | Coaching (contract), analytics and crash reports (legitimate interest), marketing (consent) |
| d | Legitimate interests pursued | Improving and securing the app |
| e | Categories of data | Phone, name, profile answers, voice, transcripts, feedback, usage, device and crash data, payment status |
| f | Right to withdraw consent, and how | Notifications settings, Account |
| g | Recipients | Google (Gemini, Firebase), Supabase, Cloudflare, SMS providers, PayHere, Ideamart/mSpace, Apple/Google billing |
| h | Cross-border transfers | Countries where each provider processes data |
| i | Retention periods | Recordings 7 days; the others to be set |
| j | Rights and how to use them | Access, correct, delete, withdraw (Part II, when in force) |
| k | Right to complain to the Data Protection Authority | dpa.gov.lk |
| l | Whether giving data is required, and what happens if you don't | Phone number needed to log in; voice needed for calls |
| m | Automated decision-making and its logic | AI level and feedback scoring: what it does and what it affects |

### 2.4 What the 2025 amendment changed (relevant parts)

- **Start dates** are now set by the Minister by Gazette (s.1(3)); the fixed 24–48-month windows are gone.
- **Rights requests**, once in force: answered within **one month**, with up to 2 more months if the person is told first. Free of charge. The person must be told they can appeal to the Authority (s.17).
- **DPO**: the "public corporation" trigger is removed, the risk category is set by Authority guidelines, and a DPO can be an outside third party (s.20, s.56).
- **DPIA**: given to the Authority only when it asks; prior consultation removed (s.24, s.25).
- **Cross-border transfers**: rewritten. The Minister's adequacy list is gone; Authority-specified instruments apply instead, with exceptions for consent and contract (s.26).
- **"Public authority"** no longer includes companies.

## 3. Google Play

### 3.1 Blockers

| # | Issue | Policy | What to change |
|---|---|---|---|
| G1 | **Premium and hint packs are sold with PayHere in the app.** Play requires Google Play Billing for "subscription services (such as… education…)" and for unlocking features | Payments, section 2 | RevenueCat covers Google Play Billing too, through the same SDK as Apple. **Sri Lanka is not in the user choice billing or alternative billing country lists** |
| G2 | **Steering.** Apps "may not lead users to a payment method other than Google Play's billing system", including in "account creation or sign-up flows" | Payments, section 4 | Remove the "pay on our web app" fallback and any PayHere references from the Android app |
| G3 | **Starter operator billing (Ideamart).** The Payments policy lists no exception for operator billing of an app's own subscription | Payments, sections 2–3 | You decided to keep Ideamart on iOS as an accepted risk. **The same risk applies on Play.** Have a fallback ready: Starter as a Play Billing subscription through RevenueCat |
| G4 | **No account deletion.** It must be available "both in-app and on an external web resource"; "account freezing is not a valid substitute" | User Data, Account deletion | In-app delete (fix 4), plus a public web page, for example `speakwithmaya.com/delete-account`, naming the app. Enter its URL in Play Console |
| G5 | **No in-app reporting of AI output.** Conversational AI apps "must contain in-app user reporting or flagging features… without needing to exit the app" | AI-Generated Content | "Report this reply" on Maya's messages (fix 7). Feed the reports into moderation |
| G6 | **No prominent disclosure for microphone and AI.** It must come before the permission request, and "cannot only be placed in a privacy policy". The policy names microphone data as personal and sensitive | User Data | Consent screen (fix 1), shown before Android's `RECORD_AUDIO` prompt |
| G7 | **No privacy policy link in the app** | User Data | Fix 2. It must be a live public web page, not a PDF |

### 3.2 Should change

| # | Issue | Policy | What to change |
|---|---|---|---|
| G8 | Subscription terms: price, billing period, **auto-renewal**, intro-offer length and conversion, cancellation | Subscriptions | Premium sheet: show "renews monthly until cancelled", how long the intro price lasts, and a link to Play's subscription centre. The Starter disclaimer already shows price and period ✅ |
| G9 | Leaderboard names may count as user-generated content (UGC); Play then requires reporting and blocking | UGC | Filter names, and let admins rename or hide users; a report option is safer |
| G10 | Target audience must be declared. Including under-13s brings the Families policy (no advertising-ID transmission, online-safety reminders for social features) | Families | Declare **16+** (matches the PDPA), or 13+ with parental consent. Don't target children |
| G11 | Data safety form must match reality | Data safety | Declare: voice or sound recordings, other in-app messages (transcripts), name, phone number, user IDs, device or other IDs (Firebase), crash logs, diagnostics, app interactions. Purposes: app functionality, analytics, and **advertising or marketing** (offer pushes). Encrypted in transit: yes. Deletion: yes |
| G12 | Reviewer access: "reusable login credentials that can bypass" OTP, in English | App access | ✅ Test accounts already skip OTP (`auth.service.ts` ~line 305). Create one for Google |
| G13 | Android 13+ notification permission | Platform | Ask for `POST_NOTIFICATIONS` after the soft-ask (planned) |
| G14 | **New by 15 Feb 2027:** memory use below the P90 thresholds, and apps with more than 10 MB of DEX code need at least 25% optimisation, shrinking or obfuscation coverage | Product requirements (9 Dec 2026) | Turn on R8 minify for release builds (`expo-build-properties`: `enableMinifyInReleaseBuilds`; verify the option name). Check Android vitals |
| G15 | Target API level within one year of the latest Android release | Target API | Check the Play Console requirement against the Expo SDK 57 default `targetSdkVersion` before the first upload |

### 3.3 Already good on Play

- Phone OTP login with test-account bypass.
- No ads, so no ads-SDK rules apply.
- HTTPS everywhere, and secrets kept on the server.
- An in-app complaint form.
- The Firebase analytics allowlist avoids personal data.
- The Starter price and period are shown before sign-up.

## 4. Apple App Store (summary)

Full details are in `docs/compliance/apple-app-store-review.md`. Decisions on record (2026-12-12):

- **Premium:** Apple IAP through RevenueCat before launch.
- **Starter:** Ideamart operator billing stays (accepted risk).
- **Recordings:** kept 7 days.
- **Still open:** whether iOS prices rise to cover Apple's fee.

Remaining Apple blockers: account deletion (fix 4), Gemini disclosure and consent (fix 1), privacy policy link (fix 2), and removing the "pay on our web app" message.

## 5. Decisions needed

1. **Under-16 learners** (PDPA Schedule II; Play target audience; Apple age rating). Choose one:
    - **16+ only:** an age question at sign-up, which blocks under-16s. Simplest.
    - **Parental consent for 13–15:** a parent's phone number, OTP and consent record.
2. **DPO:** appoint someone in-house or use an outside DPO service; publish the contact and tell the Authority.
3. **Where data is processed:** confirm the regions for Supabase, R2 and Gemini, for the privacy notice and s.26.
4. **Retention periods** for transcripts, feedback, session logs and SMS logs (recordings: 7 days).
5. **Ideamart on Android:** same accepted risk as iOS?
6. **Store price uplift** for the Apple and Google fees (still open).

## 6. Order of work

**Before 1 January 2027 (PDPA)**
- [ ] Privacy policy rewrite (Schedule V) and links in the app
- [ ] Consent screen before the first call, with consent records (needs a design)
- [ ] Under-16 decision and age question
- [ ] Enforce 7-day recording deletion; set other retention periods
- [ ] Data Protection Management Programme document and register of processing
- [ ] DPIA for speech assessment and profiling
- [ ] Processor terms accepted with every provider
- [ ] Decide on the DPO; publish the contact
- [ ] Incident and breach runbook

**Before the store launch**
- [ ] In-app account deletion and the web deletion page
- [ ] RevenueCat: Apple IAP and Play Billing; remove PayHere steering from the apps
- [ ] "Report this reply" on AI messages
- [ ] Subscription wording and Restore Purchases
- [ ] Leaderboard name filter
- [ ] Store forms: Apple privacy label, Play Data safety, target audience, app access test accounts
- [ ] R2 lifecycle check; R8 minify; target SDK check

**When the PDPA's later Parts start**
- [ ] Rights requests (Part II): self-service export and correction, with a one-month reply process
- [ ] Marketing rules (Part IV): the notification consent planned in Phase 1 already covers most of it

## Sources

- [Apple App Store Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) (updated 16 Oct 2026)
- Google Play: [Payments](https://support.google.com/googleplay/android-developer/answer/9858738) · [User choice billing countries](https://support.google.com/googleplay/android-developer/answer/13821247) · [Subscriptions](https://support.google.com/googleplay/android-developer/answer/9900533) · [User Data](https://support.google.com/googleplay/android-developer/answer/9888076) · [Account deletion](https://support.google.com/googleplay/android-developer/answer/13327111) · [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469) · [AI-Generated Content](https://support.google.com/googleplay/android-developer/answer/13985936) · [User Generated Content](https://support.google.com/googleplay/android-developer/answer/9876937) · [Families](https://support.google.com/googleplay/android-developer/answer/9893335) · [Target API level](https://support.google.com/googleplay/android-developer/answer/11917020) · [App access sign-in details](https://support.google.com/googleplay/android-developer/answer/15748846) · [9 Dec 2026 policy announcement](https://support.google.com/googleplay/android-developer/answer/19029379)
- PDPA: [Personal Data Protection Act No. 9 of 2022 (DPA)](https://www.dpa.gov.lk/acts/Data%20Protection%20Act%20SL%20-%20English%20(2).pdf) · [Amendment Act No. 22 of 2025](https://www.dpa.gov.lk/acts/22-2025_E_251104_201549%20(1).pdf) · [Gazette Extraordinary 2498/16](https://www.dpa.gov.lk/Gazet/2498-16_E.pdf) · [DPA: background and commencement status](https://www.dpa.gov.lk/Background.php) · [readme.lk on the amendment](https://readme.lk/digital-policy-watch/personal-data-protection-amendment-act-no-22-of-2025/)
