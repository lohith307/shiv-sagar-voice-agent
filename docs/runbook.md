# Shiv Sagar Voice Reservation Agent — Production Runbook

This operational runbook provides instructions for hosting, configuring, managing, and troubleshooting the **Shiv Sagar Voice Reservation Agent** in production and pilot environments.

---

## 1. System Overview & Architecture

The Shiv Sagar Voice Reservation Agent is a voice-first table reservation assistant designed to run on the Shiv Sagar restaurant website.

```
[Diner Browser (Mobile/Desktop)]
           │ (Push-to-Talk WebM/Opus or Text)
           ▼
[Express Backend API (Port 3001)]
     ├── Rate Limiter & PII Redaction Middleware
     ├── Session Manager (30-min inactivity TTL)
     ├── Gemini 2.5 Flash-Lite (STT, Dialogue, Function Calling)
     ├── Sarvam AI (Text-to-Speech audio streaming)
     ├── Inventory Service (Slot computation & nearest alternatives)
     ├── Reservation Store (Atomic JSON store, primary source of truth)
     └── MCP Integrations:
           ├── Google Calendar MCP (90-min tentative hold)
           └── Google Sheets MCP ("Daily Reservation Log" spreadsheet)
```

---

## 2. Local Setup & Verification

### Prerequisites
- Node.js `v18.0.0` or higher (verified on Node `v20.18.0`)
- npm `v9+`
- Valid `.env` configuration

### Quick Start
```bash
# 1. Clone repository & install dependencies
git clone <repo-url>
cd "AI multi agent"
npm install

# 2. Configure environment
cp .env.example .env
# Edit .env with your API keys (Gemini, Sarvam, Google credentials)

# 3. Run automated verification suite (all sprints)
npm test

# 4. Start backend server
npm start
```
The server starts at `http://localhost:3001`.
- **Homepage with Saffron FAB**: `http://localhost:3001/index.html`
- **Voice Agent Screen**: `http://localhost:3001/voice-agent.html`
- **Health Check**: `http://localhost:3001/api/health`

---

## 3. Deployment on Vercel

The application is fully configured for deployment on **Vercel** as a serverless application using `@vercel/node` and static asset bundling.

### Architecture on Vercel
- **Serverless Entrypoint**: `api/index.js` routes all incoming requests to the Express backend.
- **Routing & Static Assets**: `vercel.json` maps incoming traffic and packages `frontend/**` static assets into the function bundle.
- **Storage in Serverless**:
  - The Vercel runtime filesystem is read-only except `/tmp`.
  - `backend/services/reservationStore.js` automatically detects `process.env.VERCEL` and redirects writes to `/tmp/reservations.json` with safe fallback to in-memory store.
  - *Recommendation*: For persistent reservation logs across serverless container recycles, Google Calendar and Google Sheets MCP serve as permanent cloud records, or configure Vercel Postgres / KV in Phase 2.

### Deploying via Vercel CLI
```bash
# 1. Login to Vercel (if not already logged in)
npx vercel login

# 2. Deploy to preview
npx vercel

# 3. Deploy to production
npx vercel --prod
```

### Deploying via Git / Vercel Dashboard
1. Push this repository to GitHub/GitLab/Bitbucket.
2. Go to [vercel.com/new](https://vercel.com/new) and import the repository.
3. Keep the **Framework Preset** as **Other** (Root Directory: `./`).
4. Under **Environment Variables**, add:
   - `GEMINI_API_KEY`: Your Google AI Studio API key (`AIzaSy...`)
   - `SARVAM_API_KEY`: Your Sarvam AI API key
   - `SARVAM_VOICE`: `kavya`
   - `GOOGLE_SHEET_ID`: Your Google Sheet ID
   - `GOOGLE_CALENDAR_ID`: Your Google Calendar ID
5. Click **Deploy**.

---

## 4. Environment Variables Reference

| Variable | Required | Description | Example / Default |
|---|---|---|---|
| `PORT` | Optional | HTTP listening port | `3001` |
| `NODE_ENV` | Optional | Runtime environment | `production` / `development` |
| `GEMINI_API_KEY` | Recommended | Google Gemini 2.5 API key for STT & LLM | `AIzaSy...` (Falls back to offline simulator if missing) |
| `GEMINI_MODEL` | Optional | Gemini model name | `gemini-2.5-flash-lite` |
| `SARVAM_API_KEY` | Recommended | Sarvam AI API key for TTS voice synthesis | `your_sarvam_key` (Falls back to local audio synthesis if missing) |
| `GOOGLE_APPLICATION_CREDENTIALS` | Optional | Path to Google Service Account JSON | `./secrets/service-account.json` |
| `GOOGLE_CALENDAR_ID` | Optional | Target Google Calendar ID for dining holds | `xyz@group.calendar.google.com` |
| `GOOGLE_SHEET_ID` | Optional | Target Google Sheet ID for Daily Reservation Log | `1A2B3C...` |
| `GOOGLE_SHEET_TAB_NAME` | Optional | Sheet tab name for reservation records | `Daily Reservation Log` |
| `CALENDAR_HOLD_DURATION_MINUTES` | Optional | Tentative hold duration in minutes | `90` |
| `CORS_ORIGINS` | Optional | Allowed CORS origins (comma-separated) | `http://localhost:3000,http://127.0.0.1:3000,null` |

---

## 4. MCP Server Configuration & Google Setup

Refer to `docs/mcp-setup.md` for step-by-step service account creation and permission delegation.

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

## 5. Front-of-House Restaurant Operations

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
1. Double-check for common visual confusions: Shiv Sagar codes **never** contain confusing characters (`0`, `O`, `1`, `I`). All codes follow `TABLE-[A-HJ-NP-Z2-9]{3}`.
2. Search the Google Calendar for the occasion or approximate time.
3. If still not found, verify if the booking was made under another date or if the session was not finalized.
4. Seat the guests promptly via the walk-in waitlist as per Shiv Sagar hospitality standards.

---

## 6. Security & Privacy Hardening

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

## 7. Troubleshooting & Recovery

| Incident | Symptoms | Diagnosis & Resolution |
|---|---|---|
| **Turn Timeout (10s exceeded)** | User receives: *"One moment — let me try that again for you."* | Network lag or LLM latency. Retry turn. If recurring, check Gemini API quota or server outbound connectivity. |
| **TTS Outage** | Text appears in chat with 🔇 icon; no speech plays | Sarvam API unavailable or key expired. Text mode and fallback audio keep booking flow 100% operational. Check Sarvam credits. |
| **Calendar MCP Failure** | Booking aborted; user asked to retry | Calendar API rejected write. Two-phase commit automatically rolls back store record (`CANCELLED`) so inventory remains accurate. Check service account permissions. |
| **Sheets MCP Failure** | Log entry missing; warning in error log | Non-fatal compensation keeps booking valid in store & calendar. Admin receives structured error log with reservation code to manually reconcile if needed. |
| **Session Expired (404)** | User receives: *"It looks like we got disconnected..."* | Inactivity exceeded 30 minutes. Tap mic to instantiate a fresh session. |

---

## 8. Pilot Limitations & Phase 2 Roadmap

### Current Pilot Scope (Phase 1)
- Mock inventory capacity (24 daily slots across 5 occasions) configured in `inventory.json`.
- Reservation codes are verified via Google Calendar and Daily Reservation Log Sheet.
- Audio is push-to-talk (no persistent streaming socket needed).

### Planned Phase 2 Enhancements
- Real-time POS integration (Micros / Petpooja / Posist).
- WhatsApp automated reservation reminders (opt-in phone number on website confirmation).
- Exact table number assignment based on live floor plan.
- Multi-language voice agent support (Hindi, Marathi, Gujarati).

