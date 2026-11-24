/**
 * session.js — POST /api/session
 *
 * Creates a new conversation session and returns a sessionId.
 * Session state is held in-memory (Map) with a 30-minute inactivity timeout.
 *
 * Sprint 1: returns a mock session immediately.
 * Sprint 3: wired to real Gemini conversation history.
 */

const { Router } = require('express');
const { v4: uuidv4 } = require('uuid');
const logger = require('../utils/logger');
const { ipSessionLimiter } = require('../middleware/rateLimit');

const router = Router();

// In-memory session store: Map<sessionId, SessionObject>
// Exported so other routes (turn.js) can access it
const sessions = new Map();

const SESSION_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

/**
 * @typedef {Object} Session
 * @property {string}   sessionId
 * @property {Array}    conversationHistory  - [{role, parts}] for Gemini
 * @property {Object}   currentSlots         - Partially filled slot data during dialogue
 * @property {string}   createdAt
 * @property {string}   lastActivityAt
 * @property {NodeJS.Timeout} _timeoutHandle
 */

/**
 * POST /api/session
 * Body: (empty)
 * Response: { sessionId: string }
 */
router.post('/', ipSessionLimiter, (req, res) => {
  const sessionId = 'ss-' + uuidv4().replace(/-/g, '').slice(0, 12);

  const session = {
    sessionId,
    conversationHistory: [],
    currentSlots: {
      intent: null,
      occasion: null,
      date: null,
      time: null,
      reservationCode: null,
    },
    idempotencyKeys: new Set(),
    createdAt: new Date().toISOString(),
    lastActivityAt: new Date().toISOString(),
    _timeoutHandle: null,
  };

  _resetTimeout(session);
  sessions.set(sessionId, session);

  logger.info('session_created', { sessionId });

  res.json({ sessionId });
});

/**
 * Reset the inactivity timeout for a session.
 * When it fires, clean up the session from the Map.
 */
function _resetTimeout(session) {
  if (session._timeoutHandle) clearTimeout(session._timeoutHandle);
  session._timeoutHandle = setTimeout(() => {
    sessions.delete(session.sessionId);
    logger.info('session_expired', { sessionId: session.sessionId });
  }, SESSION_TIMEOUT_MS);
}

/**
 * Touch a session's lastActivityAt and reset its timeout.
 * Called by turn.js on each turn.
 */
function touchSession(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) return null;
  session.lastActivityAt = new Date().toISOString();
  _resetTimeout(session);
  return session;
}

module.exports = router;
module.exports.sessions = sessions;
module.exports.touchSession = touchSession;

