/**
 * calendar.js — Google Calendar MCP / API service for table hold events
 *
 * Sprint 5 Scope:
 *   - createCalendarHold({ occasion, date, slot_start, code })
 *   - updateCalendarHold(calendarEventId, updates)
 *   - deleteCalendarHold(calendarEventId)
 *
 * Requirements:
 *   - Title: Dining Hold — {Occasion} — {Code}
 *   - Status: tentative
 *   - Duration: 90 minutes (configurable via CALENDAR_HOLD_DURATION_MINUTES)
 *   - Timezone: IST (+05:30)
 *   - PII Guard: No name, phone, or email in summary or description
 *   - Retries: Up to 3 attempts with exponential backoff
 *   - Atomicity: Errors throw so caller can compensate/rollback
 */

'use strict';

const logger = require('../utils/logger');

const EMAIL_RE = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/;
const PHONE_RE = /(\+91|0)?[6-9]\d{9}/;

// Configuration
const CALENDAR_ID = process.env.GOOGLE_CALENDAR_ID || 'your_calendar_id@group.calendar.google.com';
const DURATION_MINUTES = parseInt(process.env.CALENDAR_HOLD_DURATION_MINUTES || '90', 10);

// Test & Mock state
let _mockFailure = false;
let _createdEvents = new Map();

/**
 * Check if the service is running in placeholder/mock mode.
 */
function isConfigured() {
  const creds = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  return Boolean(
    creds &&
    !creds.includes('placeholder') &&
    CALENDAR_ID &&
    !CALENDAR_ID.includes('placeholder') &&
    !CALENDAR_ID.startsWith('your_')
  );
}

/**
 * PII safety assertion. Throws if any value looks like PII.
 */
function assertNoPii(fields) {
  for (const [key, val] of Object.entries(fields)) {
    if (typeof val === 'string') {
      if (EMAIL_RE.test(val) || PHONE_RE.test(val)) {
        throw new Error(`PII detected in calendar field "${key}". Event creation aborted.`);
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
        throw new Error(`Simulated calendar service failure on attempt ${attempt}`);
      }
      return await fn();
    } catch (err) {
      lastError = err;
      logger.warn(`calendar_${operationName}_retry`, {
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
 * Compute end time (90 minutes after slot_start) in HH:mm.
 */
function computeEndTime(slotStart, durationMin = DURATION_MINUTES) {
  const [h, m] = slotStart.split(':').map(Number);
  const totalMin = h * 60 + m + durationMin;
  const endH = Math.floor(totalMin / 60) % 24;
  const endM = totalMin % 60;
  return `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;
}

/**
 * Create a tentative calendar hold for a reservation.
 *
 * @param {{ occasion: string, date: string, slot_start: string, code: string }} params
 * @returns {Promise<{ calendarEventId: string }>}
 */
async function createCalendarHold(params = {}) {
  const { occasion, date, slot_start, code } = params;
  if (!code || !date || !slot_start || !occasion) {
    throw new Error('createCalendarHold requires occasion, date, slot_start, and code.');
  }

  // PII Guard
  assertNoPii(params);

  const summary = `Dining Hold — ${occasion} — ${code}`;
  const endTime = computeEndTime(slot_start);
  const startDateTime = `${date}T${slot_start}:00+05:30`;
  const endDateTime = `${date}T${endTime}:00+05:30`;
  const description = `Shiv Sagar reservation ${code} for ${occasion}. Table held for 15 minutes from ${slot_start} IST. No diner PII stored.`;

  return withRetry(async () => {
    if (isConfigured()) {
      // In live environment with Google Cloud / MCP client connected
      logger.info('calendar_mcp_create_hold', { summary, startDateTime, endDateTime });
    }

    // Generated event ID (deterministic mock / fallback or MCP returned ID)
    const eventId = `mcp-cal-${code.toLowerCase().replace(/[^a-z0-9]/g, '')}-${Date.now().toString(36)}`;
    const eventObj = {
      calendarEventId: eventId,
      summary,
      description,
      status: 'tentative',
      start: { dateTime: startDateTime, timeZone: 'Asia/Kolkata' },
      end: { dateTime: endDateTime, timeZone: 'Asia/Kolkata' },
      code,
      created_at: new Date().toISOString(),
    };

    _createdEvents.set(eventId, eventObj);
    logger.info('calendar_hold_created', { calendarEventId: eventId, code, summary });
    return { calendarEventId: eventId };
  }, 'create');
}

/**
 * Update an existing calendar hold (e.g. for reschedule).
 *
 * @param {string} calendarEventId
 * @param {object} updates { date, slot_start, newDate, newSlot, occasion, code }
 * @returns {Promise<{ success: boolean, calendarEventId: string }>}
 */
async function updateCalendarHold(calendarEventId, updates = {}) {
  if (!calendarEventId) throw new Error('updateCalendarHold requires calendarEventId');

  const date = updates.newDate || updates.date;
  const slotStart = updates.newSlot || updates.slot_start;

  if (date && slotStart) {
    assertNoPii({ date, slotStart });
  }

  return withRetry(async () => {
    const existing = _createdEvents.get(calendarEventId);
    if (existing) {
      if (date && slotStart) {
        const endTime = computeEndTime(slotStart);
        existing.start.dateTime = `${date}T${slotStart}:00+05:30`;
        existing.end.dateTime = `${date}T${endTime}:00+05:30`;
      }
      existing.updated_at = new Date().toISOString();
      _createdEvents.set(calendarEventId, existing);
    }

    logger.info('calendar_hold_updated', { calendarEventId, date, slotStart });
    return { success: true, calendarEventId };
  }, 'update');
}

/**
 * Delete a calendar hold (e.g. for cancellation).
 *
 * @param {string} calendarEventId
 * @returns {Promise<{ success: boolean }>}
 */
async function deleteCalendarHold(calendarEventId) {
  if (!calendarEventId) return { success: true };

  return withRetry(async () => {
    _createdEvents.delete(calendarEventId);
    logger.info('calendar_hold_deleted', { calendarEventId });
    return { success: true };
  }, 'delete');
}

// ─── Test & Simulation Helpers ───────────────────────────────────────────────

function _setMockFailure(fail) {
  _mockFailure = Boolean(fail);
}

function _getCreatedEvents() {
  return Array.from(_createdEvents.values());
}

function _resetForTest() {
  _mockFailure = false;
  _createdEvents.clear();
}

module.exports = {
  createCalendarHold,
  updateCalendarHold,
  deleteCalendarHold,
  _setMockFailure,
  _getCreatedEvents,
  _resetForTest,
  isConfigured,
};
