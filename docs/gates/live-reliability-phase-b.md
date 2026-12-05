# Gate report: Live reliability plan, Phase B (Gemini 4 Live verification)

Date: 2026-12-05. Plan: `docs/plans/live-call-reliability-plan.md`.
Method: standalone script (not the backend), production Gemini key only (no database/storage settings), SDK `@google/genai` 3.7.0 with `apiVersion: 'v1beta'`. One run per variant (n=1, so timings are indicative only).

Setup tested = our exact gateway setup: `responseModalities: AUDIO`, voice Aoede, system instruction, one tool (`show_grammar_correction`), manual VAD (`automaticActivityDetection.disabled`), `activityHandling: NO_INTERRUPTION`, input transcription `languageCodes: [en-US, si-LK]`, output transcription, context compression (16000/8000).

## Results

| Check | gemini-3.8-live | gemini-4-live | 4 + `voice` field | 4 + `voice` + `languageCode: si-LK` |
|---|---|---|---|---|
| Setup accepted, no errors | ✅ 708 ms | ✅ 1092 ms | ✅ 566 ms | ✅ 615 ms |
| Greeting time to first audio | 582 ms | 543 ms | 774 ms | 521 ms |
| Greeting transcript (Sinhala-English) | Sinhala script ✅ | Sinhala script ✅ | Sinhala script ✅ | Sinhala script ✅ |
| `turnComplete` / `generationComplete` on greeting | ✅ / ✅ | ✅ / ✅ | ✅ / ✅ | ✅ / ✅ |
| `interactionStatus` sent (fast mode) | no | no | no | no |
| Manual VAD turn (synthetic tone, not speech) | accepted, no reply, no `turnComplete` | same | same | same |
| Tool call + `SILENT` response | tool called, no error, no follow-up speech | same | same | same |

## Findings
1. **Drop-in compatible.** Every part of our setup is accepted by `gemini-4-live` and behaves the same as 3.8.
2. **Turn signals unchanged in fast mode:** `turnComplete` arrives as before; `interactionStatus` is not sent (docs say it is "always sent alongside turnComplete", not observed). Our turn logic needs no change while thinking is off.
3. **Speed:** no clear difference in this single sample (521-774 ms vs 582 ms). Google's ">3x faster" claim is not visible here; measure on real traffic (Phase C canary).
4. **Voice:** the new `voiceConfig.voice: 'Aoede'` field works; `languageCode: si-LK` is accepted with no visible transcript difference.
5. **Sinhala greeting text:** came back correctly in Sinhala script on both models in this test, so Namal's missing greeting text was not reproduced; the new `transcript_*` timeline events will show real-call frequency.
6. **Non-speech audio:** a tone turn gets no reply and no `turnComplete` on both models; our gateway's silent-turn/turn-timeout handling covers this already.
7. **Tool replies:** with `SILENT` scheduling Maya did not speak after the tool call on either model in this test prompt; existing behaviour, unchanged by 4.

## Recommendation
Go for Phase C: switchable model with automatic 3.8 fallback, Aoede via the existing `prebuiltVoiceConfig` (works on both), no thinking, canary at 10%.

Raw results: session scratchpad `gemini4-verify-results.json` (not kept in the repo).
