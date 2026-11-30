# Google Calendar & Sheets MCP Integration Guide

This guide documents the Model Context Protocol (MCP) and service account configuration for the **Shiv Sagar Voice Reservation Agent**.

---

## 1. Overview & Architecture

The voice agent integrates with two external Google Workspace services via MCP servers:
1. **Google Calendar MCP Server**: Holds tentative dining table reservations (`Dining Hold — {Occasion} — {Code}`) for 90 minutes.
2. **Google Sheets MCP Server**: Logs all bookings in the **"Daily Reservation Log"** spreadsheet.

### Key Architectural Invariants
- **Source of Truth**: Local atomic `reservationStore` is the primary source of truth.
- **Two-Phase Atomicity with Compensation**:
  - Store first → Calendar hold → Sheets log.
  - If **Calendar fails**: Abort booking, roll back local store (status set to CANCELLED), notify user to retry.
  - If **Sheets fails**: Booking **remains valid** in store and calendar. Log failure at `ERROR` level for administrative alert; do not disrupt the diner's confirmation.
- **Zero-PII Storage**:
  - No customer names, phone numbers, or email addresses are ever sent to Google Calendar or Google Sheets.
  - Calendar event titles only contain `Dining Hold — {Occasion} — {Code}`.
  - Log columns store: Code, Occasion, Date, Slot (IST), Status, Created At, Calendar Event ID.
- **Append-Only Sheets**: Reservation rows are **never deleted**. Cancellations update the status to `CANCELLED`.

---

## 2. Google Cloud Setup & Service Account

### Step 1: Create a Google Cloud Project
1. Go to the [Google Cloud Console](https://console.cloud.google.com/).
2. Create a project named `shiv-sagar-voice-agent` (or use an existing project).
3. Enable the following APIs:
   - **Google Calendar API**
   - **Google Sheets API**

### Step 2: Create a Service Account
1. Navigate to **IAM & Admin** → **Service Accounts**.
2. Click **Create Service Account**:
   - **Name**: `shiv-sagar-mcp-agent`
   - **ID**: `shiv-sagar-mcp-agent`
   - **Role**: `Project Viewer` (access is scoped per resource below).
3. Click **Done**.
4. Click on the created service account → **Keys** tab → **Add Key** → **Create new key** (JSON).
5. Save the downloaded JSON file to:
   ```
   ./secrets/service-account.json
   ```
   *(Ensure `./secrets/` is listed in your `.gitignore` to prevent committing credentials).*

---

## 3. Resource Permissions & Scopes

### Required OAuth Scopes
The MCP servers require the following OAuth scopes:
- `https://www.googleapis.com/auth/calendar`
- `https://www.googleapis.com/auth/spreadsheets`

### Step 3: Configure Google Calendar
1. Open [Google Calendar](https://calendar.google.com/).
2. Create a secondary calendar (e.g. `Shiv Sagar Table Holds`).
3. In calendar settings under **Share with specific people or groups**:
   - Add the service account email (e.g. `shiv-sagar-mcp-agent@<project-id>.iam.gserviceaccount.com`).
   - Grant permission: **Make changes to events** (Editor).
4. Copy the **Calendar ID** (looks like `xyz123@group.calendar.google.com`).

### Step 4: Configure Google Sheets
1. Create a Google Spreadsheet named `Shiv Sagar Reservations`.
2. Name the first sheet tab: `Daily Reservation Log`.
3. Add header row in Row 1:
   | Code | Occasion | Date | Slot (IST) | Status | Created / Updated | Calendar Event ID |
   |---|---|---|---|---|---|---|
4. Click **Share** (top right):
   - Add the service account email.
   - Grant permission: **Editor**.
5. Copy the **Spreadsheet ID** from the URL:
   `https://docs.google.com/spreadsheets/d/<SPREADSHEET_ID>/edit`

---

## 4. Environment Variables

Configure the following variables in your `.env` file (local development) or in your Vercel Project Environment Variables (production):

```env
# Gemini API Key (STT + Reasoning + Function Calling)
GEMINI_API_KEY=your_gemini_api_key_here

# Sarvam AI API Key (Indian English Voice Synthesis)
SARVAM_API_KEY=your_sarvam_api_key_here

# Google Workspace & MCP Integration
GOOGLE_APPLICATION_CREDENTIALS=./secrets/service-account.json
GOOGLE_CALENDAR_ID=your_calendar_id@group.calendar.google.com
GOOGLE_SHEET_ID=your_google_sheet_id_here
GOOGLE_SHEET_TAB_NAME=Daily Reservation Log
CALENDAR_HOLD_DURATION_MINUTES=90
```

> [!NOTE]
> When these environment variables are unset or set to placeholder values, the backend runs in **graceful offline simulation mode**, ensuring all CI and local test suites pass without network credentials. In production on Vercel, service account credentials can also be provided as a stringified JSON via `GOOGLE_SERVICE_ACCOUNT_JSON`.

---

## 5. MCP Server Configuration

The MCP configuration is stored in `.mcp.json` in the project root (and excluded via `.gitignore`):

```json
{
  "mcpServers": {
    "google-calendar": {
      "command": "npx",
      "args": [
        "-y",
        "@anthropic-ai/mcp-server-google-calendar"
      ],
      "env": {
        "GOOGLE_CLIENT_ID": "YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com",
        "GOOGLE_CLIENT_SECRET": "YOUR_GOOGLE_CLIENT_SECRET",
        "GOOGLE_OAUTH_CREDENTIALS": "./secrets/oauth-credentials.json",
        "GOOGLE_PROJECT_ID": "YOUR_GOOGLE_PROJECT_ID"
      }
    },
    "google-sheets": {
      "command": "npx",
      "args": [
        "-y",
        "@anthropic-ai/mcp-server-google-sheets"
      ],
      "env": {
        "GOOGLE_CLIENT_ID": "YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com",
        "GOOGLE_CLIENT_SECRET": "YOUR_GOOGLE_CLIENT_SECRET",
        "GOOGLE_OAUTH_CREDENTIALS": "./secrets/oauth-credentials.json",
        "GOOGLE_PROJECT_ID": "YOUR_GOOGLE_PROJECT_ID"
      }
    }
  }
}
```

---

## 6. Verification & Troubleshooting

- **Testing Calendar Hold**:
  Trigger a test reservation: `POST /api/turn` with text "Book a table for 8:30 PM this Saturday for anniversary". Verify event appears with title `Dining Hold — Special Occasion/Anniversary — TABLE-XXX`.
- **Testing Cancellation**:
  Trigger cancellation: `POST /api/turn` with "Cancel TABLE-XXX". Verify event is deleted from Calendar and row status changes to `CANCELLED` in Sheets.
- **PII Leakage Check**:
  Inspect logs: No diner names, 10-digit phone numbers, or email addresses should ever appear in `server.log` or MCP payloads.
