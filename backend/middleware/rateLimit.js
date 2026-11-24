/**
 * rateLimit.js — In-memory rate limiting middleware
 *
 * Enforces:
 *   - Max 5 turns per session (MAX_TURNS_PER_SESSION)
 *   - Max 20 sessions per IP per hour (MAX_SESSIONS_PER_IP_PER_HOUR)
 */

'use strict';

const logger = require('../utils/logger');

const MAX_TURNS_PER_SESSION = parseInt(process.env.MAX_TURNS_PER_SESSION || '5', 10);
const MAX_SESSIONS_PER_IP_PER_HOUR = parseInt(process.env.MAX_SESSIONS_PER_IP_PER_HOUR || '20', 10);
const ONE_HOUR_MS = 60 * 60 * 1000;

// In-memory counters
const _sessionTurns = new Map(); // sessionId -> number of turns
const _ipSessions = new Map();   // ip -> Array<timestamp>
const _sessionToIp = new Map();  // sessionId -> ip

/**
 * Middleware to check session turn rate limit (used on POST /api/turn).
 */
function sessionTurnLimiter(req, res, next) {
  const sessionId = req.body?.sessionId || req.query?.sessionId;
  if (!sessionId) {
    return next(); // Missing sessionId will be handled by route
  }

  const currentCount = _sessionTurns.get(sessionId) || 0;
  if (currentCount >= MAX_TURNS_PER_SESSION) {
    logger.warn('rate_limit_exceeded_session', { sessionId, turns: currentCount });
    return res.status(429).json({
      error: 'Rate limit exceeded: maximum turns per session reached.',
      replyText: 'You have reached the maximum turns for this session. Please start a new session.',
      maxTurns: MAX_TURNS_PER_SESSION,
    });
  }

  // Increment turn count
  _sessionTurns.set(sessionId, currentCount + 1);
  next();
}

/**
 * Middleware to track and limit sessions per IP per hour (used on POST /api/session).
 */
function ipSessionLimiter(req, res, next) {
  const ip = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const now = Date.now();

  const timestamps = (_ipSessions.get(ip) || []).filter(ts => (now - ts) < ONE_HOUR_MS);

  if (timestamps.length >= MAX_SESSIONS_PER_IP_PER_HOUR) {
    logger.warn('rate_limit_exceeded_ip', { ip, sessionsInLastHour: timestamps.length });
    return res.status(429).json({
      error: 'Rate limit exceeded: too many sessions started from this IP address.',
      replyText: 'Too many sessions have been started. Please try again later.',
      maxSessionsPerHour: MAX_SESSIONS_PER_IP_PER_HOUR,
    });
  }

  timestamps.push(now);
  _ipSessions.set(ip, timestamps);
  next();
}

/**
 * Decrement or reset session turns (useful for tests or error rollbacks).
 */
function decrementTurn(sessionId) {
  const currentCount = _sessionTurns.get(sessionId) || 0;
  if (currentCount > 0) {
    _sessionTurns.set(sessionId, currentCount - 1);
  }
}

/**
 * Reset all rate limiting state (for testing).
 */
function resetRateLimits() {
  _sessionTurns.clear();
  _ipSessions.clear();
  _sessionToIp.clear();
}

/**
 * Get current turn count for a session (for testing).
 */
function getSessionTurnCount(sessionId) {
  return _sessionTurns.get(sessionId) || 0;
}

module.exports = {
  sessionTurnLimiter,
  ipSessionLimiter,
  decrementTurn,
  resetRateLimits,
  getSessionTurnCount,
  MAX_TURNS_PER_SESSION,
  MAX_SESSIONS_PER_IP_PER_HOUR,
};

