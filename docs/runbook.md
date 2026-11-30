# Shiv Sagar Voice Reservation Agent — Production Runbook

This operational runbook provides instructions for hosting, configuring, managing, and troubleshooting the **Shiv Sagar Voice Reservation Agent** in production, serverless, and pilot environments.

---

## 1. System Overview & Architecture

The Shiv Sagar Voice Reservation Agent is a voice-first table reservation assistant designed to run on the Shiv Sagar restaurant website and mobile browsers.

```
[Diner Browser (Mobile/Desktop)]
           │ (Push-to-Talk WebM/Opus, AAC, or Text)
           ▼
[Vercel Edge CDN (public/)] ──(Static UI: index.html, voice-agent.html)
           │
           │ (Dynamic API Traffic: /api/*)
           ▼
[Vercel Serverless Function (api/index.js -> Express App)]
     ├── Rate Limiter & Pre-log PII Redactor
     ├── Session Manager (30-min inactivity TTL)
     ├── Gemini 2.5 Flash-Lite (STT, Dialogue Reasoning, Function Calling)
     ├── Sarvam AI (Indian English TTS Audio Streaming)
     ├── Inventory Service (Slot computation & nearest alternatives)
     ├── Reservation Store (Atomic JSON store with /tmp write fallback)
     └── MCP Integrations:
           ├── Google Calendar MCP (90-min tentative hold)
           └── Google Sheets MCP ("Daily Reservation Log" spreadsheet)
```

---

## 2. Live Deployments & Endpoints

| Environment | Resource | URL |
|---|---|---|
| **Production** | Shiv Sagar Homepage | [https://shiv-sagar-voice-agent-tau.vercel.app/](https://shiv-sagar-voice-agent-tau.vercel.app/) |
| **Production** | Voice Concierge Modal | [https://shiv-sagar-voice-agent-tau.vercel.app/voice-agent.html](https://shiv-sagar-voice-agent-tau.vercel.app/voice-agent.html) |
| **Production** | Health Status Check | [https://shiv-sagar-voice-agent-tau.vercel.app/api/health](https://shiv-sagar-voice-agent-tau.vercel.app/api/health) |
| **Source Control** | GitHub Repository | [https://github.com/lohith307/shiv-sagar-voice-agent](https://github.com/lohith307/shiv-sagar-voice-agent) |

---

## 3. Local Setup & Verification

### Prerequisites
- Node.js `v18.0.0` or higher (verified on Node `v20.18.0`)
- npm `v9+`
- Valid `.env` configuration (see Section 5)

### Quick Start
```bash
# 1. Clone repository & install dependencies
git clone https://github.com/lohith307/shiv-sagar-voice-agent.git
cd shiv-sagar-voice-agent
npm install

# 2. Configure environment
cp .env.example .env
# Edit .env with your API keys (Gemini, Sarvam, Google credentials)

# 3. Run automated verification suite (all 5 suites, 86 tests)
npm test

# 4. Start local development server
npm start
```
The server starts at `http://localhost:3001`.
- **Homepage with Saffron FAB**: `http://localhost:3001/index.html`
- **Voice Agent Screen**: `http://localhost:3001/voice-agent.html`
- **Health Check**: `http://localhost:3001/api/health`

---

## 4. Deployment on Vercel

The application is deployed on **Vercel** as a hybrid serverless application combining native Edge CDN static asset delivery and Node.js Serverless Functions.

### Architecture Highlights on Vercel
- **Edge CDN Serving (`public/`)**: All static assets (`index.html`, `voice-agent.html`, `css/`, `js/`) reside in the root `public/` directory. Vercel serves these via global Edge CDN with 0ms cold-start latency.
- **Serverless API Function (`api/index.js`)**: All dynamic endpoints matching `/api/(.*)` route to `api/index.js` which wraps the Express backend.
- **Function Timeout (`maxDuration: 60`)**: In `vercel.json`, `maxDuration` is set to 60 seconds to ensure long-running voice/audio processing and external MCP tool chains never get prematurely terminated.
- **Ephemeral Storage & `/tmp`**:
  - The Vercel runtime filesystem is read-only except `/tmp`.
  - `backend/services/reservationStore.js` automatically detects `process.env.VERCEL` and redirects file operations to `/tmp/reservations.json` (seeded from `backend/data/reservations.json`), with in-memory fallback if disk writes fail.
  - Google Calendar and Google Sheets MCP provide permanent persistence across container recycles.
- **Module Resolution Protection**:
  - Production utilities (such as `backend/utils/audioHelper.js`) reside inside `backend/` rather than `tests/`, ensuring `.vercelignore` does not exclude modules required during serverless runtime execution.

### `vercel.json` Specification
```json
{
  "version": 2,
  "rewrites": [
    { "source": "/api/(.*)", "destination": "/api/index.js" }
  ],
  "functions": {
    "api/index.js": {
      "maxDuration": 60
    }
  }
}
```

### Deploying via Vercel CLI
```bash
# Preview deployment
npx vercel

# Production deployment
npx vercel --prod
```

### Deploying via GitHub Git Integration
1. Push changes to the `main` branch: `git push origin main`.
2. Vercel automatically detects the push and deploys the commit to production.
3. Configure the following environment variables in the **Vercel Project Settings → Environment Variables**:
   - `GEMINI_API_KEY`: Google AI Studio API key (`AIzaSy...`)
   - `SARVAM_API_KEY`: Sarvam AI API key
   - `SARVAM_VOICE`: `kavya`
   - `GOOGLE_SHEET_ID`: Target Google Sheet ID
   - `GOOGLE_CALENDAR_ID`: Target Google Calendar ID

---

## 5. Environment Variables Reference

| Variable | Required | Description | Example / Default |
|---|---|---|---|
| `PORT` | Optional | HTTP listening port (local) | `3001` |
| `NODE_ENV` | Optional | Runtime environment | `production` / `development` |
| `GEMINI_API_KEY` | Recommended | Google Gemini 2.5 API key for STT & LLM | `AIzaSy...` (Falls back to offline simulator if missing) |
| `GEMINI_MODEL` | Optional | Gemini model name | `gemini-2.5-flash-lite` |
| `SARVAM_API_KEY` | Recommended | Sarvam AI API key for TTS voice synthesis | `your_sarvam_key` (Falls back to local audio synthesis if missing) |
| `SARVAM_VOICE` | Optional | Sarvam TTS speaker profile | `kavya` |
| `GOOGLE_APPLICATION_CREDENTIALS` | Optional | Path to Google Service Account JSON | `./secrets/service-account.json` |
| `GOOGLE_CALENDAR_ID` | Optional | Target Google Calendar ID for dining holds | `xyz@group.calendar.google.com` |
| `GOOGLE_SHEET_ID` | Optional | Target Google Sheet ID for Daily Reservation Log | `1A2B3C...` |
| `GOOGLE_SHEET_TAB_NAME` | Optional | Sheet tab name for reservation records | `Daily Reservation Log` |
| `CALENDAR_HOLD_DURATION_MINUTES` | Optional | Tentative hold duration in minutes | `90` |
| `CORS_ORIGINS` | Optional | Allowed CORS origins (comma-separated) | `https://shiv-sagar-voice-agent-tau.vercel.app,http://localhost:3001` |

---

## 6. MCP Server Configuration & Google Setup

Refer to `docs/mcp-setup.md` for complete step-by-step service account creation and permission delegation.

### Google Calendar Hold Specification
- **Title**: `Dining Hold — {Occasion} — {Code}`
- **Status**: Tentative
- **Duration**: 90 minutes (IST UTC+05:30)
- **PII Policy**: Zero diner PII in title or description.

### Daily Reservation Log Sheet Specification
- **Columns**: `Code | Occasion | Date | Slot (IST) | Status | Created / Updated | Calendar Event ID`
- **Statuses**: `HELD`, `RESCHEDULED`, `CANCELLED`
- **Append-only rule**: Rows are **never deleted**. Cancellations update the status column to `CANCELLED`.

---

## 7. Silence Watchdog & User Inactivity Handling

The voice agent features a progressive three-tier silence watchdog designed to guide hesitant or interrupted diners without abrupt session terminations:

1. **Tier 1 (6 seconds of silence)**:
   - Concierge prompts: *"Sorry, I didn't catch that — could you say that again?"*
   - Microphone remains armed and active for diner input.
2. **Tier 2 (12 seconds of silence)**:
   - Concierge prompts: *"Are you still there? Take your time."*
   - Encourages diner to take their time while keeping reservation context alive.
3. **Tier 3 (18 seconds of silence — Session End)**:
   - Concierge announces: *"Session ended due to inactivity. Tap the mic to start over."*
   - Audio recording is stopped.
   - **Important Safeguard**: The client sets an internal `_silenceTimedOut` flag and enforces a minimum audio blob size check (`size < 200` bytes). This prevents the browser `MediaRecorder.onstop` event from flushing trailing empty audio to `/api/turn`, eliminating spurious *"Sorry, I ran into a connection problem"* error messages.

---

## 8. Front-of-House Restaurant Operations

### Hostess / Door Check-in Procedure
1. When diners arrive at Shiv Sagar, ask: *"May I have your table reservation code?"*
2. The diner presents their code (e.g. `TABLE-B99` or shows their digital ticket card).
3. The hostess looks up `TABLE-B99` in:
   - The **Daily Reservation Log** Google Sheet, or
   - The **Google Calendar** on the hostess tablet.
4. Verify the date, slot time (IST), and occasion (e.g. *Outdoor/Patio*, *Special Occasion/Anniversary*).
5. Escort the guests to their table.

### 15-Minute Hold Policy
- Tables are held for **15 minutes** past the reservation slot (e.g., an 8:00 PM IST booking is held until 8:15 PM IST).
- If the party arrives within 15 minutes, their table is honored.
- If more than 15 minutes past slot time, the table may be released to walk-in diners at the hostess's discretion.

### Handling "Code Not Found" at the Door
If a diner presents a code that is not listed in the Daily Reservation Log:
1. Double-check for common visual confusions: Shiv Sagar codes **never** contain ambiguous characters (`0`, `O`, `1`, `I`). All codes follow `TABLE-[A-HJ-NP-Z2-9]{3}`.
2. Search the Google Calendar for the occasion or approximate time.
3. If still not found, verify if the booking was made under another date or if the session was not finalized.
4. Seat the guests promptly via the walk-in waitlist as per Shiv Sagar hospitality standards.

---

## 9. Security & Privacy Hardening

1. **Zero Diner PII Storage**:
   - The system **never asks for, accepts, stores, or logs** customer names, phone numbers, or email addresses.
   - Any volunteered PII is automatically scrubbed by `backend/middleware/piiRedact.js` before logging and rejected by `reservationStore.js`.
2. **File Protection**:
   - Direct HTTP access to `backend/data/reservations.json`, `.env`, and secret directories is blocked by Express route guards (`403 Forbidden`).
3. **HTTP Security Headers**:
   - `Content-Security-Policy`: Strictly controls allowed script, style, font, and connect sources.
   - `X-Content-Type-Options: nosniff`
   - `X-Frame-Options: DENY`
   - `X-XSS-Protection: 1; mode=block`
4. **Rate Limiting**:
   - `ipSessionLimiter`: Max 20 sessions per IP per hour.
   - `sessionTurnLimiter`: Max 5 turns per session.
5. **Prompt Injection Hardening (EC-30)**:
   - All tool arguments undergo strict regex and enum schema validation before execution (`backend/services/gemini.js`).
   - Unrecognized parameters and override commands are rejected cleanly.

---

## 10. Troubleshooting & Incident Recovery

| Incident | Symptoms | Root Cause & Resolution |
|---|---|---|
| **Vercel 500 FUNCTION_INVOCATION_FAILED** | `MODULE_NOT_FOUND` in Vercel logs | Code imported from directory ignored by `.vercelignore` (e.g., `tests/`). Ensure all shared helpers reside in `backend/utils/`. |
| **"Sorry, I ran into a connection problem" after silence** | Connection error banner after 18s inactivity | `MediaRecorder.stop()` flushed empty audio blob after session closure. Resolved by `_silenceTimedOut` guard in `public/js/ui.js`. |
| **Turn Timeout (10s exceeded)** | User receives: *"One moment — let me try that again for you."* | Network lag or LLM latency. Retry turn. If recurring, check Gemini API quota or outbound network connectivity. |
| **TTS Outage** | Text appears in chat with 🔇 icon; no speech plays | Sarvam API unavailable or quota reached. Visual text fallback keeps booking flow 100% operational. |
| **Calendar MCP Failure** | Booking aborted; user asked to retry | Calendar API rejected write. Two-phase commit automatically rolls back store record (`CANCELLED`) so inventory remains accurate. |
| **Sheets MCP Failure** | Log entry missing; warning in error log | Non-fatal compensation keeps booking valid in store & calendar. Admin receives structured error log with reservation code to manually reconcile. |
| **Session Expired (404)** | User receives: *"It looks like we got disconnected..."* | Inactivity exceeded 30 minutes. Tap mic to instantiate a fresh session. |
| **Microphone Permission Denied** | Browser alert or red mic icon | Diner denied microphone access. Text input bar remains available for manual typing. |

---

## 11. Pilot Limitations & Phase 2 Roadmap

### Current Pilot Scope (Phase 1)
- Mock inventory capacity (24 daily slots across 5 occasions) configured in `inventory.json`.
- Reservation codes are verified via Google Calendar and Daily Reservation Log Sheet.
- Audio is push-to-talk (no persistent streaming socket needed).

### Planned Phase 2 Enhancements
- Real-time POS integration (Micros / Petpooja / Posist).
- WhatsApp automated reservation reminders (opt-in phone number on website confirmation).
- Exact table number assignment based on live floor plan.
- Multi-language voice agent support (Hindi, Marathi, Gujarati).
