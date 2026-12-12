# Maya: what's done, what's left, and the plan

*12 December 2026*

Before the Maya phone apps launch, three sets of rules must be met:

- **Sri Lanka's data protection law** (the PDPA). Its main rules start on **1 January 2027** and apply to every app that handles personal data of people in Sri Lanka. Later, breaking them can mean fines of up to LKR 10 million, doubled for repeats.
- **Apple's App Store rules.** Apple checks every app before it goes live and rejects apps that break them.
- **Google Play's rules.** Google does the same for Android apps.

Most of the work below counts for all three at once.

---

## Already done

These parts already follow the rules. Nothing to change.

| What | Why it matters |
|---|---|
| **Login with phone number and SMS code** | Apple requires "Sign in with Apple" only when an app offers Google or Facebook login. Maya uses its own phone login, so this isn't needed. |
| **Test accounts that skip the SMS code** | Apple and Google reviewers can't receive our SMS codes. Test accounts let them log in and check the app. |
| **Secret keys kept on the server** | Passwords and keys for Google AI, payments and the database never go inside the app, where someone could steal them. |
| **Support email and complaint form in the app** | Both stores, and the law, require a way for people to contact us and complain. |
| **Cancel Premium from the Account page** | Both stores require an easy way to cancel. |
| **No ads and no fake "rate us" popups** | Ads bring many extra rules, and fake rating popups are banned. Maya has neither. |
| **Analytics doesn't send personal details** | Our app statistics (Firebase) never include names, phone numbers or emails. |
| **Firebase connected for Android, iPhone and web** | Needed for phone notifications. The app IDs are final: `com.speakwithmaya.app`. |

---

## Sri Lanka's data law (PDPA) at a glance

The Personal Data Protection Act applies to Maya because the company is in Sri Lanka and its users are in Sri Lanka. It starts in steps:

| Part of the law | What it covers | Starts |
|---|---|---|
| Rules for using personal data | Have a good reason for each use, collect only what's needed, keep it only as long as needed, keep it safe, tell people what you do | **1 January 2027** |
| Rules for the company and its suppliers | Data Protection Officer, data agreements with suppliers, data-leak reporting, risk checks, sending data abroad | **1 January 2027** |
| People's rights | See their data, correct it, delete it, withdraw permission | Date not set yet |
| Marketing messages | Rules for sending offers by SMS, push or email | Date not set yet |
| Fines | Up to LKR 10 million per problem, doubled for repeats | Date not set yet |

**What this means for Maya:**

- **A reason for every use of data.** Running the lessons is part of the service the learner signed up for, so no extra permission is needed for that. App statistics and crash reports are allowed as a normal business need, but must be listed in the privacy policy. **Offer and marketing messages need separate permission**, and saying yes to the Terms isn't enough.
- **Permission must be provable.** Whenever we ask for permission, save who said yes, when, and to what wording. People must be told they can change their mind at any time.
- **Children under 16 need a parent's permission** (item 3 below).
- **Keep data only as long as needed** (item 4 below).
- **Data going abroad.** Our AI partner, Firebase, Cloudflare and Supabase store data outside Sri Lanka. This is allowed because it's needed to provide the service, but the privacy policy must say which countries. The Data Protection Authority may later publish standard contract terms to use.
- **Voice recordings of adults are normal personal data**, not "sensitive", because we don't use voices to identify people.
- **Data-leak reporting.** If data leaks, the Authority must be told. The exact deadline will be set in rules still to come, so have the plan ready now.
- **People's rights (coming later).** When that part starts, requests to see, correct or delete data must be answered within **one month** (up to three months if more time is needed and the person is told), free of charge. "Delete my account" (item 6) already covers deletion.

## Still to do: by 1 January 2027 (Sri Lankan law)

### 1. Tell people what happens to their data, and ask permission

**The problem:** when someone talks to Maya, their voice is processed by an outside AI partner to run the lesson. The app never tells them this, and never asks.

**What the law and the stores want:** people must be told clearly, *before* it happens, and must agree. Burying it in the terms and conditions isn't enough.

**What to build:** a short screen shown once, before the first call, for example:

> "To coach you, Maya's AI listens to your voice. Your voice and the conversation are processed by our trusted AI partner to create Maya's replies and feedback, and are not used to advertise to you. Recordings are deleted after 7 days. [Read our privacy policy]
> **[I agree]**"

- In the app it's always **"Maya's AI"**. The app doesn't need to name the partner, but it must say an outside AI partner is involved.
- Don't say or suggest that the AI model was built in-house. That counts as misleading.

- Save **who** agreed, **when**, and **to which version** of the text, so we can prove it later.
- Show this screen **before** the phone asks for microphone permission.
- Also update the microphone permission text. Today it only says "for English speaking coaching". It should say the voice is processed by Maya's AI.

### How to talk about the AI: "Maya's AI"

In the app, the AI is always called **"Maya's AI"**. The rules allow this, with two limits:

| Where | What it says |
|---|---|
| App screens, marketing, Maya's replies | "Maya's AI", used freely as the brand name |
| Consent screen before the first call | "Maya's AI" **plus** the fact that a trusted outside AI partner processes the voice. No company name needed |
| Privacy policy (web page) | Safest to name the AI partner here. Ask the lawyer whether a description like "a cloud AI provider in the USA" is enough |
| Notes for Apple and Google reviewers | Name the partner. These notes are private to the reviewers |

**Why:** Apple requires apps to say when data goes to a "third-party AI". Sri Lanka's law requires the privacy notice to list who receives the data. Google requires a clear explanation of how data is shared.

**Don't:** say or suggest that the AI model was built in-house (for example "our own AI technology"). Apple and consumer law treat that as misleading. "Maya's AI" as a name is fine.

### 2. Write a proper privacy policy and link it in the app

**The problem:** the app links only to the Terms & Conditions. There's no privacy policy link.

**What to do:** write the privacy policy as a normal web page (not a PDF) and link it from the sign-up screen and the Account page. The law lists what it must say, in plain words:

- who we are and how to contact us
- what we collect: phone number, name, profile answers, voice recordings, conversation text, feedback, app usage, device and crash information, payment status
- why we collect each thing
- which other companies receive data: our AI partner (safest to name it here, in the privacy policy only; ask the lawyer whether a description is enough), Google Firebase, Supabase (database), Cloudflare (file storage), the SMS companies, PayHere, Dialog and Mobitel billing, Apple and Google payments
- which countries the data goes to
- how long we keep each thing (recordings: 7 days)
- how people can see, correct or delete their data, or withdraw permission
- that they can complain to Sri Lanka's Data Protection Authority
- that the AI scores their speaking level and gives feedback, and what that affects

### 3. Decide about children under 16

**The problem:** under the new law, anything about a child under 16 counts as "sensitive data", and it can only be used with a **parent's or guardian's** permission. Today the app doesn't ask anyone's age, so we can't know.

**Two choices:**

| Option | How it works | Effort |
|---|---|---|
| **A. 16 and over only** (recommended) | Ask "How old are you?" (or birth year) at sign-up. Under 16: "Sorry, Maya is for people aged 16 and over." | Small |
| **B. Allow 13–15 with a parent's permission** | Ask the age. For under-16s, ask for a parent's phone number, send them a code, and record their consent. | Bigger |

The same choice is then used for Apple's age rating and Google's "target audience" setting.

### 4. Actually delete recordings after 7 days

**The problem:** the History screen tells learners recordings are "automatically removed within 7 days", but nothing in our system deletes them.

**What to do:**
- First check the storage settings (Cloudflare R2). There may already be an auto-delete rule. If there is, we're done.
- If not, add one: either an auto-delete rule on the storage, or a daily job that removes recordings older than 7 days.
- Also decide how long to keep conversation text, feedback and logs, and delete them on time too. The law says keep data only as long as it's needed.

### 5. Paperwork (no coding)

The law also needs these documents in place:

| Document | What it is |
|---|---|
| **Data list** | A simple table: what personal data we keep, why, where, and for how long. |
| **Risk check of the AI scoring** | The AI judges each learner's speaking. The law calls this "profiling" and asks for a written check of the risks and how we reduce them. Two to three pages. |
| **Data agreements with other companies** | Every company that handles our users' data must have a signed or accepted data agreement: Google, Supabase, Cloudflare, the SMS companies, PayHere, Dialog/Mobitel billing, RevenueCat. Most offer a standard one online to accept. |
| **Person responsible for data protection** | A "Data Protection Officer". Likely needed because the app tracks learners' progress every day. It can be someone in the company or an outside service. Their contact goes in the privacy policy and is sent to the Data Protection Authority. |
| **Plan for a data leak** | What to do if data leaks: who finds out, how we stop it, and how we tell the Authority and affected users. |
| **Lawyer check** | A Sri Lankan lawyer should review the privacy policy and these documents. |

---

## Still to do: before the apps go on the App Store and Google Play

### 6. "Delete my account" button

**The problem:** today only our admins can delete accounts. Apple and Google both reject apps that don't let people delete their own account.

**What to build:**
- In Account: **Delete my account** → "This permanently deletes your profile, practice history and recordings. This can't be undone." → **[Delete]**
- Delete everything: profile, sessions, recordings, conversation text, feedback and notification settings.
- If they have a subscription, stop it, or show how to cancel it (Apple and Google subscriptions are cancelled in the phone's settings).
- Google also wants a **web page** where people can ask for deletion without the app, for example `speakwithmaya.com/delete-account`.

### 7. Pay through Apple and Google in the phone apps

**The problem:** in the phone apps, Premium is paid through PayHere. Apple and Google both require their own payment systems for anything unlocked inside the app. Sri Lanka isn't on their list of countries allowed other payment options.

**What to do:**
- Use **RevenueCat** (already decided) to sell Premium and hint packs through Apple and Google in the phone apps.
- Our server gives the learner Premium when RevenueCat confirms the payment, the same way it does today for PayHere.
- Keep PayHere for the **website**. Someone who paid on the website still gets Premium in the app.
- Remove the message "Please complete your payment on our web app" from the phone apps. Apple and Google don't allow the app to send people to pay somewhere else.
- **Starter (Dialog/Mobitel daily billing) stays as it is**, as decided. Both stores may question it, so a backup plan is ready: sell Starter through Apple and Google too.
- Still to decide: whether phone app prices are higher to cover Apple's and Google's 15–30% fee.

### First app version without RevenueCat (option)

The first phone app version can go out **before** RevenueCat is ready, if the phone apps **don't sell anything**.

| Area | Website | First phone app version |
|---|---|---|
| Premium prices and "Upgrade" buttons | Shown, PayHere as today | **Hidden.** Free learners don't see Premium offers |
| "Pay on our web app" message | n/a | **Removed** |
| Hint packs | Sold with PayHere | **Hidden**; hints the learner already has still work |
| "Minutes used up" popup | "Go Premium" with price | "You've used today's minutes. See you tomorrow" |
| Plan and intro-offer popups | Shown | **Hidden** |
| Starter sign-up (Dialog/Mobitel) | As today | As today (accepted risk) |
| People who subscribed on the website | Premium | **Premium too**, same account |

**How to build it:** one switch in the app, "can this platform sell?" (yes on web, no on phones). Every price, buy button and offer checks it. When RevenueCat arrives, the switch changes to "web sells with PayHere, phones sell with RevenueCat".

**Risk:** Apple's rule says web purchases may be used in the app "provided those items are also available as in-app purchases". With no in-app purchase at all, a reviewer may reject the app because web subscribers get Premium. Many apps pass like this, but it isn't certain. If Apple rejects it, the fix is to add RevenueCat. Google is usually more relaxed about apps that only use what was bought elsewhere; check its current rule before launch.

### People who subscribe on the website don't pay again in the app

Someone who subscribes on the website gets Premium in the phone app too, on the same phone number login. Both stores allow this, as long as the app doesn't tell people to go and pay on the website.

**How it works:** our server already decides who has Premium. The app only asks the server "is this person Premium?", whatever they paid with.

1. **Record how each person pays.** Add a "provider" field to each subscription: PayHere, Apple, Google or Ideamart. Existing subscriptions are marked PayHere.
2. **Prevent paying twice.** If someone already has an active subscription from any source, hide all buy buttons (web and app) and show "Premium active until 12 Jan".
3. **Cancelling happens where they paid:**

| Paid through | Where they cancel | What the Account page shows |
|---|---|---|
| PayHere (website) | On the website, as today | **Website:** cancel button. **Phone app:** "Premium active until …", with **no link** to the website (Apple counts that as sending people to pay elsewhere). Send the "manage subscription" link by email or SMS instead; that's allowed |
| Apple (later) | iPhone Settings → Subscriptions | **App:** "Manage subscription" button that opens Apple's page. **Website:** "Manage it on your iPhone" |
| Google (later) | Play Store → Subscriptions | Same idea, with Google's page |
| Ideamart | By SMS or operator, as today | As today |

4. **Renewals keep working on the server.** PayHere renewals already update the plan, and the app sees the change. Later, RevenueCat sends Apple and Google renewals to the same place.

### 8. "Report this reply" button

**The problem:** Google requires apps with AI chat to let people report bad or offensive AI answers without leaving the app.

**What to build:** a small "Report" option on Maya's messages in the session review or feedback screen. It sends the message and the learner's reason to the existing complaints list in the admin panel.

### 9. Clear subscription wording

Before someone pays, the screen must clearly show:
- the price and how often it's charged ("LKR X per month")
- that it **renews automatically** until cancelled
- how long the introductory price lasts and what it changes to
- how to cancel
- a **Restore purchases** button (for people who reinstall the app or change phones)

### 10. Bad-word filter for leaderboard names

**The problem:** learners choose their own names, and those names show on the leaderboard to other learners. Someone could pick an offensive name.

**What to build:** block offensive words when names are set, and let admins rename or hide a user from the leaderboard.

### 11. Store forms

Both stores ask questions before the app goes live:
- **Privacy questions:** what data the app collects and why (Apple's "App Privacy" and Google's "Data safety"). The answers must match the privacy policy.
- **Age group:** based on the choice in item 3.
- **Test account:** a phone number and how to log in, written in English, for reviewers.
- **Notes for reviewers:** that calls use our AI partner (name it here; these notes are private), how payments work, and why Starter uses mobile operator billing.

### Smaller technical items

- **Android build settings:** from 15 February 2027, Google requires release builds to be optimised (smaller code, lower memory use). Turn on code shrinking in the release build.
- **Android target version:** check that the app targets the Android version Google currently requires.
- **Apple advertising ID:** turn off Firebase's use of Apple's advertising ID. We don't run ads, and this avoids the "Allow tracking?" popup.

---

## Plan

| When | What |
|---|---|
| This week | Decide: 16+ only, or parental consent? Get designs for the consent screen and the "Delete account" screen |
| This week | Check that recordings really get deleted after 7 days, and fix it if not |
| Week 2 | Build the consent screen, the privacy link and the age question (once the designs are ready) |
| Week 2 | Write the privacy policy and the data paperwork, then have a lawyer check them |
| Week 3 | Build "Delete my account" and the deletion web page |
| Weeks 3–4 | Phone notifications: reminders, streaks and offers (already planned). Offer messages only go to people who agreed to receive them |
| First phone app version | Hide all buying in the phone apps, record how each person pays, Account page shows where to manage the subscription (if launching before RevenueCat) |
| Before app launch | RevenueCat payments, "Report this reply", subscription wording, name filter, store forms, Android build settings |
| Later, when the next parts of the law start | Let people download a copy of their data and correct it themselves, and reply to data requests within one month |

---

## Decisions needed now

1. **Children:** 16 and over only, or allow 13–15 with a parent's permission?
2. **Designs:** the consent screen, the age question and the "Delete account" screen.
3. **What first:** the 7-day deletion check and the legal items, or phone notifications?
4. **First phone app version:** launch without RevenueCat (no buying in the apps), or wait until RevenueCat is ready?
5. **Phone app prices:** the same as the website, or higher to cover Apple's and Google's fee?
6. **Data Protection Officer:** someone in the company, or an outside service?

---

*This is a plain-language summary, not legal advice. A lawyer should confirm the data-law items.*
