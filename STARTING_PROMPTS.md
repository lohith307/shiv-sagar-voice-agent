# Starting Prompts — Shiv Sagar Voice Reservation Agent
## One prompt per Claude Code session (Sprint 1 through Sprint 6)

---

## Sprint 1 — Project Scaffold, Design System & Frontend Screens

```
You are building the Shiv Sagar Voice Reservation Agent — a voice-first table reservation widget for a restaurant website. This is Sprint 1 of 6 sequential Claude Code sessions.

**Before writing a single line of code, read these two files in full:**
1. `PRD_Voice_Reservation_Agent.md` — the complete product requirements document
2. `ImplementationPlan.md` — the full implementation plan with Sprint 1 scope, target file structure, and design constraints

**Also read the design reference files:**
- `stitch_markdown_frontend_ui_design/shiv_sagar_design_system.md` — colours, fonts, spacing, motion
- `stitch_markdown_frontend_ui_design/shiv_sagar_homepage_launcher/code.html`
- `stitch_markdown_frontend_ui_design/voice_agent_active_recording/code.html`
- `stitch_markdown_frontend_ui_design/voice_agent_fallback_quick_replies/code.html`
- `stitch_markdown_frontend_ui_design/voice_agent_reservation_confirmation/code.html`

**Your job in this session:** Implement Sprint 1 exactly as described in `ImplementationPlan.md`. Do not implement anything from later sprints.

**When you are done:**
1. Verify the Definition of Done from Sprint 1 in `ImplementationPlan.md` is fully met.
2. Append a Sprint 1 progress log entry to the `## Progress Log` section at the bottom of `ImplementationPlan.md` using the template provided there. Be precise about which files were created and what remains for Sprint 2.

Do not ask for clarifications — all requirements are in the files above. Start by reading them.
```

---

## Sprint 2 — Backend Core: Inventory, Reservation Store & Tool Definitions

```
You are continuing the Shiv Sagar Voice Reservation Agent project. This is Sprint 2 of 6.

**Before writing any code, read these files in full:**
1. `ImplementationPlan.md` — read the full plan AND the Sprint 1 progress log at the bottom to understand what was completed and what the current state of the codebase is
2. `PRD_Voice_Reservation_Agent.md` — focus especially on Sections 7 (conversation design), 9.5 (mock inventory), 9.6 (data model), and 16 (tool definitions)

**Then explore the existing codebase** to see exactly what Sprint 1 built before you write anything.

**Your job in this session:** Implement Sprint 2 exactly as described in `ImplementationPlan.md`. This sprint is entirely backend business logic — inventory service, reservation store, code generator, date utilities, system prompt, and the scripted test runner. No Gemini API calls yet.

Focus areas:
- The nearest-two-slots algorithm must handle ALL edge cases: 0, 1, or 2+ available slots; same-day overflow; outside operating hours
- The system prompt in `backend/prompts/systemPrompt.js` must implement every conversation rule from PRD Section 7.7 precisely
- The test runner must actually run and produce PASS/FAIL output for each scenario
- PII must never appear in any data schema (no name, phone, email fields)

**When you are done:**
1. Run `node tests/runner.js` and confirm all tests pass.
2. Append a Sprint 2 progress log entry to `ImplementationPlan.md` using the template at the bottom. Note exact test results (how many passed/failed) and any design decisions you made.

Do not implement anything from Sprints 3–6. All requirements are in the files above.
```

---

## Sprint 3 — Gemini Integration: LLM + STT + Function Calling

```
You are continuing the Shiv Sagar Voice Reservation Agent project. This is Sprint 3 of 6.

**Before writing any code, read these files in full:**
1. `ImplementationPlan.md` — read the full plan AND the progress logs from Sprints 1 and 2 at the bottom
2. `PRD_Voice_Reservation_Agent.md` — focus on Sections 9.1 (architecture), 9.2 (Phase 1 push-to-talk flow), and 16 (tool definitions)

**Then explore the existing codebase** thoroughly — especially `backend/services/`, `backend/tools/definitions.js`, `backend/prompts/systemPrompt.js` — before writing anything.

**Your job in this session:** Implement Sprint 3 exactly as described in `ImplementationPlan.md`. Wire Gemini 2.5 Flash-Lite into the backend with real audio → STT+LLM → function calling → text reply. Calendar and Sheets writes remain no-ops this sprint.

Critical requirements:
- The Gemini call must send audio + conversation history + all 5 tool definitions + the system prompt in a single call
- Handle the full multi-turn function-calling loop: model returns tool call → dispatch to service → send result back → get final reply
- Empty/low-confidence transcript → reply "Sorry, I didn't catch that" and do NOT advance state
- All tool call parameters must be validated before dispatch — never pass raw LLM output directly
- Rate limit: 5 turns per session max, 20 sessions per IP per hour

**Environment setup:**
- The `GEMINI_API_KEY` env var must be loaded from `.env` via `dotenv`
- Use the `@google/generative-ai` npm package

**When you are done:**
1. Run `tests/testGemini.js` manually with a test audio clip and confirm you get a coherent text reply.
2. Test `POST /api/turn` with both a text input and an audio file via curl or a test script.
3. Append a Sprint 3 progress log entry to `ImplementationPlan.md` using the template at the bottom. Document your Gemini model name, the exact API call structure you used, and any latency observations.

Do not implement TTS, frontend wiring, or MCP integrations — those are Sprints 4 and 5.
```

---

## Sprint 4 — Sarvam TTS + Full Frontend-Backend Integration

```
You are continuing the Shiv Sagar Voice Reservation Agent project. This is Sprint 4 of 6.

**Before writing any code, read these files in full:**
1. `ImplementationPlan.md` — read the full plan AND the progress logs from Sprints 1, 2, and 3 at the bottom
2. `PRD_Voice_Reservation_Agent.md` — focus on Section 9.2 (push-to-talk flow), Section 8.2 (W-1 through W-13 web requirements), and Section 8.3 (voice agent requirements V-1 through V-13)

**Then explore the full codebase** — especially all files in `frontend/js/` and `backend/routes/` — before making any changes.

**Your job in this session:** Implement Sprint 4 exactly as described in `ImplementationPlan.md`. This sprint connects everything: Sarvam TTS on the backend + real frontend JS wired to real API calls.

Critical requirements:
- Sarvam TTS: load API key from `SARVAM_API_KEY` env var; retry up to 3 times on failure; fall back to text-only if TTS is unavailable
- Audio returned to frontend: encode as base64 JSON field `audioBase64` in the turn response
- Frontend audio playback: decode base64 → ArrayBuffer → Web Audio API (`AudioContext.decodeAudioData`) → play
- Waveform bars during recording MUST be driven by real `AnalyserNode` frequency data, not just CSS animation
- Mic button must be disabled during audio playback to prevent overlap
- Safari compatibility: `AudioContext` requires `.resume()` after a user gesture; MediaRecorder codec fallback to `audio/mp4` on Safari
- Transcript chat: user utterance appears in a warm-gold bubble on the right; agent reply appears in a white bubble on the left — matching the design exactly
- Confirmation card springs in with the CSS transition from the design system when `reservationCode` is in the response

**When you are done:**
1. Open `frontend/index.html` in a browser and manually walk through the full booking flow from FAB click to confirmation card.
2. Test text fallback mode.
3. Test mic permission denial flow.
4. Append a Sprint 4 progress log entry to `ImplementationPlan.md`. Note any browser-specific issues found and any latency measurements (time from mic stop to audio play).

Do not implement MCP calendar/sheets or edge case hardening — that is Sprint 5.
```

---

## Sprint 5 — Google Calendar & Sheets MCP + Edge Cases + Hardening

```
You are continuing the Shiv Sagar Voice Reservation Agent project. This is Sprint 5 of 6.

**Before writing any code, read these files in full:**
1. `ImplementationPlan.md` — read the full plan AND progress logs from all previous sprints at the bottom
2. `PRD_Voice_Reservation_Agent.md` — focus on Sections 7.5 (reschedule/cancel), 9.6 (data model), 10 (all 35 edge cases), and 11 (safety/privacy)

**Then explore the full codebase** before making any changes — especially `backend/services/`, `backend/routes/turn.js`, and `tests/dialogues/`.

**Your job in this session:** Implement Sprint 5 exactly as described in `ImplementationPlan.md`. This sprint replaces the calendar/sheets no-ops with real MCP writes and implements all in-scope edge cases.

Critical requirements:
- Atomicity with compensation: calendar write fails → abort entire booking (roll back store); sheets write fails → keep booking valid, queue log retry, alert via ERROR log, do NOT tell the user the log failed
- Idempotency: test that submitting the same confirmed booking twice produces exactly 1 calendar event and 1 sheet row
- PII guard: validate that no tool call parameter contains a name, phone, or email pattern before dispatching
- Edge case EC-30 (prompt injection): validate all tool parameters against strict schema; never use raw LLM string output as a tool parameter value
- Every edge case listed in Sprint 5 scope must have a corresponding test in `tests/dialogues/`

**MCP configuration:**
- Document the exact setup steps (service account, scopes, calendar ID, sheet ID) in `docs/mcp-setup.md`
- Load calendar ID and sheet ID from env vars `GOOGLE_CALENDAR_ID` and `GOOGLE_SHEET_ID`

**When you are done:**
1. Run `node tests/runner.js` and confirm all edge case dialogues pass.
2. Manually trigger a booking and verify the Google Calendar event is created with the correct title format `Dining Hold — {Occasion} — {Code}` and the Google Sheet has a new row.
3. Manually test reschedule and cancel flows.
4. Append a Sprint 5 progress log entry to `ImplementationPlan.md`. List every edge case by ID (EC-1, EC-2, etc.) and mark it PASS/FAIL/DEFERRED.

Do not do UI polish, accessibility, or the final test sweep — that is Sprint 6.
```

---

## Sprint 6 — Polish, Accessibility, Analytics, Testing & Launch Readiness

```
You are on the final sprint of the Shiv Sagar Voice Reservation Agent project. This is Sprint 6 of 6.

**Before writing any code, read these files in full:**
1. `ImplementationPlan.md` — read the ENTIRE document including all progress logs from Sprints 1–5. This is critical — the final sprint needs to fix anything left incomplete in earlier sprints
2. `PRD_Voice_Reservation_Agent.md` — read Sections 5.3 (success metrics), 11 (safety/privacy), 12 (analytics), and 13 (Phase 1 exit criteria)

**Then audit the full codebase** before making any changes.

**Your job in this session:** Implement Sprint 6 exactly as described in `ImplementationPlan.md` AND fix any incomplete items from previous sprint logs. The goal is a launch-ready internal alpha.

Priority order:
1. Fix any blockers or incomplete items from earlier sprint logs
2. Run the full test suite — fix all failures
3. Cross-browser and mobile testing fixes (Safari audio, Edge, Firefox)
4. Accessibility pass (aria-labels, keyboard nav, aria-live for transcript)
5. Security hardening (CSP headers, parameter validation, no reservations.json over HTTP)
6. Analytics events wired end-to-end
7. Write `docs/runbook.md`
8. Final system prompt review against all 35 PRD edge cases
9. Update `ImplementationPlan.md` with final status

**Phase 1 exit criteria to verify (from PRD Section 13):**
- ≥ 85% task success on scripted test suite including noisy clips
- 100% of confirmations state date, time, and "IST"
- 0 PII leakage in test set
- Latency p50 ≤ 3.0 s (measure and log it)
- No double bookings in 10 consecutive test bookings

**When you are done:**
1. Run `node tests/runner.js` — confirm 100% pass rate. Record the number in the progress log.
2. Walk through the full flow manually in Chrome mobile viewport and Safari.
3. Append the final Sprint 6 progress log entry to `ImplementationPlan.md` with: final test results, any items deferred to Phase 2, latency measurements, and a "ready for internal alpha" sign-off statement.

This is the last session. Leave the codebase in a state where a new developer can follow `docs/runbook.md` and have the agent running within 30 minutes.
```

---

## Quick Reference — Key Files for Every Session

Before starting any sprint, always read:
| File | Why |
|---|---|
| `ImplementationPlan.md` | Full plan + all previous sprint progress logs |
| `PRD_Voice_Reservation_Agent.md` | Product requirements, edge cases, success metrics |
| `stitch_markdown_frontend_ui_design/shiv_sagar_design_system.md` | Design tokens (colours, fonts, spacing, motion) |

Design HTML references (read-only, do not modify):
| File | What it shows |
|---|---|
| `stitch_markdown_frontend_ui_design/shiv_sagar_homepage_launcher/code.html` | Homepage with floating FAB |
| `stitch_markdown_frontend_ui_design/voice_agent_active_recording/code.html` | Voice agent in recording state |
| `stitch_markdown_frontend_ui_design/voice_agent_fallback_quick_replies/code.html` | Text fallback + quick-reply chips |
| `stitch_markdown_frontend_ui_design/voice_agent_reservation_confirmation/code.html` | Reservation confirmation ticket card |

