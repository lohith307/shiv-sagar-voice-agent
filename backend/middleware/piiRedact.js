/**
 * piiRedact.js — Express middleware for request PII redaction and sanitization
 *
 * Sprint 5 Scope:
 *   - Strips/redacts phone numbers: (\+91|0)?[6-9]\d{9}
 *   - Strips/redacts emails: [a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}
 *   - Sanitizes req.body, req.query, and req.params before routes and logging
 *   - Drops or redacts forbidden fields like "customer_name", "phone", "email"
 */

'use strict';

const EMAIL_RE = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;
const PHONE_RE = /(\+91|0)?[6-9]\d{9}/g;

const FORBIDDEN_KEYS = new Set([
  'phone',
  'phone_number',
  'phonenumber',
  'email',
  'email_address',
  'customer_name',
  'client_name',
  'user_name',
  'contact',
]);

/**
 * Redact PII patterns from a string.
 * @param {string} str
 * @returns {string}
 */
function redactString(str) {
  if (typeof str !== 'string') return str;
  return str
    .replace(EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(PHONE_RE, '[REDACTED_PHONE]');
}

/**
 * Recursively redact strings and forbidden keys in objects or arrays.
 * @param {*} value
 * @returns {*}
 */
function redactObject(value) {
  if (!value) return value;
  if (typeof value === 'string') {
    return redactString(value);
  }
  if (Array.isArray(value)) {
    return value.map(redactObject);
  }
  if (typeof value === 'object') {
    const sanitized = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(k.toLowerCase())) {
        sanitized[k] = '[REDACTED]';
      } else {
        sanitized[k] = redactObject(v);
      }
    }
    return sanitized;
  }
  return value;
}

/**
 * Express middleware to sanitize incoming request parameters and body.
 */
function piiRedactMiddleware(req, res, next) {
  try {
    if (req.body && typeof req.body === 'object') {
      req.body = redactObject(req.body);
    }
    if (req.query && typeof req.query === 'object') {
      req.query = redactObject(req.query);
    }
    if (req.params && typeof req.params === 'object') {
      req.params = redactObject(req.params);
    }
  } catch {
    // If sanitization fails for any reason, do not break the request
  }
  next();
}

module.exports = piiRedactMiddleware;
module.exports.redactString = redactString;
module.exports.redactObject = redactObject;
