/**
 * definitions.js — Gemini function-calling tool definitions
 *
 * All 5 tools the LLM may call, with parameter schemas matching PRD Section 16.
 * Used by: backend/services/gemini.js (Sprint 3+)
 * Also used by: tests/runner.js for validation
 *
 * Format: Google AI SDK FunctionDeclaration objects
 * https://ai.google.dev/api/generate-content#v1beta.FunctionDeclaration
 */

'use strict';

const OCCASION_ENUM = [
  'Standard Dining',
  'Large Group (6+)',
  'Outdoor/Patio',
  'Special Occasion/Anniversary',
  'Bar/Lounge',
];

const TOOL_DEFINITIONS = [
  {
    name: 'check_availability',
    description: [
      'Check the mock inventory to see whether a specific date, time (IST), and dining occasion is available.',
      'Returns whether the requested slot is free, and up to two nearest available alternatives on the same day.',
      'Call this BEFORE create_reservation to avoid booking blind.',
      'Do NOT call this after the user has already confirmed a slot — go straight to create_reservation.',
    ].join(' '),
    parameters: {
      type: 'OBJECT',
      properties: {
        date: {
          type: 'STRING',
          description: 'The requested date in ISO format YYYY-MM-DD (IST). Must be resolved from relative phrases before calling.',
        },
        time: {
          type: 'STRING',
          description: 'The requested time in 24-hour HH:mm format (IST), e.g. "20:00" for 8 PM.',
        },
        occasion: {
          type: 'STRING',
          enum: OCCASION_ENUM,
          description: 'The dining occasion. Must be one of the five valid occasion values.',
        },
      },
      required: ['date', 'time', 'occasion'],
    },
  },

  {
    name: 'create_reservation',
    description: [
      'Create a new table reservation. ONLY call this after the user has given EXPLICIT confirmation (e.g. "Yes", "Book it", "Go ahead").',
      'Never call this speculatively or before confirmation.',
      'The function generates a unique reservation code, creates a Google Calendar tentative hold, and appends to the Daily Reservation Log.',
      'Returns the reservation record including the code.',
    ].join(' '),
    parameters: {
      type: 'OBJECT',
      properties: {
        date: {
          type: 'STRING',
          description: 'Confirmed booking date in YYYY-MM-DD (IST).',
        },
        time: {
          type: 'STRING',
          description: 'Confirmed booking time in HH:mm 24-hour (IST), e.g. "20:30".',
        },
        occasion: {
          type: 'STRING',
          enum: OCCASION_ENUM,
          description: 'Confirmed dining occasion.',
        },
        idempotency_key: {
          type: 'STRING',
          description: [
            'A unique key for this booking attempt, used to prevent duplicate bookings if the user double-taps or retries.',
            'Combine the sessionId and a turn counter, e.g. "sess-abc123-turn-4".',
            'The same key always returns the same reservation.',
          ].join(' '),
        },
      },
      required: ['date', 'time', 'occasion', 'idempotency_key'],
    },
  },

  {
    name: 'lookup_reservation',
    description: [
      'Look up an existing reservation by its code (e.g. "TABLE-B9K").',
      'Use this at the start of a reschedule or cancel flow to retrieve the current booking details.',
      'Returns null if the code is not found.',
    ].join(' '),
    parameters: {
      type: 'OBJECT',
      properties: {
        code: {
          type: 'STRING',
          description: 'The reservation code provided by the user, e.g. "TABLE-B9K". Normalise to uppercase before calling.',
        },
      },
      required: ['code'],
    },
  },

  {
    name: 'reschedule_reservation',
    description: [
      'Move an existing reservation to a new date and time. Keeps the same reservation code.',
      'ONLY call this after the user has given EXPLICIT confirmation of the new slot.',
      'Run check_availability for the new slot first.',
      'Updates the Google Calendar event and the Daily Reservation Log row.',
    ].join(' '),
    parameters: {
      type: 'OBJECT',
      properties: {
        code: {
          type: 'STRING',
          description: 'The existing reservation code, e.g. "TABLE-B9K".',
        },
        new_date: {
          type: 'STRING',
          description: 'New booking date in YYYY-MM-DD (IST).',
        },
        new_time: {
          type: 'STRING',
          description: 'New booking time in HH:mm 24-hour (IST).',
        },
      },
      required: ['code', 'new_date', 'new_time'],
    },
  },

  {
    name: 'cancel_reservation',
    description: [
      'Cancel an existing reservation identified by its code.',
      'ONLY call this after the user has given EXPLICIT confirmation that they want to cancel.',
      'Marks the reservation as CANCELLED in the store, deletes the Google Calendar hold, and updates the log row.',
      'The row is never deleted — it is kept as an audit trail with status CANCELLED.',
    ].join(' '),
    parameters: {
      type: 'OBJECT',
      properties: {
        code: {
          type: 'STRING',
          description: 'The reservation code to cancel, e.g. "TABLE-B9K".',
        },
      },
      required: ['code'],
    },
  },
];

/**
 * Returns the tool definitions in the format expected by the Google AI SDK.
 * Wrap in a tools array for the generateContent call.
 *
 * Usage (Sprint 3):
 *   const { getToolDefinitions } = require('./definitions');
 *   const tools = [{ functionDeclarations: getToolDefinitions() }];
 */
function getToolDefinitions() {
  return TOOL_DEFINITIONS;
}

/**
 * Validate that a tool name is known.
 * @param {string} name
 * @returns {boolean}
 */
function isKnownTool(name) {
  return TOOL_DEFINITIONS.some(t => t.name === name);
}

module.exports = { getToolDefinitions, isKnownTool, TOOL_DEFINITIONS, OCCASION_ENUM };

