# Live call reliability plan (Gemini 4 Live, VAD, transcripts, app stability)

Status: **proposal, awaiting approval**. Verified facts: `docs/facts.md` → "Gemini 4 Live (verified 2026-12-05)".
Supersedes `docs/plans/gemini-4-live-migration.md`.

Goal: a call never gets stuck, never loses Maya's or the learner's words, degrades gracefully on bad networks, and every failure is visible in the admin session timeline, while moving to Gemini 4 Live without changing how calls feel.

---

## 0. Answers to the open questions

**Is `turnComplete` removed in Gemini 4?** No. It is not deprecated.
- Fast mode (no `thinkingLevel`, or `MINIMAL`): `turnComplete: true` is still the documented "Maya is done, the learner may speak" signal. Same as 3.8.
- Thinking mode (`LOW`/`MEDIUM`/`HIGH`): Maya can speak several pieces per answer. Each ends with `turnComplete: true` and `interactionStatus: IN_PROGRESS`. Only `interactionStatus: IDLE` means fully done.
- `generationComplete`: Gemini finished *generating* (comes before `turnComplete` when audio streams in real time). Useful for UI, not for unlocking the mic.
- `waitingForInput`: exists in the API reference ("waiting for more input from the user"), but no guide says to use it. Log it only.

**Is our manual VAD OK?** Yes. Manual VAD (`activityStart`/`activityEnd`) is supported on 4 Live and documented with rules we already meet:

| Google's manual-VAD rule | Ours |
|---|---|
| End-of-speech silence ≥ 500 ms | 600 ms (`HANGOVER_CHUNKS = 6`) ✅ |
| Include audio before speech start (server adds none) | ~300 ms pre-roll ✅ |
| Don't send `audioStreamEnd` in manual mode | not sent ✅ |
| Send small chunks (20-100 ms) | ~100 ms ✅ (upper end) |

Google also documents a **hybrid** mode: server VAD on, and the client sends `audioStreamEnd` when it detects silence ("robust speech start detection" + "low-latency response finalization"). It is worth an A/B test (Phase 4), not a switch now, because our echo gate and noise filtering are built around manual VAD.
"Upgraded telephony VAD" in 4 Live is for 8 kHz phone audio only, so it doesn't apply to us (16 kHz).

**Live Transcribe** (`gemini-3.5-transcribe-live`) is a separate speech-to-text model. Its language table has **no Sinhala**, it is documented for input (mic) audio only, and it costs extra. It does not fix the missing Sinhala greeting text. Not recommended now.

---

## 1. Current state (done in this session, not deployed unless stated)

| Item | State |
|---|---|
| ADPCM low-bandwidth audio (native) | **Deployed** |
| `@google/genai` 2.25.0 → 3.7.0, `apiVersion: 'v1beta'` pinned on all 6 clients | Done, 203/203 backend tests pass, not deployed |
| Stuck-"speaking" fix (player restart deadline + progress-based watchdog) | Done in app, not committed |
| Session-timeline diagnostics (`app_*`, `transcript_*` events) | Done (app + backend), not deployed |
| Call-screen re-render fixes, file-based audio tracks, TTS on native, analyzing/streak animations | Done in app, not committed |

---

## 2. Plan

Each phase ends with a gate report in `docs/gates/` and your approval.

### Phase A: Ship what is done (1 day)
1. Backend: SDK 3.7.0 + diagnostics + transcript provenance → deploy (still on `gemini-3.8-live`).
2. App: commit the call fixes; build a release APK; internal test on 2 Android phones (good Wi-Fi + 3G/weak 4G).
3. Watch the admin timeline for a few days: `app_speaking_watchdog_recovered`, `app_playlist_restart_failed`, `app_js_stall`, `transcript_missing_from_gemini`, `transcript_all_stripped`.

**Gate A:** no stuck calls in test; diagnostics visible for real sessions.

### Phase B: Verify Gemini 4 Live before switching (½-1 day, no production impact)
Standalone script, **separate non-production API key**, never the backend `.env`:
1. Our exact setup on `gemini-4-live`: manual VAD, `NO_INTERRUPTION`, input transcription `en-US`/`si-LK`, compression, tools with `SILENT` replies. Confirm setup is accepted.
2. Time to first audio vs 3.8 (Google claims >3x faster).
3. Sinhala/mixed greeting: speech quality and output-transcript script, with and without `speechConfig.languageCode`.
4. Voice "Aoede" via `prebuiltVoiceConfig` and the new `voiceConfig.voice` field (same voice).
5. Whether `interactionStatus` is sent in fast mode.

**Gate B:** results table; go/no-go per item.

### Phase C: Gemini 4 Live, same behaviour, safe switch (2 days)
1. **Model profiles** (one table): per model, `supportsThinkingLevel`, `supportsContextUpdate`, `voiceField`, `tools mode`.
2. **Config**: `GEMINI_LIVE_MODEL`, `GEMINI_LIVE_4_ROLLOUT_PERCENT` (per session), admin per-user override for testing.
3. **Automatic fallback**: if 4 Live setup fails (or `goAway`/errors in the first seconds), reconnect the same session on 3.8; log `model_fallback`.
4. Keep voice **Aoede**, fast mode, `SILENT` tool replies: identical behaviour.
5. Record the model per session; admin dashboard compares 3.8 vs 4: latency, stuck/recovered events, transcript events, cost/min (must stay ≤ LKR 1.50/min).
6. Tests: profile selection, rollout %, fallback (fake upstream).

**Gate C:** 10% canary for 2-3 days, metrics equal or better than 3.8.

### Phase D: Gemini 4 features, each behind its own flag (3-5 days)
1. **`interactionStatus` handling** (required before thinking): `turnComplete` + `IN_PROGRESS` = intermediate turn; keep audio/text flowing, but don't finalise the turn, unlock the mic, save the recording or stop watchdogs until `IDLE`. New `turn_progress` message to the app; old app builds keep working.
2. **Thinking** (`thinkingLevel`), per call type, default `MINIMAL`. With thinking on: all tools `NON_BLOCKING`, no response scheduling (`SILENT` would error). Candidate uses: roadmap level evaluation, mission reports. Not for normal chat (adds latency and output-priced tokens).
3. **`sendContextUpdate`** (needs SDK ≥ 2.31, now 3.7): change Maya's instructions/tools mid-call without a spoken turn, e.g. practice-task changes and curriculum pacing. Keep the current text cues as the 3.8 fallback.
4. **Voice**: new `voiceConfig.voice` field on 4 with Aoede; `speechConfig.languageCode` only if Phase B shows better Sinhala.
5. **Transcription extras**: `customVocabulary` (learner names, app terms, Sinhala-English words) for input transcription; log `waitingForInput`.
6. Not needed: proactive video, telephony VAD, voice replication, affective dialog (unsupported on 4).

**Gate D:** each flag tested on canary; budget check.

### Phase E: Transcript reliability (Sinhala) (2-3 days)
1. Use Phase A diagnostics to measure how often greeting text is missing vs stripped by our filter.
2. If stripped: transliterate wrong-script Sinhala (Tamil/Malayalam script) instead of deleting it, or keep the Latin words.
3. If missing from Gemini: fall back to showing the greeting text we asked Maya to say (greeting prompt) or a short "Maya is greeting you" line, so the screen is never blank.
4. Test greeting prompt variants that produce reliable transcripts.

### Phase F: App stability hardening (3-4 days)
1. Move subtitles and the call timer into their own components (no full-screen re-renders).
2. Investigate the 1-2 s freezes at call start (`[StartTiming]` logs).
3. Release-build performance pass on a low-end Android phone.
4. Fix the anonymous-session billing fallback (needs your product decision).

### Phase G: Network resilience (later, separate approval)
LiveKit/WebRTC proof of concept (1-2 days) → decide on full migration. Gives Opus, packet-loss concealment, echo cancellation (real barge-in), no JS audio work.

---

## 3. Rollout and monitoring
- Every phase: canary first, admin timeline + dashboard checks, then 50% → 100%.
- Keep `gemini-3.8-live` fallback until Google announces its shutdown date.
- Alert-worthy events: `model_fallback`, `app_speaking_watchdog_recovered`, `app_playlist_restart_failed`, `transcript_missing_from_gemini` rate, cost/min > LKR 1.50.

## 4. Decisions needed
1. Thinking: only for evaluations/reports, or nowhere for now?
2. A separate, non-production Gemini API key for Phase B tests.
3. Anonymous calls: allowed (intro before sign-up) or not?
4. Approve Phase A deploy (backend) and frontend commit.
