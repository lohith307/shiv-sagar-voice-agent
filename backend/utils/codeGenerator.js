/**
 * codeGenerator.js — Reservation code generator
 *
 * Generates unique codes of the form TABLE-XXX where XXX is 3 uppercase
 * alphanumeric characters. Excludes ambiguous characters: O, 0, I, 1, L
 * so codes are easy to speak and read.
 *
 * Usage:
 *   const { generateUniqueCode } = require('./codeGenerator');
 *   const code = generateUniqueCode(existingCodesSet);  // e.g. 'TABLE-B99' → 'TABLE-B9K'
 */

'use strict';

// Alphabet excluding ambiguous chars: 0, 1, I, L, O
const CHARSET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 3;
const PREFIX = 'TABLE-';
const MAX_ATTEMPTS = 1000; // Guard against infinite loop if store is nearly full

/**
 * Generate a random reservation code.
 * @returns {string}  e.g. 'TABLE-B9K'
 */
function generateCode() {
  let code = PREFIX;
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CHARSET[Math.floor(Math.random() * CHARSET.length)];
  }
  return code;
}

/**
 * Check whether a code is not already in the store.
 * @param {string}        code  - e.g. 'TABLE-B9K'
 * @param {Set|string[]}  existingCodes - Set or Array of existing reservation codes
 * @returns {boolean}
 */
function isCodeUnique(code, existingCodes) {
  if (existingCodes instanceof Set) return !existingCodes.has(code);
  if (Array.isArray(existingCodes)) return !existingCodes.includes(code);
  return true;
}

/**
 * Generate a code guaranteed to be unique within the provided store.
 * @param {Set|string[]} existingCodes
 * @returns {string}
 * @throws {Error} if MAX_ATTEMPTS exhausted (practically impossible for small stores)
 */
function generateUniqueCode(existingCodes) {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const code = generateCode();
    if (isCodeUnique(code, existingCodes)) return code;
  }
  throw new Error(`Could not generate unique code after ${MAX_ATTEMPTS} attempts. Store may be exhausted.`);
}

/**
 * Validate that a string looks like a valid TABLE-XXX code.
 * @param {string} code
 * @returns {boolean}
 */
function isValidCodeFormat(code) {
  if (typeof code !== 'string') return false;
  return /^TABLE-[A-Z2-9]{3}$/.test(code);
}

module.exports = { generateCode, generateUniqueCode, isCodeUnique, isValidCodeFormat, PREFIX, CHARSET };

