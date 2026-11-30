# Shiv Sagar Voice Reservation Agent

Voice-first table reservation assistant for Shiv Sagar restaurant.

[![Live on Vercel](https://img.shields.io/badge/Vercel-Live%20Production-brightgreen?logo=vercel)](https://shiv-sagar-voice-agent-tau.vercel.app/)
[![GitHub Repo](https://img.shields.io/badge/GitHub-lohith307%2Fshiv--sagar--voice--agent-blue?logo=github)](https://github.com/lohith307/shiv-sagar-voice-agent)
[![Tests Passing](https://img.shields.io/badge/Tests-86%2F86%20Passing-success)](tests/)
[![PII Policy](https://img.shields.io/badge/Privacy-Zero%20PII%20Guaranteed-orange)](#zero-diner-pii-policy)

---

## Live Deployments & URLs

- **Live Production App (Homepage)**: [https://shiv-sagar-voice-agent-tau.vercel.app/](https://shiv-sagar-voice-agent-tau.vercel.app/)
- **Voice Agent Screen**: [https://shiv-sagar-voice-agent-tau.vercel.app/voice-agent.html](https://shiv-sagar-voice-agent-tau.vercel.app/voice-agent.html)
- **Backend Health Check**: [https://shiv-sagar-voice-agent-tau.vercel.app/api/health](https://shiv-sagar-voice-agent-tau.vercel.app/api/health)
- **GitHub Repository**: [https://github.com/lohith307/shiv-sagar-voice-agent](https://github.com/lohith307/shiv-sagar-voice-agent)

---

## Quick Start

### Prerequisites
- Node.js 18+ (tested on Node 20.18.0)
- npm 9+
- Gemini API key (Google AI Studio)
- Sarvam AI API key (for Indian English TTS voice synthesis)
- Google Cloud Service Account (for Google Calendar & Sheets MCP servers, optional for mock mode)

### Local Setup
```bash
# Clone the repository
git clone https://github.com/lohith307/shiv-sagar-voice-agent.git
cd shiv-sagar-voice-agent

# Install dependencies
npm install

# Copy env template and fill in values
cp .env.example .env
# Edit .env with your keys (Gemini, Sarvam, Google credentials)

# Start the backend (serves frontend too)
npm start
# → http://localhost:3001
```

### Development & Testing
```bash
npm run dev    # nodemon with auto-restart on changes
npm test       # run the complete 86-dialogue test suite across 5 sprints
```

---

## Project Structure

```
├── api/
│   └── index.js                        # Vercel serverless function entrypoint (Express app)
├── public/                             # Vercel native Edge CDN static assets (0ms cold start)
│   ├── index.html                      # Shiv Sagar landing page with saffron FAB
│   ├── voice-agent.html                # Voice assistant modal (all 4 UI states)
│   ├── css/
│   │   └── tailwind-config.js          # Shared brand typography & color palette
│   └── js/
│       ├── audio.js                    # MediaRecorder, mic capture & playback
│       ├── ui.js                       # UI state machine & silence watchdog
│       ├── api.js                      # REST client for /api/session & /api/turn
│       └── analytics.js                # Privacy-preserving client-side metrics
├── frontend/                           # Source static assets (mirrored to public/)
├── backend/
│   ├── server.js                       # Core Express server & middleware pipeline
│   ├── routes/
│   │   ├── session.js                  # POST /api/session (session lifecycle)
│   │   └── turn.js                     # POST /api/turn (dialogue turn processing)
│   ├── services/
│   │   ├── gemini.js                   # Gemini 2.5 Flash-Lite (STT, LLM, tool calls)
│   │   ├── tts.js                      # Sarvam AI TTS (Kavya voice synthesis)
│   │   ├── inventory.js                # Slot capacity & nearest-alternative engine
│   │   ├── reservationStore.js         # Atomic JSON store with /tmp fallback on Vercel
│   │   ├── calendar.js                 # Google Calendar MCP client (tentative hold)
│   │   └── sheets.js                   # Google Sheets MCP client (Daily Reservation Log)
│   ├── tools/
│   │   └── definitions.js              # Gemini function calling tool declarations
│   ├── prompts/
│   │   └── systemPrompt.js             # Concierge persona & boundary guardrails
│   ├── middleware/
│   │   ├── rateLimit.js                # IP & session-level rate limiting
│   │   └── piiRedact.js                # Pre-logging regex PII scrubber
│   ├── utils/
│   │   ├── audioHelper.js              # Production WAV synthesis utility
│   │   ├── codeGenerator.js            # Unambiguous TABLE-[A-HJ-NP-Z2-9]{3} generator
│   │   ├── dateUtils.js                # IST date helpers & relative date parser
│   │   └── logger.js                   # Structured audit logger
│   └── data/
│       ├── inventory.json              # Slot configuration & operating hours
│       └── reservations.json           # Local store seed
├── tests/                              # Automated test suites (86 test cases)
│   ├── testSprint2.js                  # Inventory & store logic tests
│   ├── testSprint3.js                  # Gemini LLM & rate limiter tests
│   ├── testSprint4.js                  # Sarvam TTS & audio integration tests
│   ├── testSprint5.js                  # MCP atomicity & 35 edge case tests
│   ├── testSprint6.js                  # Security headers & launch readiness tests
│   └── runner.js                       # Master test runner
├── docs/
│   ├── runbook.md                      # Hostess operations & production runbook
│   └── mcp-setup.md                    # Google Calendar & Sheets MCP setup guide
├── vercel.json                         # Vercel serverless deployment config
└── PRD_Voice_Reservation_Agent.md      # Comprehensive product requirements
```

---

## Sprint Delivery Status

| Sprint | Focus | Status |
|--------|-------|--------|
| **1** | Scaffold, design system, full frontend (all 4 UI states), mock backend | ✅ **Complete** |
| **2** | Backend business logic: inventory engine, atomic store, booking codes | ✅ **Complete** |
| **3** | Gemini 2.5 Flash-Lite STT + LLM dialogue & function calling tools | ✅ **Complete** |
| **4** | Sarvam AI Indian English TTS (`kavya`) & full audio pipeline wiring | ✅ **Complete** |
| **5** | Google Calendar/Sheets MCP integrations & 35 edge case validations | ✅ **Complete** |
| **6** | Launch hardening: CSP headers, PII guards, silence watchdog, Vercel deployment | ✅ **Complete** |

---

## Core Invariants & Features

### Zero Diner PII Policy
Shiv Sagar collects **no diner personal identifiable information** (no names, phone numbers, or email addresses).
- Reservations are identified exclusively by an unambiguous code: `TABLE-[A-HJ-NP-Z2-9]{3}` (e.g. `TABLE-B99`).
- Any user-volunteered PII is scrubbed immediately via regex before log output and discarded by the reservation store.

### Voice-First Push-to-Talk & Silence Watchdog
- Diners tap the microphone button to speak and tap again to send (or use text input).
- **Silence Watchdog**:
  - **6s silence**: *"Sorry, I didn't catch that — could you say that again?"*
  - **12s silence**: *"Are you still there? Take your time."*
  - **18s silence**: Session cleanly terminates without flushing false empty audio to the backend.

### Two-Phase Commit with Compensation
1. **Primary Store**: Local atomic reservation store records tentative booking.
2. **Calendar Hold**: Google Calendar creates a 90-minute tentative event (`Dining Hold — {Occasion} — {Code}`). If Calendar fails, store rolls back to `CANCELLED`.
3. **Sheets Log**: Google Sheets appends record to the `Daily Reservation Log`. If Sheets fails, booking remains honored and administrators are alerted.

### Vercel Serverless Architecture
- `public/` directory assets are served instantly by Vercel Edge CDN without cold starts.
- `api/index.js` routes dynamic `/api/*` endpoints to the serverless function.
- Dynamic storage automatically utilizes `/tmp` in serverless runtime with graceful fallback.

---

## Documentation

- **Production Runbook & Door Procedures**: [docs/runbook.md](file:///c:/Users/lohith%20k/AI%20multi%20agent/docs/runbook.md)
- **MCP Integration Guide**: [docs/mcp-setup.md](file:///c:/Users/lohith%20k/AI%20multi%20agent/docs/mcp-setup.md)
- **Implementation Plan & Progress Log**: [ImplementationPlan.md](file:///c:/Users/lohith%20k/AI%20multi%20agent/ImplementationPlan.md)
- **Product Requirements Document**: [PRD_Voice_Reservation_Agent.md](file:///c:/Users/lohith%20k/AI%20multi%20agent/PRD_Voice_Reservation_Agent.md)
- **UI Design System**: [stitch_markdown_frontend_ui_design/shiv_sagar_design_system.md](file:///c:/Users/lohith%20k/AI%20multi%20agent/stitch_markdown_frontend_ui_design/shiv_sagar_design_system.md)
