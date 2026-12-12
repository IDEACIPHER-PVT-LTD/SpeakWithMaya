# ADR 0006: Level-Adaptive Turn-Taking (our own VAD, server-held end of turn)

## Status
Accepted (2026-12-12)

## Context
A beginner Premium learner complained on 2026-12-10: "She is interrupting while I'm talking." Her `session_diagnostics` showed that 34 of 99 turns were closed while she was still speaking. She started again 1.0 to 1.9 s after each forced end of turn, so her real mid-sentence pauses were about 1.4 to 2.3 s. Commit `d9ab247` (2026-12-02) had cut the app's silence window from 1.6 s to about 0.6 s. On top of that, the app shut the mic for 0.9 s after each turn, and the server dropped the rest of her sentence from the recording (`user_trailing_audio_dropped`).

We considered handing turn-taking to Gemini's automatic activity detection. Its end of turn is also decided by silence length (`silenceDurationMs`, default about 800 ms; see `docs/facts.md`), so it would not tell a thinking pause from the end of a sentence. It would also take timing control away from us.

## Decision
1. **Keep our own VAD.** Gemini's automatic activity detection stays disabled. Turns are driven by `activityStart` / `activityEnd`.
2. **Timing per level** (`maya-backend/src/live/turn-taking.ts`). Each learner level gets a total pause before Maya replies, a learner-silence follow-up time, and a speaking-pace instruction:
   - beginner: 2.3 s pause, 8 s follow-up
   - intermediate: 2.0 s pause, 10 s follow-up
   - upper-intermediate: 1.4 s pause, 12 s follow-up
   - advanced: 1.1 s pause, 15 s follow-up
   The level comes from `profiles.level`, falling back to the app's `dto.level`, then to intermediate.
3. **The server holds the end of the turn.** The app reports the end of a turn after a short fixed window (`CLIENT_SILENCE_MS` = 900 ms in `maya-frontend/src/services/audio/vad-gate.ts`, sent as `clientSilenceMs`). The gateway waits for the rest of the level's pause before it sends `activityEnd`. If the learner resumes in that time, the same Gemini turn continues and the app receives `turn_resumed`.
   - Older apps (no `clientSilenceMs`) are assumed to wait 640 ms and to shut the mic for 900 ms. For them a wait shorter than 900 ms is skipped, because it could never catch a resume.
4. **Resumed speech is kept.** Learner audio that arrives after their turn was saved, but before Maya speaks, is joined onto that turn and its clip is re-uploaded.
5. **Silence follow-up.** If the learner stays silent for the level's follow-up time after Maya's turn, the server sends a gentle text nudge. At most 2 in a row, and none during the greeting, wrap-up, guide, mute or a pending reply.
6. **One VAD implementation.** Web and native both use `createVadGate`, which counts silence in milliseconds rather than chunks.

## Consequences
- **Positive:** Pauses are tuned per level on the server, without an app release (we have no over-the-air updates). Beginners are no longer cut off mid-sentence. Every decision is visible in `session_diagnostics.events`: `turn_profile`, `turn_end_grace_started`, `turn_end_grace_expired`, `turn_end_cancelled_resume`, `turn_end_grace_cancelled`, `user_turn_joined`, `idle_followup_nudge`, `idle_followup_skipped`.
- **Negative:** Maya replies up to about 1.4 s later for beginners than with the app's 0.9 s window alone. Turn timing now lives in two places (app window plus server wait), so tune it only through `turn-taking.ts`.
- **Not done:** real barge-in (interrupting Maya mid-reply). Backchannel sounds ("mm-hmm") were explicitly declined.
