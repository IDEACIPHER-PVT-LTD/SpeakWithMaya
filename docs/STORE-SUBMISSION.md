# SpeakwithMaya — App Store & Google Play Submission Guide

## 1. Build Production Store Binaries (`.aab` & `.ipa`)

Run from `maya-frontend/`:

```bash
# Google Play Store (.aab with EAS-managed upload keystore)
npx eas-cli build --platform android --profile production

# Apple App Store (.ipa for TestFlight & App Store Connect)
npx eas-cli build --platform ios --profile production
```

> **Note:** Increment `expo.ios.buildNumber` and `expo.android.versionCode` in `maya-frontend/app.json` for every subsequent upload.

---

## 2. Store Listing Copy (Copy-Paste Ready)

- **App Name:** `SpeakwithMaya`
- **Subtitle (iOS, max 30 chars):** `AI English Speaking Coach`
- **Short Description (Google Play, max 80 chars):** `Practice spoken English in real-time voice conversations with Maya, your AI coach.`
- **Full Description:**
  > SpeakwithMaya is your personal AI English speaking coach designed to help you speak English fluently and confidently in real-life situations.
  >
  > **Key Features:**
  > - **Real-Time Voice Conversations:** Practice natural spoken English anytime with instant voice responses from Maya.
  > - **Interactive Roleplays:** Master everyday scenarios—ordering at a café, job interviews, hotel check-ins, travel, and workplace conversations.
  > - **Bilingual Coaching Support:** Optional Sinhala or Tamil explanations when you need extra clarity, or full English immersion.
  > - **Smart Grammar & Pronunciation Feedback:** Get clear, actionable corrections and natural phrasing suggestions after each session.
  > - **Daily Goals, Streaks & XP:** Stay consistent with structured milestones and personalized practice tracking.
- **Support URL:** `https://speakwithmaya.com`
- **Privacy Policy URL:** `https://speakwithmaya.com/privacy`
- **Support Email:** `speakwithmaya.com@gmail.com`

---

## 3. Reviewer Login / App Access (OTP Bypass)

Both **App Store Connect → App Review Information** and **Google Play Console → App Content → App Access** require a working login without needing a Sri Lankan SMS OTP:

1. Open **Admin → Users / Test Accounts** in the SpeakwithMaya admin dashboard and create/verify a reviewer test account (for example, `077xxxxxxx`).
2. Paste these instructions into the reviewer notes:
   > **Sign-In Instructions (No SMS OTP Required):**
   > 1. Tap **Sign In** and enter the reviewer test phone number: `<INSERT_TEST_PHONE_NUMBER>`.
   > 2. Tap **Continue** — this dedicated reviewer test account bypasses SMS OTP verification and signs directly into the dashboard.
   > 3. From the dashboard, tap **Start Speaking** or open the **Roleplays** tab to test a live voice coaching session (microphone permission required).
   > 4. Account deletion can be tested under **Account → Delete Account**.

---

## 4. App Privacy (Apple) & Data Safety (Google Play)

Declare the following data types (all encrypted in transit via TLS/HTTPS):

| Data Type | Purpose | Linked to User | Used for Ad Tracking |
| --- | --- | --- | --- |
| **Phone Number** | Account authentication (OTP) | Yes | No |
| **Name & Email** *(optional)* | Profile & support | Yes | No |
| **Audio / Voice** | Real-time AI speaking coaching (App Functionality) | Yes | No |
| **Usage / App Activity** (`@react-native-firebase/analytics`) | Analytics & app improvement | Yes | No |
| **Crash Logs & Diagnostics** (`@react-native-firebase/crashlytics`) | App stability | No / Diagnostics | No |
| **Device Push Token** (`@react-native-firebase/messaging`) | Optional practice reminders | Yes | No |

- **Data Sold to Third Parties:** `No`
- **Third-Party Advertising / Tracking (ATT):** `No` (no App Tracking Transparency prompt required)
- **Account Deletion Supported In-App:** `Yes` (**Account → Delete Account**, backed by `DELETE /v1/auth/me`)

---

## 5. Required Store Visual Assets

- **Google Play Console:**
  - App Icon: `512 × 512` PNG (can export from `maya-frontend/assets/images/icon.png`)
  - Feature Graphic: `1024 × 500` PNG/JPG
  - Phone Screenshots: minimum 2 (`16:9` or `9:16`, e.g., `1080 × 1920`) covering Home Dashboard, Interactive Roleplays, Live Call, and Feedback.
- **Apple App Store Connect:**
  - `1024 × 1024` PNG App Icon (`maya-frontend/assets/images/icon.png`, no alpha transparency)
  - iPhone 6.9" / 6.7" Screenshots (3–6 screens)
  - *(Tablet is disabled via `supportsTablet: false`, so iPad screenshots are not required.)*
