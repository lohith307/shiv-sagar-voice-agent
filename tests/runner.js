/**
 * runner.js — Scripted dialogue test runner (Sprint 2)
 *
 * Tests call service functions directly — no HTTP, no Gemini, no TTS.
 * Run with: node tests/runner.js
 *
 * Output: coloured PASS/FAIL per scenario, final summary.
 * Exit code 0 = all passed; 1 = any failure.
 */

'use strict';

const path = require('path');
const assert = require('assert');

// ── Load services under test ──────────────────────────────────────────────────
const inventory    = require('../backend/services/inventory');
const store        = require('../backend/services/reservationStore');
const codeGen      = require('../backend/utils/codeGenerator');
const dateUtils    = require('../backend/utils/dateUtils');
const logger       = require('../backend/utils/logger');
const { getToolDefinitions } = require('../backend/tools/definitions');

// ── Load all dialogue scenario files ─────────────────────────────────────────
const dialoguesDir = path.join(__dirname, 'dialogues');
const fs = require('fs');
const scenarioFiles = fs.readdirSync(dialoguesDir)
  .filter(f => f.endsWith('.json'))
  .sort();

const allScenarios = scenarioFiles.flatMap(f =>
  JSON.parse(fs.readFileSync(path.join(dialoguesDir, f), 'utf8'))
);

// ── Colour helpers ────────────────────────────────────────────────────────────
const C = {
  green:  (s) => `\x1b[32m${s}\x1b[0m`,
  red:    (s) => `\x1b[31m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  bold:   (s) => `\x1b[1m${s}\x1b[0m`,
  dim:    (s) => `\x1b[2m${s}\x1b[0m`,
};

// ── Test state ────────────────────────────────────────────────────────────────
let passed = 0;
let failed = 0;
let skipped = 0;
const failures = [];

// ── Saved variables across steps (e.g. $createdCode) ─────────────────────────
let savedVars = {};

// ── Reset store before each test suite run ────────────────────────────────────
function resetStore() {
  store._resetForTest([]);
  savedVars = {};
}

// ═════════════════════════════════════════════════════════════════════════════
// FUNCTION DISPATCH TABLE
// Maps string function names from the dialogue JSON to actual implementations.
// ═════════════════════════════════════════════════════════════════════════════

function dispatch(fn, args) {
  // Resolve $variable references in args
  const resolved = resolveArgs(args);

  switch (fn) {
    // ── Inventory ──────────────────────────────────────────────────────────
    case 'checkAvailability': {
      const { date, time, occasion } = resolved;
      return inventory.checkAvailability(date, time, occasion, store.getAllHeld());
    }

    // ── Reservation store ──────────────────────────────────────────────────
    case 'createReservation':
      return store.createReservation(resolved);

    case 'createReservationExpectError': {
      try {
        store.createReservation(resolved);
        return { threw: false };
      } catch (e) {
        return { threw: true, message: e.message };
      }
    }

    case 'lookupReservation':
      return store.lookupReservation(typeof resolved === 'string' ? resolved : resolved.code);

    case 'rescheduleReservation': {
      const { code, new_date, new_time } = resolved;
      return store.rescheduleReservation(code, new_date, new_time);
    }

    case 'cancelReservation':
      return store.cancelReservation(typeof resolved === 'string' ? resolved : resolved.code);

    // ── Code generator ─────────────────────────────────────────────────────
    case 'generateCode':
      return codeGen.generateCode();

    // ── Date utils ─────────────────────────────────────────────────────────
    case 'isInPast': {
      const { date, time } = resolved;
      return dateUtils.isInPast(date, time);
    }

    case 'isWithinBookingWindow': {
      const { date, nowISO } = resolved;
      const now = nowISO ? _isoToDate(nowISO) : new Date();
      return dateUtils.isWithinBookingWindow(date, now);
    }

    case 'resolveRelativeDate': {
      const { phrase, nowISO } = resolved;
      const now = nowISO ? _isoToDate(nowISO) : new Date();
      return dateUtils.resolveRelativeDate(phrase, now);
    }

    case 'formatForSpeech': {
      const { date, time } = resolved;
      return dateUtils.formatForSpeech(date, time);
    }

    case 'formatCodeForSpeech': {
      const { code } = resolved;
      return dateUtils.formatCodeForSpeech(code);
    }

    // ── Logger ─────────────────────────────────────────────────────────────
    case 'redactPii':
      return logger.redactPii(resolved);

    // ── Assertions ─────────────────────────────────────────────────────────
    case 'assertCodesEqual': {
      const { a, b } = resolved;
      return a === b;
    }

    case 'assertToolsComplete': {
      const tools = getToolDefinitions();
      const names = tools.map(t => t.name);
      return { count: tools.length, names };
    }

    default:
      throw new Error(`Unknown function in test dialogue: "${fn}"`);
  }
}

// ── Resolve $variable references ─────────────────────────────────────────────
function resolveArgs(args) {
  if (typeof args === 'string') {
    return args.startsWith('$') ? (savedVars[args.slice(1)] ?? args) : args;
  }
  if (typeof args === 'object' && args !== null) {
    const out = {};
    for (const [k, v] of Object.entries(args)) {
      out[k] = typeof v === 'string' && v.startsWith('$')
        ? (savedVars[v.slice(1)] ?? v)
        : v;
    }
    return out;
  }
  return args;
}

// ── Assertion engine ──────────────────────────────────────────────────────────
function assertResult(result, expectation, fn) {
  if (expectation === true)  { assert.strictEqual(result, true);  return; }
  if (expectation === false) { assert.strictEqual(result, false); return; }
  if (typeof expectation === 'string') {
    assert.strictEqual(result, expectation);
    return;
  }

  if (typeof expectation === 'object') {
    // Special numeric assertion
    if ('nearestCount' in expectation) {
      assert.ok(Array.isArray(result.nearest), `Expected nearest to be array, got ${typeof result.nearest}`);
      assert.strictEqual(result.nearest.length, expectation.nearestCount,
        `Expected ${expectation.nearestCount} nearest slots, got ${result.nearest.length}: [${result.nearest}]`);
    }

    // Pattern match assertion (for code format)
    if ('matchesPattern' in expectation) {
      const re = new RegExp(expectation.matchesPattern);
      assert.ok(re.test(result), `"${result}" does not match pattern ${expectation.matchesPattern}`);
      return;
    }

    // names array assertion (for tool definitions)
    if ('names' in expectation) {
      for (const name of expectation.names) {
        assert.ok(result.names.includes(name), `Missing tool definition: ${name}`);
      }
      assert.strictEqual(result.count, expectation.count, `Expected ${expectation.count} tools, got ${result.count}`);
      return;
    }

    // Error assertion
    if ('threw' in expectation || fn === 'createReservationExpectError') {
      assert.strictEqual(result.threw, true, 'Expected function to throw but it did not');
      if (typeof expectation === 'string') {
        assert.ok(result.message.includes(expectation), `Error message "${result.message}" should include "${expectation}"`);
      }
      return;
    }

    // General object — check each key in expectation is present in result
    for (const [k, v] of Object.entries(expectation)) {
      if (k === 'nearestCount') continue; // handled above
      assert.ok(result !== null && result !== undefined, `Result is null/undefined for field "${k}"`);
      assert.strictEqual(result[k], v, `Field "${k}": expected "${v}", got "${result[k]}"`);
    }
  }
}

// ── ISO string to Date ────────────────────────────────────────────────────────
function _isoToDate(iso) {
  // "2026-11-17" → Date at midnight UTC representing that IST date
  const [y, m, d] = iso.split('-').map(Number);
  // IST = UTC+5:30, so midnight IST = 18:30 UTC previous day
  return new Date(Date.UTC(y, m - 1, d) - 5.5 * 3600 * 1000);
}

// ═════════════════════════════════════════════════════════════════════════════
// RUN ALL SCENARIOS
// ═════════════════════════════════════════════════════════════════════════════

console.log(C.bold('\n🧪  Shiv Sagar Voice Agent — Sprint 2 Test Suite\n'));
console.log(C.dim(`Loaded ${allScenarios.length} scenarios from ${scenarioFiles.length} file(s): ${scenarioFiles.join(', ')}\n`));
console.log('─'.repeat(70));

for (const scenario of allScenarios) {
  resetStore();
  savedVars = {};

  process.stdout.write(`  ${C.dim(scenario.id.padEnd(45))}`);

  try {
    for (const step of scenario.steps) {
      const result = dispatch(step.fn, step.args);

      // Save result if requested
      if (step.saveAs) {
        // For reservation records, save the code; for direct values save as-is
        savedVars[step.saveAs] = result?.code ?? result;
      }

      // Assert
      assertResult(result, step.expect, step.fn);
    }

    console.log(C.green('PASS'));
    passed++;

  } catch (err) {
    console.log(C.red('FAIL'));
    failures.push({ id: scenario.id, description: scenario.description, error: err.message });
    failed++;
  }
}

console.log('─'.repeat(70));

// ── Summary ───────────────────────────────────────────────────────────────────
const total = passed + failed + skipped;
console.log(C.bold(`\n  Results: ${C.green(passed + ' passed')}, ${failed > 0 ? C.red(failed + ' failed') : '0 failed'}, ${total} total\n`));

if (failures.length > 0) {
  console.log(C.red(C.bold('  Failures:\n')));
  for (const f of failures) {
    console.log(`  ${C.red('✗')} ${C.bold(f.id)}`);
    console.log(`    ${C.dim(f.description)}`);
    console.log(`    ${C.yellow(f.error)}\n`);
  }
}

if (failed === 0) {
  console.log(C.green('  ✓ All tests passed. Sprint 2 Definition of Done: MET.\n'));
  process.exit(0);
} else {
  console.log(C.red(`  ✗ ${failed} test(s) failed. Fix the issues above before proceeding to Sprint 3.\n`));
  process.exit(1);
}

