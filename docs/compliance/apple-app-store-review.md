# Apple App Store Review: compliance check for Maya

*Checked 2026-12-12 against the [App Store Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) (last updated 16 October 2026). Code checked on branch `feat/firebase-native`.*

**Verdict:** the iOS app would be **rejected today**, mainly for three reasons:
1. Premium is paid through PayHere instead of Apple in-app purchase.
2. Learners can't delete their own account.
3. Voice is sent to Google's Gemini AI without the explicit disclosure and consent the guidelines require.

Everything else is a smaller fix or an App Store Connect setting.

---

## 1. Blockers (must fix before the first iOS submission)

| # | Issue | Guideline | Where in our code | What to change |
|---|---|---|---|---|
| B1 | **Decided 2026-12-12: Apple IAP through RevenueCat, before launch.** Premium is bought with PayHere inside the native app. Apple requires its own in-app purchase (IAP) to unlock any feature or subscription in an iOS app. | 3.1.1, 3.1.3(b) | `services/payment/payhere-gateway.native.ts`, `purchase.ts`, `premium-sheet.tsx`, `hint-packs-sheet.tsx` | Add Apple IAP through **RevenueCat** for Premium and hint packs on iOS. Keep PayHere for web and Android. The backend must accept Apple receipts or server notifications and grant the same plan. Under 3.1.3(b), a learner who paid on the web may use Premium on iOS, **but only if** the same Premium is also sold through IAP in the app. |
| B2 | **The app sends iOS users to the web to pay.** The fallback says *"Please complete your payment on our web app at speakwithmaya.com."* Outside the US storefront, links, buttons or messages pointing to other ways to pay are not allowed in the app. | 3.1.1(a), 3.1.3 | `payhere-gateway.native.ts` (catch block) | Remove this text on iOS. Never mention web prices, PayHere or "pay on the website" in the iOS app or its push notifications. Emails and SMS outside the app are allowed. |
| B3 | **Accepted risk (decided 2026-12-12): Ideamart operator billing stays for Starter on iOS.** The team has shipped other apps with this billing. Starter is billed daily through the mobile operator (LKR 12/day). Auto-renewing subscriptions on iOS must last at least 7 days, and carrier billing is not IAP. | 3.1.1, 3.1.2(a) | `onboarding/create-account.tsx` (Ideamart disclaimer), `onboarding/phone.tsx`, operator billing in backend `auth.service.ts` | Kept as is, by decision. To lower the risk: explain operator billing in the review notes, show the full daily price and how to unsubscribe before sign-up (already in the Ideamart disclaimer), and have a fallback ready in case review rejects it: Starter on iOS without operator sign-up, or a weekly/monthly IAP through RevenueCat. |
| B4 | **No in-app account deletion.** Only admins can delete users (`DELETE admin/users/:id`). Apps that let people create an account must let them delete it in the app. | 5.1.1(v) | `auth.controller.ts`, `(tabs)/account.tsx` | Add "Delete my account" in Account, behind a confirmation. Add an endpoint, `DELETE /users/me`, that removes the profile, sessions, recordings (R2), transcripts and, later, notification tokens. It also stops PayHere and operator billing, or tells the learner how to cancel an Apple subscription. PDPA needs this too. |
| B5 | **Voice and transcripts go to Google Gemini without explicit consent.** The guidelines now name third-party AI: we must disclose it clearly and get explicit permission first. | 5.1.2(i), 2.5.14 | No disclosure anywhere in onboarding (searched `phone.tsx`, `create-account.tsx`, `language-help.tsx`) | Before the first call, show a consent screen: *"Your voice and the conversation are sent to Google's Gemini AI to run the lesson and give feedback. Recordings are kept for N days."* with **[I agree]**. Store when consent was given. The privacy policy must name Google (Gemini), and also Supabase, Cloudflare R2, Firebase and the SMS provider. **Needs a design** (design-intake rule). |
| B6 | **No privacy policy link in the app.** Only Terms is linked (`create-account.tsx`). The policy must be easy to reach in the app and in App Store Connect. | 5.1.1(i) | `create-account.tsx`, `(tabs)/account.tsx` | Add a "Privacy Policy" link in Account and on the sign-up screen. Make sure the policy covers: what we collect, every third party, retention (recordings), and how to delete data or withdraw consent. |

## 2. Should change (likely flagged in review, or a risk)

| # | Issue | Guideline | What to change |
|---|---|---|---|
| S1 | **Retention is 7 days (decided 2026-12-12), but enforcement can't be confirmed in code.** `history.tsx` promises it, but I found no backend job that deletes old recordings, and no R2 lifecycle rule in `r2-storage.ts`. | 5.1.1(i), 2.3 | Check whether an R2 bucket lifecycle rule exists in the Cloudflare dashboard. If not, add one (or a cron job). The privacy policy must say the same thing. |
| S2 | **Leaderboard shows names that learners choose.** Another learner could pick an offensive name. | 1.2 | Filter display names for bad words, and give admins a way to rename or hide a user. "Report" on the leaderboard would be safer still. |
| S3 | **Firebase Analytics may link Apple's advertising ID (IDFA).** If it does, Apple expects the tracking permission prompt (ATT). | 5.1.2(i) | In `app.json`, set the analytics plugin option `ios.withoutAdIdSupport: true`, since we don't advertise. Then no ATT prompt is needed. Verify the option name in the RNFirebase docs and record it in `docs/facts.md`. |
| S4 | **Microphone permission text is vague.** *"…for English speaking coaching"* doesn't say the voice is recorded and sent to an AI. | 5.1.1(ii) | Suggested text: *"Maya listens to you during practice calls. Your voice is sent to our AI coach to reply and give feedback."* (`app.json`, both the `infoPlist` entry and the `expo-audio` plugin entry). |
| S5 | **Recording indicator.** During a call there must be a clear sign that the mic is on. | 2.5.14 | Check that the call screen always shows a visible "listening" or mic-on state. It probably does already; confirm on device. |
| S6 | **Subscription screen wording on iOS.** IAP needs the price, period, auto-renewal, and how to cancel, shown before purchase, plus a **Restore purchases** button. | 3.1.2(c), 3.1.1 | The iOS premium sheet gets the Apple price (from StoreKit, not our catalogue), "renews monthly until cancelled in Settings → Apple ID", the intro-offer terms, Terms and Privacy links, and Restore. |
| S7 | **Promotions and comeback rewards** must not be tied to rating the app, and must be clear. | 3.2.2(x), 5.6, 2.5.19 | Never reward reviews or ratings. For an app review prompt, use only Apple's `requestReview` API (none exists today, which is good). Explain promotions in the review notes. |
| S8 | **Background audio.** If a call keeps running when the app goes to the background, `UIBackgroundModes: audio` is needed and must be justified. | 2.5.4 | Decide: end or pause the call when backgrounded (simplest, no change needed), or add background audio and explain it in the review notes. |
| S9 | **Teen users.** The app is open to minors. | 5.1.4, 2.3.6 | Answer the age-rating questions honestly. Don't use "for kids" wording. The privacy policy must cover minors' data. Consider an age check in onboarding. |
| S10 | **Personal details.** Name and email may be asked for only if optional, unless they're needed for the service. | 5.1.1(v), (x) | Check that onboarding fields other than phone and name (employment, goals) can be skipped, or are clearly part of personalising lessons. |

## 3. Push notifications (for the upcoming Phase 1)

The plan in `docs/plans/notifications-retention-plan.md` already fits most of these rules. Points to keep:

| Rule | Guideline | How the plan handles it |
|---|---|---|
| Push must not be required to use the app | 4.5.4, 5.1.2(i) | ✅ Soft-ask only, the app works without it |
| Marketing push (upgrade offers) needs **explicit opt-in with consent wording in the app**, plus an in-app opt-out | 4.5.4 | ⚠️ Make the "Offers" category **off by default** on iOS, turned on only by a clear consent line. The settings screen already has per-category opt-out |
| No sensitive or personal details in push | 4.5.4 | ✅ The lock-screen privacy rule (no conversation content or mistakes word for word) |
| No spam | 4.5.3 | ✅ Caps, quiet hours, back-off |
| On iOS, offer pushes must not point to web payment | 3.1.1(a) | ⚠️ New: on iOS, upgrade pushes open the in-app (IAP) paywall, never a PayHere or web link |

## 4. Already good

| Item | Guideline | Evidence |
|---|---|---|
| Phone OTP is our own login, with no Google/Facebook sign-in, so Sign in with Apple is **not required** | 4.8 | Only SMS OTP in `auth.service.ts` and `onboarding/otp.tsx`. If Google login is ever added, Sign in with Apple becomes required |
| Review demo account without SMS | 2.1(a) | Test accounts with OTP bypass (`auth.service.ts` ~line 305, admin `test-accounts`). Create one for Apple and put it in the review notes |
| Contact or support in the app | 1.5, 1.2 | `CustomerSupportCard` / support email in Account |
| Complaint and feedback channel | 1.2 | `POST users/complaints` and admin complaints screen |
| Cancel subscription from the Account page | 3.1.2 | Account page and purchase modals |
| Intro-price terms are shown | 3.1.2(c) | `premium-sheet.tsx`: "For your first N months, then LKR X a month. Cancel anytime." |
| No custom "rate us" prompts | 5.6.1 | None found |
| No ads | 2.5.18 | None |
| Secrets stay on the server | 1.6 | Gemini via ephemeral tokens, service keys in backend env, `expo-secure-store` on device |
| Analytics without personal details | 5.1.2 | Firebase event allowlist in `firebase-analytics-params.ts` |
| Native features beyond a website (live voice, push) | 4.2 | Live voice coach, streaks, native audio |

## 5. App Store Connect checklist (at submission)

- [ ] Privacy policy URL and support URL
- [ ] App Privacy "nutrition label": audio data, phone number, name, usage data, crash data, with the purposes and that none of it is used for tracking
- [ ] Age rating questionnaire, answered honestly
- [ ] IAP products created (Premium monthly with intro offer, hint packs), submitted with the build
- [ ] Review notes:
    - the demo phone number and how to log in
    - that calls use Google Gemini
    - where IAP appears
    - why Starter is free on iOS
    - background audio, if used
- [ ] Backend live during review, with real Gemini minutes on the demo account
- [ ] Screenshots of the real app, with fictional names; no Android mentions or images
- [ ] App name 30 characters or fewer; no prices in the name or subtitle

## 6. Decisions needed

1. ~~iOS payments~~: **decided:** Apple IAP through RevenueCat, before launch.
2. ~~Starter on iOS~~: **decided:** keep Ideamart operator billing (accepted risk, see B3).
3. **Still open: Apple's 15–30% fee.** do iOS Premium prices stay the same as on the web, or go up to cover it? This also affects the LKR 1.50/min cost budget.
4. ~~Recording retention~~: **decided:** 7 days. Still to confirm it's enforced (S1).

## 7. Not checked yet

- Google Play policies (the Android build needs its own check: Play Billing, data-safety form, account deletion).
- The Apple Developer Program License Agreement, Schedule 2 (subscription terms).
- Whether Sri Lanka is covered by any external-purchase link entitlement. The guidelines name only certain storefronts, so assume it isn't.
