# Shiv Sagar Voice Reservation Agent

Voice-first table reservation assistant for Shiv Sagar restaurant.

## Quick Start

### Prerequisites
- Node.js 18+
- An API key for Gemini (Sprint 3+)
- A Sarvam AI API key (Sprint 4+)
- Google Cloud service account with Calendar + Sheets access (Sprint 5+)

### Setup
```bash
# Install dependencies
npm install

# Copy env template and fill in values
cp .env.example .env
# Edit .env with your keys

# Start the backend (serves frontend too)
npm start
# → http://localhost:3001

# Or open frontend directly (Sprint 1 — no backend needed for mock mode)
# Open frontend/index.html in your browser
```

### Development
```bash
npm run dev    # nodemon with auto-restart
npm test       # run scripted dialogue test suite (Sprint 2+)
```

## Project Structure
```
frontend/          Browser app — all 4 UI states
backend/           Express API server
  routes/          session.js, turn.js
  services/        gemini.js, tts.js, inventory.js, etc. (Sprint 2+)
  data/            inventory.json (config), reservations.json (runtime)
tests/             Scripted dialogue test runner (Sprint 2+)
docs/              Runbook, MCP setup guide (Sprint 5+)
```

## Sprints
| Sprint | Focus |
|--------|-------|
| 1 | ✅ Scaffold, full frontend, mock backend |
| 2 | Backend business logic (inventory, store, tools) |
| 3 | Gemini LLM + STT + function calling |
| 4 | Sarvam TTS + full frontend wiring |
| 5 | Google Calendar/Sheets MCP + 35 edge cases |
| 6 | Polish, accessibility, security, launch readiness |

## Designs
Reference designs are in `stitch_markdown_frontend_ui_design/`. **Do not modify these files.**

## PRD
Full product requirements: `PRD_Voice_Reservation_Agent.md`

