/**
 * inventory.js — Mock inventory service
 *
 * Loads inventory.json and provides:
 *   checkAvailability(date, time, occasion) → { available, requested, nearest, reason }
 *
 * "Nearest two slots" algorithm:
 *   Search outward from the requested time in alternating directions
 *   (earlier, later, earlier-2, later-2 …) on the same day.
 *   Tie-break: earlier slot listed first.
 *   If fewer than 2 found on that day: return however many exist + reason = 'limited'.
 *   If 0 found: reason = 'day_full'.
 *
 * Deterministic seeded mode: pass seedReservations[] to override the live store
 * so tests can inject known-occupied slots.
 */

'use strict';

const path = require('path');
const fs   = require('fs');

const INVENTORY_PATH = path.join(__dirname, '..', 'data', 'inventory.json');

// Loaded once; re-read only in test mode
let _config = null;

function _loadConfig() {
  if (!_config) {
    try {
      _config = require('../data/inventory.json');
    } catch {
      _config = JSON.parse(fs.readFileSync(INVENTORY_PATH, 'utf8'));
    }
  }
  return _config;
}

// Valid occasion values (single source of truth)
const OCCASIONS = [
  'Standard Dining',
  'Large Group (6+)',
  'Outdoor/Patio',
  'Special Occasion/Anniversary',
  'Bar/Lounge',
];

/**
 * Check availability for a given date, time and occasion.
 *
 * @param {string} date     - 'YYYY-MM-DD' in IST
 * @param {string} time     - 'HH:mm' in IST (e.g. '20:00')
 * @param {string} occasion - One of the 5 OCCASIONS values
 * @param {Array}  [existingReservations=[]] - Live reservations to count against capacity
 *
 * @returns {{
 *   available: boolean,
 *   requested: string|null,   // the requested slot if it was available
 *   nearest: string[],        // up to 2 nearest available slots (HH:mm)
 *   reason: string            // 'available'|'full'|'day_full'|'limited'|'outside_hours'|'invalid_occasion'
 * }}
 */
function checkAvailability(date, time, occasion, existingReservations = []) {
  const config = _loadConfig();

  // ── Validate occasion ───────────────────────────────────────────────────────
  if (!OCCASIONS.includes(occasion)) {
    return { available: false, requested: null, nearest: [], reason: 'invalid_occasion' };
  }

  // ── Validate blackout dates ─────────────────────────────────────────────────
  const blackouts = config.blackoutDates?.dates ?? [];
  if (blackouts.includes(date)) {
    return { available: false, requested: null, nearest: [], reason: 'day_full' };
  }

  const allSlots = config.slots; // ['11:00', '11:30', … '22:30']

  // ── Check if requested time is a valid slot ─────────────────────────────────
  const normalised = _normaliseTime(time);
  if (!normalised) {
    return { available: false, requested: null, nearest: [], reason: 'outside_hours' };
  }

  // ── Build set of occupied slots for this date+occasion ─────────────────────
  const occupied = _buildOccupiedSet(date, occasion, existingReservations, config);

  // ── Check requested slot ────────────────────────────────────────────────────
  const requestedInGrid = allSlots.includes(normalised);
  const requestedAvailable = requestedInGrid && !occupied.has(normalised);

  if (requestedAvailable) {
    return {
      available: true,
      requested: normalised,
      nearest: [normalised],
      reason: 'available',
    };
  }

  // ── Find nearest available slots ────────────────────────────────────────────
  const nearest = _findNearestSlots(normalised, allSlots, occupied, 2);

  if (nearest.length === 0) {
    return { available: false, requested: null, nearest: [], reason: 'day_full' };
  }

  return {
    available: false,
    requested: null,
    nearest,
    reason: nearest.length < 2 ? 'limited' : 'full',
  };
}

/**
 * Find up to `count` nearest available slots to `targetTime` on the same day.
 * Searches outward alternating earlier/later; tie-breaks by earlier first in result.
 *
 * @param {string}   targetTime - 'HH:mm' (may not be in the slot grid)
 * @param {string[]} allSlots   - Full ordered slot list
 * @param {Set}      occupied   - Occupied slot times
 * @param {number}   count      - Max slots to return
 * @returns {string[]}          - Sorted by time ascending
 */
function _findNearestSlots(targetTime, allSlots, occupied, count) {
  // Convert all slots to minutes-since-midnight for numeric comparison
  const targetMins = _toMinutes(targetTime);
  const available  = allSlots
    .filter(s => !occupied.has(s))
    .map(s => ({ slot: s, mins: _toMinutes(s), dist: Math.abs(_toMinutes(s) - targetMins) }))
    .sort((a, b) => a.dist - b.dist || a.mins - b.mins); // by distance, tie-break earlier

  // Take up to `count` nearest, then re-sort by time ascending
  return available
    .slice(0, count)
    .sort((a, b) => a.mins - b.mins)
    .map(x => x.slot);
}

/**
 * Build a Set of slots that are unavailable for the given date+occasion.
 * A slot is unavailable if:
 *   (a) It is in the alwaysFullSlots config for this occasion, OR
 *   (b) The number of existing reservations for that date+occasion+slot >= capacity
 */
function _buildOccupiedSet(date, occasion, existingReservations, config) {
  const occupied = new Set();

  // (a) Always-full slots from config
  const alwaysFull = config.alwaysFullSlots?.slots?.[occasion] ?? [];
  alwaysFull.forEach(s => occupied.add(s));

  // (b) Count reservations against capacity
  const capacity = config.capacityPerOccasion?.[occasion] ?? 1;

  // Count active reservations per slot
  const countPerSlot = {};
  for (const r of existingReservations) {
    if (r.date === date && r.occasion === occasion && r.status === 'HELD') {
      countPerSlot[r.slot_start] = (countPerSlot[r.slot_start] ?? 0) + 1;
    }
  }

  for (const [slot, count] of Object.entries(countPerSlot)) {
    if (count >= capacity) occupied.add(slot);
  }

  return occupied;
}

/**
 * Normalise a time string to 'HH:mm'.
 * Accepts: '8:00', '08:00', '20:00', '8 pm', '8pm', '8:30pm', '20:30'.
 * Returns null if unparseable.
 */
function _normaliseTime(raw) {
  if (!raw) return null;
  const s = String(raw).trim().toLowerCase();

  // Already HH:mm 24-hour
  if (/^\d{1,2}:\d{2}$/.test(s)) {
    const [h, m] = s.split(':').map(Number);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;
    }
    return null;
  }

  // 12-hour with am/pm
  const match = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/);
  if (match) {
    let h = parseInt(match[1], 10);
    const m = parseInt(match[2] ?? '0', 10);
    const period = match[3];
    if (period === 'pm' && h < 12) h += 12;
    if (period === 'am' && h === 12) h = 0;
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;
    }
  }
  return null;
}

function _toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

// ─── Exports ──────────────────────────────────────────────────────────────────

module.exports = {
  checkAvailability,
  OCCASIONS,
  // Exposed for testing
  _normaliseTime,
  _findNearestSlots,
};

