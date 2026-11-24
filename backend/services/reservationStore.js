/**
 * reservationStore.js — Reservation persistence layer
 *
 * Source of truth for reservations, backed by reservations.json.
 * Provides clean CRUD operations called by the tool dispatch table.
 *
 * Schema (no PII fields — no name, phone, email):
 * {
 *   code:              string   'TABLE-B9K'
 *   occasion:          string   one of 5 OCCASIONS
 *   date:              string   'YYYY-MM-DD' (IST)
 *   slot_start:        string   'HH:mm' (IST)
 *   status:            string   'HELD' | 'RESCHEDULED' | 'CANCELLED' | 'EXPIRED'
 *   calendar_event_id: string|null
 *   sheet_row_ref:     number|null
 *   idempotency_key:   string   (stored; not returned to caller)
 *   created_at:        string   ISO timestamp
 *   updated_at:        string   ISO timestamp
 * }
 *
 * Important:
 *   - Rows are NEVER deleted (audit trail). Cancel sets status = CANCELLED.
 *   - createReservation is idempotent: same idempotency_key returns same record.
 */

'use strict';

const path = require('path');
const fs   = require('fs');
const { generateUniqueCode } = require('../utils/codeGenerator');
const logger = require('../utils/logger');

const STORE_PATH = process.env.VERCEL
  ? path.join('/tmp', 'reservations.json')
  : path.join(__dirname, '..', 'data', 'reservations.json');

// ─── In-memory cache ─────────────────────────────────────────────────────────
// Loaded once; every write flushes to disk atomically.

let _store = null; // { reservations: Reservation[], idempotencyIndex: { [key]: code } }

function _load() {
  if (_store) return _store;
  if (fs.existsSync(STORE_PATH)) {
    try {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      _store = JSON.parse(raw);
    } catch {
      logger.warn('store_parse_error', { path: STORE_PATH });
      _store = { reservations: [], idempotencyIndex: {} };
    }
  } else {
    // If running on Vercel and /tmp doesn't have the file yet, seed from data/reservations.json if present
    const seedPath = path.join(__dirname, '..', 'data', 'reservations.json');
    if (process.env.VERCEL && fs.existsSync(seedPath)) {
      try {
        const raw = fs.readFileSync(seedPath, 'utf8');
        _store = JSON.parse(raw);
        return _store;
      } catch {}
    }
    _store = { reservations: [], idempotencyIndex: {} };
  }
  return _store;
}

function _save() {
  try {
    const dir = path.dirname(STORE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    const tmp = STORE_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(_store, null, 2), 'utf8');
    try {
      fs.renameSync(tmp, STORE_PATH); // atomic rename
    } catch (err) {
      if (err.code === 'EPERM' || err.code === 'EBUSY') {
        // Windows fallback if destination is momentarily locked
        fs.copyFileSync(tmp, STORE_PATH);
        try { fs.unlinkSync(tmp); } catch {}
      } else {
        throw err;
      }
    }
  } catch (err) {
    logger.warn('store_save_failed', { message: err.message, path: STORE_PATH });
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Create a new reservation.
 * Idempotent: if the same idempotency_key was used before, returns the existing record.
 *
 * @param {{ occasion, date, slot_start, idempotency_key }} params
 * @returns {Reservation}
 */
function createReservation(params = {}) {
  const { occasion, date, slot_start, idempotency_key } = params;
  const store = _load();

  // ── Idempotency check ────────────────────────────────────────────
  if (idempotency_key && store.idempotencyIndex[idempotency_key]) {
    const existingCode = store.idempotencyIndex[idempotency_key];
    const existing = store.reservations.find(r => r.code === existingCode);
    if (existing) {
      logger.info('reservation_idempotent_hit', { idempotency_key, code: existingCode });
      return _publicView(existing);
    }
  }

  // ── PII guard: validate no PII fields ────────────────────────────
  _assertNoPii(params);

  // ── Generate unique code ─────────────────────────────────────────
  const existingCodes = new Set(store.reservations.map(r => r.code));
  const code = generateUniqueCode(existingCodes);

  const now = new Date().toISOString();
  const record = {
    code,
    occasion,
    date,
    slot_start,
    status: 'HELD',
    calendar_event_id: null,
    sheet_row_ref: null,
    idempotency_key: idempotency_key ?? null,
    created_at: now,
    updated_at: now,
  };

  store.reservations.push(record);
  if (idempotency_key) store.idempotencyIndex[idempotency_key] = code;

  _save();

  logger.info('reservation_created', { code, occasion, date, slot_start });
  return _publicView(record);
}

/**
 * Look up a reservation by code.
 * @param {string} code  e.g. 'TABLE-B9K'
 * @returns {Reservation|null}
 */
function lookupReservation(code) {
  const store = _load();
  const r = store.reservations.find(r => r.code === code);
  return r ? _publicView(r) : null;
}

/**
 * Reschedule an existing reservation to a new date and time.
 * Keeps the same code. Status is updated to 'RESCHEDULED'.
 *
 * @param {string} code
 * @param {string} new_date   - 'YYYY-MM-DD'
 * @param {string} new_time   - 'HH:mm'
 * @returns {Reservation|null}  null if code not found
 */
function rescheduleReservation(code, new_date, new_time) {
  const store = _load();
  const idx = store.reservations.findIndex(r => r.code === code);
  if (idx === -1) {
    logger.warn('reservation_not_found', { code, action: 'reschedule' });
    return null;
  }

  _assertNoPii({ date: new_date, slot_start: new_time });

  store.reservations[idx] = {
    ...store.reservations[idx],
    date: new_date,
    slot_start: new_time,
    status: 'RESCHEDULED',
    updated_at: new Date().toISOString(),
  };

  _save();

  logger.info('reservation_rescheduled', { code, new_date, new_time });
  return _publicView(store.reservations[idx]);
}

/**
 * Cancel a reservation. Sets status to 'CANCELLED'. Never deletes the row.
 *
 * @param {string} code
 * @returns {Reservation|null}
 */
function cancelReservation(code) {
  const store = _load();
  const idx = store.reservations.findIndex(r => r.code === code);
  if (idx === -1) {
    logger.warn('reservation_not_found', { code, action: 'cancel' });
    return null;
  }

  store.reservations[idx] = {
    ...store.reservations[idx],
    status: 'CANCELLED',
    updated_at: new Date().toISOString(),
  };

  _save();

  logger.info('reservation_cancelled', { code });
  return _publicView(store.reservations[idx]);
}

/**
 * Update the calendar_event_id and/or sheet_row_ref after MCP writes.
 * Called by Sprint 5 MCP integration.
 *
 * @param {string} code
 * @param {{ calendar_event_id?, sheet_row_ref? }} updates
 */
function updateMcpRefs(code, { calendar_event_id, sheet_row_ref } = {}) {
  const store = _load();
  const idx = store.reservations.findIndex(r => r.code === code);
  if (idx === -1) return;

  if (calendar_event_id !== undefined) store.reservations[idx].calendar_event_id = calendar_event_id;
  if (sheet_row_ref !== undefined)     store.reservations[idx].sheet_row_ref = sheet_row_ref;
  store.reservations[idx].updated_at = new Date().toISOString();
  _save();
}

/**
 * Get all HELD reservations (for inventory counting by Sprint 2 inventory service).
 * @returns {Reservation[]}
 */
function getAllHeld() {
  return _load().reservations.filter(r => r.status === 'HELD' || r.status === 'RESCHEDULED');
}

/**
 * Get all existing codes (for uniqueness check).
 * @returns {string[]}
 */
function getAllCodes() {
  return _load().reservations.map(r => r.code);
}

/**
 * Reset the store (for testing only). Wipes in-memory and disk store.
 */
function _resetForTest(seedReservations = []) {
  _store = { reservations: seedReservations, idempotencyIndex: {} };
  // Build idempotency index from seed data
  for (const r of seedReservations) {
    if (r.idempotency_key) _store.idempotencyIndex[r.idempotency_key] = r.code;
  }
  _save();
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Strip the internal idempotency_key from public-facing objects */
function _publicView(record) {
  const { idempotency_key, ...pub } = record;
  return pub;
}

/** Throw if any value looks like PII */
function _assertNoPii(obj) {
  const EMAIL_RE  = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/;
  const PHONE_RE  = /(\+91|0)?[6-9]\d{9}/;
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string') {
      if (EMAIL_RE.test(v) || PHONE_RE.test(v)) {
        throw new Error(`PII detected in reservation field "${k}". Refusing to store.`);
      }
    }
  }
}

module.exports = {
  createReservation,
  lookupReservation,
  rescheduleReservation,
  cancelReservation,
  updateMcpRefs,
  getAllHeld,
  getAllCodes,
  _resetForTest,
};

