# Gemini Live 1 Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task (inline, per the user's global instructions). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move live calls from `gemini-3.8-live` / `gemini-4-live` to the GA model `gemini-live-1` safely, through the existing canary rollout, with automatic fallback.

**Architecture:** Stay on the existing WebSocket `BidiGenerateContent` transport, held server-side by the NestJS gateway (`EXPO_PUBLIC_USE_SERVER_LIVE=true` in production). Google's migration step 1 is "Replace your model string with `gemini-live-1`. Your existing WebSocket code ... keep working." The new Live Interactions API (WebRTC, `v1beta` "may change") is **not** adopted in this plan. It would be a rewrite of the gateway and the app's audio path, and it brings nothing Maya needs now (no 15-minute limit matters with our compression; turn-based calls, manual VAD).

**Tech Stack:** NestJS gateway (`maya-backend/src/live/`), `@google/genai` 3.7.0 (backend), Vitest, the fake Live upstream (`LIVE_FAKE_UPSTREAM=1`).

**Spec:** `docs/facts.md` → section "Gemini Live 1 (verified 2026-12-20)". Earlier pattern: `docs/gates/live-reliability-phase-b.md` (the Gemini 4 Live verification) and `docs/plans/live-call-reliability-plan.md` Phase C (canary).

## Global Constraints

- Model string: `gemini-live-1` (exact). API version for it: `v1beta` (every doc example; no page mentions `v1alpha`).
- Thinking stays off (omit `thinkingConfig`) so the `turnComplete` lifecycle is unchanged.
- Only `role: 'user'` turns may be sent through `sendClientContent` (`role: "model"` turns are rejected on gemini-live-1 BidiGenerateContent).
- Budget: Profile B ≤ LKR 1.50 per session minute. Paid rates are identical to 4 Live / 3.8 Live (audio in $3.00/1M, audio out $12.00/1M), so the cost formula needs no change.
- Cost-safe testing: real Gemini calls need the user's explicit OK first. Unit tests use mocks/fake upstream only. Do not run Playwright.
- Phase gates: stop after each gate report (`docs/gates/gemini-live-1-phase-*.md`) and wait for explicit approval.
- Production env (`GEMINI_LIVE_*` on the VM) is changed by the user, not by code defaults alone.

## Review Focus

1. **gemini-live-1 Tier 1 rate limit is RPD 5,000 / RPM 150** (4 Live has none set). A 429 at connect must fall back to the stable model, not end the call. Test added in Task 2.
2. **Canary connect error after the socket opened** (error arrives via `onerror`/`onclose`, not a thrown `connect`). Existing quiet-attempt logic must still not end the learner's call. Test added in Task 2.
3. **Admin "Proactive Audio" switch on** (gateway picks the `v1alpha` client). gemini-live-1 must still connect on `v1beta`. Test added in Task 3.
4. **Learner silent for over 120 s** under manual VAD (inactivity close 1008 on BidiGenerateContent). Expect the same behaviour as 4 Live today. Checked live in Task 1, check 9.
5. **Reconnect of the same session** must keep the same model (hash of session id). An existing test covers this; Task 2 keeps it passing with the new defaults.

---

### Task 1: Phase A verification on the real API (gate)

Same method as `docs/gates/live-reliability-phase-b.md`: a standalone script, not the backend, n=1 per variant.

**Files:**
- Create: `maya-backend/scripts/verify-live-model.mjs` (takes `--model`, `--api-version`; prints one JSON result per check)
- Create: `docs/gates/gemini-live-1-phase-a.md`

**Interfaces:**
- Produces: the gate report. Tasks 2 to 4 start only after the user approves it.

- [ ] **Step 1: Write the script** with our exact gateway setup, copied from `live.gateway.ts` around `liveConfig`: `responseModalities: AUDIO`, `prebuiltVoiceConfig.voiceName: 'Aoede'`, a short system instruction, the real `toolsDeclaration`, `automaticActivityDetection.disabled: true`, `activityHandling: NO_INTERRUPTION`, `inputAudioTranscription.languageCodes: ['en-US','si-LK']`, `outputAudioTranscription: {}`, `contextWindowCompression` 16000/8000. It reads `GEMINI_API_KEY` from env and never prints it.
- [ ] **Step 2: Ask the user for approval to spend real API calls** (about 4 short sessions, a few US cents). Do not run before approval.
- [ ] **Step 3: Run the variants** `gemini-4-live`/v1beta (baseline), `gemini-live-1`/v1beta, `gemini-live-1`/v1alpha + `proactivity.proactiveAudio: true`.
- [ ] **Step 4: Record each check in the gate report:**
  1. setup accepted (no error) and setup time
  2. greeting time to first audio
  3. greeting transcript in Sinhala script
  4. `turnComplete` / `generationComplete` / `interactionStatus` on greeting
  5. manual VAD turn (`activityStart` … `activityEnd`) accepted
  6. `NO_INTERRUPTION` accepted
  7. `languageCodes` accepted
  8. tool call plus `sendToolResponse` with `scheduling: SILENT` (no error)
  9. one variant left idle for 130 s: close code and reason
  10. `usageMetadata` fields, including whether `cachedContentTokenCount` appears
- [ ] **Step 5: Write the recommendation** (go / no-go for the canary, and whether gemini-live-1 must avoid `v1alpha`). Commit the script and the report:

```bash
git add maya-backend/scripts/verify-live-model.mjs docs/gates/gemini-live-1-phase-a.md
git commit -m "docs(live): Gemini Live 1 Phase A verification"
```

- [ ] **Step 6: STOP for user approval of Phase A.**

### Task 2: Model registry defaults and one source of truth

**Files:**
- Modify: `maya-backend/src/live/live-models.ts` (defaults and doc comment)
- Modify: `maya-backend/src/live/live.gateway.ts:300` (`this.liveModel = process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live'` → `stableLiveModel()`)
- Modify: `maya-backend/src/sessions/sessions.service.ts:526` (same change, direct-connection token path)
- Test: `maya-backend/src/live/live-models.spec.ts`

**Interfaces:**
- Produces: `DEFAULT_CANARY_LIVE_MODEL = 'gemini-live-1'`. `DEFAULT_STABLE_LIVE_MODEL` stays `'gemini-3.8-live'` unless the user answers open question 1 otherwise. `stableLiveModel(env?)` is the only place a default stable model string lives.

- [ ] **Step 1: Write the failing tests** in `live-models.spec.ts`:

```ts
it('defaults the canary to gemini-live-1', () => {
  expect(chooseLiveModel('s', undefined, { GEMINI_LIVE_CANARY_PERCENT: '100' }))
    .toEqual({ model: 'gemini-live-1', fallbackModel: 'gemini-3.8-live', reason: 'canary_percent' });
});
it('falls back to the stable model when the gemini-live-1 connect is rejected with 429', async () => { /* gateway with connectLive mocked: first call rejects new Error('429 RESOURCE_EXHAUSTED'); expect second call model === stable, timeline has model_fallback, client never receives type:error */ });
it('a canary onerror before connect resolves does not send an error to the app', async () => { /* connectLive mock fires callbacks.onerror then rejects; expect no {type:'error'} to client and model_active = stable */ });
```

Keep the existing tests passing. Update `ENV` only where they rely on the old canary default.
- [ ] **Step 2: Run** `cd maya-backend && npx vitest run src/live/live-models.spec.ts`. Expected: the new tests fail (the canary is still `gemini-4-live`).
- [ ] **Step 3: Implement** the default change and replace both hard-coded `'gemini-3.8-live'` fallbacks with `stableLiveModel()`. Update the `thinkingConfig omitted` comments to name gemini-live-1 too.
- [ ] **Step 4: Run** `npx vitest run src/live` and `npx tsc --noEmit`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(live): canary defaults to gemini-live-1, one stable-model default`.

### Task 3: gemini-live-1 always connects on v1beta

Only needed if Phase A shows `v1alpha` rejects gemini-live-1 or behaves differently. If Phase A shows no difference, still do it, because the docs only cover `v1beta`.

**Files:**
- Modify: `maya-backend/src/live/live-models.ts` (add helper)
- Modify: `maya-backend/src/live/live.gateway.ts` (around line 2174: pick the client per attempt, not once)
- Test: `maya-backend/src/live/live-models.spec.ts`

**Interfaces:**
- Produces: `liveApiVersionFor(model: string, proactiveAudio: boolean): 'v1alpha' | 'v1beta'`. It returns `'v1beta'` for any model starting with `gemini-live-`, otherwise `proactiveAudio ? 'v1alpha' : 'v1beta'` (today's behaviour).

- [ ] **Step 1: Failing tests:** `liveApiVersionFor('gemini-live-1', true) === 'v1beta'`, `liveApiVersionFor('gemini-4-live', true) === 'v1alpha'`, `liveApiVersionFor('gemini-4-live', false) === 'v1beta'`. Also a gateway test: with `proactiveAudioEnabled` on and canary 100%, the first `connect` goes through the v1beta client and the fallback through v1alpha.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** `connectLive(params)` picks `this.ai` or `this.aiAlpha` from `liveApiVersionFor(params.model, state.proactiveAudio)`.
- [ ] **Step 4: Run** `npx vitest run src/live` and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(live): gemini-live-1 always uses v1beta`.

### Task 4: Real model name in the app and the admin page

**Files:**
- Modify: `maya-frontend/src/hooks/useLiveCall.ts:2102` (hard-coded `model: 'gemini-3.8-live'` in the session payload)
- Modify: `maya-frontend/src/app/admin/usage.tsx:1046` (model filter list)
- Test: the matching frontend specs (find them with `grep -rl "gemini-3.8-live" maya-frontend/src --include=*.test.*`)

- [ ] **Step 1: Check** whether the backend overwrites `model` from the gateway's `state.liveModel` when it saves the session. If it does, delete the client field. If not, the gateway sends `model` in its `ready` message and the hook stores and sends that. Write the failing test for whichever path applies.
- [ ] **Step 2: Admin filter:** check how `selectedModel` matches session rows. The list becomes `['All Models', 'gemini-live-1', 'gemini-4-live', 'gemini-3.8-live']` (`'GPT-4o'` removed only if no row can match it). Test: picking `gemini-live-1` shows only those sessions.
- [ ] **Step 3: Run** `cd maya-frontend && npx jest <specs>` and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 4: Commit** `fix(admin): show the real live model per session`.

Then open the PR to `development` with Tasks 2 to 4.

### Task 5: Canary rollout (production env, user-run) and Phase B gate

**Files:**
- Create: `docs/gates/gemini-live-1-phase-b.md`

- [ ] **Step 1: Rate-limit check before any traffic.** The user confirms the project's paid tier at https://aistudio.google.com/rate-limit and compares RPD (5,000 on Tier 1) and concurrency (100 on Tier 1) with peak daily calls and peak concurrent calls from the admin usage page. Record the numbers in the gate report.
- [ ] **Step 2: Testers only.** The user sets `GEMINI_LIVE_CANARY_MODEL=gemini-live-1`, `GEMINI_LIVE_CANARY_PERCENT=0`, `GEMINI_LIVE_CANARY_USER_IDS=<tester ids>`. Testers make about 5 real calls each, in Sinhala and English modes, covering a tool correction and the wrap-up.
- [ ] **Step 3: 10%, then 50%, then 100%,** each after at least a day with no rise in `model_fallback`, `gemini_error`, empty turns or latency in the session timelines (the admin session timeline shows the `model_active` event).
- [ ] **Step 4: Promote.** Set `GEMINI_LIVE_MODEL=gemini-live-1` and `GEMINI_LIVE_CANARY_MODEL=gemini-live-1`, so the canary equals the stable model and the chooser returns `stable`. Keep `gemini-4-live` as the documented manual rollback.
- [ ] **Step 5: Write the gate report** (numbers per stage, cost per minute from the usage ledger compared with LKR 1.50) and **STOP for approval.**

## Out of scope

- Live Interactions API / WebRTC, `gemini-live-duplex-1`, thinking levels, new voices, `customVocabulary`, session resumption. Each can be a later plan once gemini-live-1 is stable.
- The direct-browser path (`maya-frontend/src/services/gemini/LiveTransport.ts`, off in production). It keeps its own default; only the backend token mint follows `stableLiveModel()` (Task 2).
- SDK upgrade (backend 3.7.0 → 3.12.0). Not needed for BidiGenerateContent. Only do it if Phase A fails on 3.7.0.

## Open questions for the user

1. Production today: is the stable model still `gemini-3.8-live`, or was `gemini-4-live` already promoted? That decides the fallback default in Task 2.
2. Which paid tier is the Gemini project on? Tier 1's 5,000 requests a day could cap calls.
3. OK to spend a few cents of real API calls for Phase A (Task 1, Step 2)?
