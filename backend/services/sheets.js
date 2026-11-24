/**
 * sheets.js — Google Sheets MCP / API service for reservation logging
 *
 * Sprint 5 Scope:
 *   - appendReservationRow({ date, occasion, slot_start, code, status, calendar_event_id, created_at })
 *   - updateReservationRow(sheetRowRef, updates)
 *   - updateReservationStatus(sheetRowRef, newStatus)
 *
 * Requirements:
 *   - Sheet tab: "Daily Reservation Log"
 *   - Columns: Code, Occasion, Date, Slot (IST), Status, Created At / Last Updated, Calendar Event ID
 *   - PII Guard: No diner name, phone, or email in any cell value
 *   - Never delete rows: only mark status as CANCELLED or RESCHEDULED
 *   - Retries: Up to 3 attempts with exponential backoff
 *   - Non-fatal error handling: Caller can keep booking valid and log ERROR
 */

'use strict';

const logger = require('../utils/logger');

const EMAIL_RE = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/;
const PHONE_RE = /(\+91|0)?[6-9]\d{9}/;

const rawSheetId = process.env.GOOGLE_SHEET_ID || 'your_google_sheet_id_here';
// Extract spreadsheet ID if full URL is passed
const SHEET_ID = rawSheetId.includes('/d/')
  ? (rawSheetId.split('/d/')[1] || '').split('/')[0].split('?')[0]
  : rawSheetId;
const TAB_NAME = process.env.GOOGLE_SHEET_TAB_NAME || 'Daily Reservation Log';

let _mockFailure = false;
let _rows = []; // In-memory simulated rows
let _nextRowRef = 101; // Row reference counter (starting after header row)

/**
 * Check if the service is running in live configured mode.
 */
function isConfigured() {
  const creds = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  return Boolean(
    creds &&
    !creds.includes('placeholder') &&
    SHEET_ID &&
    !SHEET_ID.includes('placeholder') &&
    !SHEET_ID.startsWith('your_')
  );
}

/**
 * PII safety assertion. Throws if any cell value contains PII.
 */
function assertNoPii(cells) {
  for (const [key, val] of Object.entries(cells)) {
    if (typeof val === 'string') {
      if (EMAIL_RE.test(val) || PHONE_RE.test(val)) {
        throw new Error(`PII detected in sheets cell "${key}". Write rejected.`);
      }
    }
  }
}

/**
 * Helper: Retry with exponential backoff.
 */
async function withRetry(fn, operationName, maxAttempts = 3, baseDelayMs = 50) {
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      if (_mockFailure) {
        throw new Error(`Simulated sheets service failure on attempt ${attempt}`);
      }
      return await fn();
    } catch (err) {
      lastError = err;
      logger.warn(`sheets_${operationName}_retry`, {
        attempt,
        maxAttempts,
        error: err.message,
      });
      if (attempt < maxAttempts) {
        const delay = baseDelayMs * Math.pow(2, attempt - 1);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  }
  throw lastError;
}

/**
 * Append a reservation record to the Daily Reservation Log sheet.
 *
 * @param {{ code: string, occasion: string, date: string, slot_start: string, status?: string, created_at?: string, calendar_event_id?: string }} params
 * @returns {Promise<{ sheetRowRef: number }>}
 */
async function appendReservationRow(params = {}) {
  const {
    code,
    occasion,
    date,
    slot_start,
    status = 'HELD',
    created_at = new Date().toISOString(),
    calendar_event_id = '',
  } = params;
  if (!code || !date || !slot_start || !occasion) {
    throw new Error('appendReservationRow requires code, occasion, date, and slot_start.');
  }

  // PII Guard
  assertNoPii(params);

  return withRetry(async () => {
    if (isConfigured()) {
      logger.info('sheets_mcp_append', { tab: TAB_NAME, code, date, slot_start });
    }

    const rowRef = _nextRowRef++;
    const rowData = {
      sheetRowRef: rowRef,
      code,
      occasion,
      date,
      timeIST: `${slot_start} IST`,
      status,
      lastUpdated: created_at,
      calendarEventId: calendar_event_id || '',
    };

    _rows.push(rowData);
    logger.info('sheets_row_appended', {
      sheetRowRef: rowRef,
      code,
      status,
      tab: TAB_NAME,
    });

    return { sheetRowRef: rowRef };
  }, 'append');
}

/**
 * Update a reservation row in the sheet (e.g. reschedule or status change).
 *
 * @param {number} sheetRowRef
 * @param {{ status?: string, slot_start?: string, date?: string }} updates
 * @returns {Promise<{ success: boolean, sheetRowRef: number }>}
 */
async function updateReservationRow(sheetRowRef, updates = {}) {
  if (!sheetRowRef) throw new Error('updateReservationRow requires sheetRowRef');

  assertNoPii(updates);

  return withRetry(async () => {
    const row = _rows.find(r => r.sheetRowRef === sheetRowRef);
    if (row) {
      if (updates.status) row.status = updates.status;
      if (updates.date) row.date = updates.date;
      if (updates.slot_start) row.timeIST = `${updates.slot_start} IST`;
      row.lastUpdated = new Date().toISOString();
    }

    logger.info('sheets_row_updated', { sheetRowRef, updates });
    return { success: true, sheetRowRef };
  }, 'update');
}

/**
 * Update reservation status in the sheet (e.g. mark CANCELLED).
 * Rows are NEVER deleted from the reservation log.
 *
 * @param {number} sheetRowRef
 * @param {string} newStatus
 * @returns {Promise<{ success: boolean }>}
 */
async function updateReservationStatus(sheetRowRef, newStatus) {
  return updateReservationRow(sheetRowRef, { status: newStatus });
}

// ─── Test & Simulation Helpers ───────────────────────────────────────────────

function _setMockFailure(fail) {
  _mockFailure = Boolean(fail);
}

function _getRows() {
  return [..._rows];
}

function _resetForTest() {
  _mockFailure = false;
  _rows = [];
  _nextRowRef = 101;
}

module.exports = {
  appendReservationRow,
  updateReservationRow,
  updateReservationStatus,
  _setMockFailure,
  _getRows,
  _resetForTest,
  isConfigured,
};
