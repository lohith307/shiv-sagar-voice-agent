/**
 * logger.js — Structured JSON logger with PII redaction
 *
 * Outputs one JSON object per line to stdout.
 * Sprint 5 adds PII redaction middleware; this module handles log-level redaction.
 */

const PII_PATTERNS = [
  // Indian mobile numbers: 10 digits starting with 6-9, optionally prefixed +91 or 0
  /(\+91|0)?[6-9]\d{9}/g,
  // Email addresses
  /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g,
];

function redactPii(str) {
  if (typeof str !== 'string') return str;
  let result = str;
  for (const pattern of PII_PATTERNS) {
    result = result.replace(pattern, '[REDACTED]');
  }
  return result;
}

function _redactObj(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string') out[k] = redactPii(v);
    else if (typeof v === 'object') out[k] = _redactObj(v);
    else out[k] = v;
  }
  return out;
}

function _log(level, event, data = {}) {
  const entry = {
    level,
    event,
    timestamp: new Date().toISOString(),
    ..._redactObj(data),
  };
  if (level === 'error') {
    console.error(JSON.stringify(entry));
  } else {
    console.log(JSON.stringify(entry));
  }
}

module.exports = {
  info:  (event, data) => _log('info',  event, data),
  warn:  (event, data) => _log('warn',  event, data),
  error: (event, data) => _log('error', event, data),
  debug: (event, data) => _log('debug', event, data),
  redactPii,
};

