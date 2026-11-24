/**
 * testSprint6.js — Sprint 6 Hardening, Security, Accessibility & Launch Readiness Test Suite
 *
 * Usage:
 *   node tests/testSprint6.js
 */

'use strict';

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const app = require('../backend/server');
const { validateToolArgs } = require('../backend/services/gemini');

let passedCount = 0;
let failedCount = 0;

function it(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passedCount++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    failedCount++;
  }
}

async function itAsync(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passedCount++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    failedCount++;
  }
}

// Helper to make local HTTP requests against Express app
function makeRequest(server, method, path, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const port = server.address().port;
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path,
      headers,
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, body: data, json });
      });
    });

    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function runSprint6Tests() {
  console.log('\n🧪  Starting Sprint 6 Security, Hardening & Launch Readiness Tests\n');

  // Start temporary test server
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, resolve));

  try {
    // ─── 1. Security Headers & CSP ──────────────────────────────────────────────
    console.log('1. Security Headers & CSP');

    await itAsync('HTTP Headers: Content-Security-Policy is set with strict directives', async () => {
      const res = await makeRequest(server, 'GET', '/api/health');
      assert.strictEqual(res.status, 200);
      assert.ok(res.headers['content-security-policy'], 'CSP header must be present');
      assert.ok(res.headers['content-security-policy'].includes("default-src 'self'"));
      assert.ok(res.headers['content-security-policy'].includes("font-src 'self' https://fonts.gstatic.com"));
    });

    await itAsync('HTTP Headers: X-Content-Type-Options: nosniff and X-Frame-Options: DENY are present', async () => {
      const res = await makeRequest(server, 'GET', '/api/health');
      assert.strictEqual(res.headers['x-content-type-options'], 'nosniff');
      assert.strictEqual(res.headers['x-frame-options'], 'DENY');
    });

    // ─── 2. Sensitive File Access Guards ────────────────────────────────────────
    console.log('\n2. Sensitive File Access Guards');

    await itAsync('File Guard: Direct HTTP access to reservations.json returns 403 Forbidden', async () => {
      const res = await makeRequest(server, 'GET', '/backend/data/reservations.json');
      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.json?.error, 'Access denied');
    });

    await itAsync('File Guard: Direct HTTP access to .env returns 403 Forbidden', async () => {
      const res = await makeRequest(server, 'GET', '/.env');
      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.json?.error, 'Access denied');
    });

    await itAsync('File Guard: Direct HTTP access to secrets directory returns 403 Forbidden', async () => {
      const res = await makeRequest(server, 'GET', '/secrets/service-account.json');
      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.json?.error, 'Access denied');
    });

    // ─── 3. Strict Tool Schema & Parameter Validation ───────────────────────────
    console.log('\n3. Strict Tool Schema & Parameter Validation');

    it('validateToolArgs: accepts valid TABLE-XXX code for lookup and cancel', () => {
      const lookupValid = validateToolArgs('lookup_reservation', { code: 'TABLE-B99' });
      assert.strictEqual(lookupValid.valid, true);

      const cancelValid = validateToolArgs('cancel_reservation', { code: 'TABLE-3ET' });
      assert.strictEqual(cancelValid.valid, true);
    });

    it('validateToolArgs: rejects malformed codes or injection payloads', () => {
      const malformed = validateToolArgs('lookup_reservation', { code: 'TABLE-000' }); // 0 is invalid ambiguous char
      assert.strictEqual(malformed.valid, false);
      assert.ok(malformed.error.includes('Valid reservation code'));

      const injection = validateToolArgs('lookup_reservation', { code: "TABLE-AAA'; DROP TABLE;" });
      assert.strictEqual(injection.valid, false);
    });

    it('validateToolArgs: enforces strict date and time regexes', () => {
      const invalidDate = validateToolArgs('check_availability', {
        date: '28-11-2026', // wrong format
        time: '19:00',
        occasion: 'Standard Dining',
      });
      assert.strictEqual(invalidDate.valid, false);

      const invalidTime = validateToolArgs('check_availability', {
        date: '2026-11-28',
        time: '7 PM', // must be 24-hr HH:mm
        occasion: 'Standard Dining',
      });
      assert.strictEqual(invalidTime.valid, false);
    });

    // ─── 4. In-Character Error Messages & UX Polish ─────────────────────────────
    console.log('\n4. In-Character Error Messages & UX Polish');

    await itAsync('Error UX: Expired or missing session returns friendly in-character message', async () => {
      const res = await makeRequest(server, 'POST', '/api/turn', {
        'Content-Type': 'application/json',
      }, JSON.stringify({
        sessionId: 'ss-non-existent-999',
        text: 'hello',
      }));

      assert.strictEqual(res.status, 404);
      assert.ok(res.json?.replyText.includes('disconnected'));
      assert.ok(res.json?.replyText.includes('start a fresh reservation'));
    });

    // ─── 5. Frontend Accessibility & Semantic Markup Audit ─────────────────────
    console.log('\n5. Frontend Accessibility & Semantic Markup Audit');

    it('Accessibility: voice-agent.html has role="log" and aria-live="polite" on transcript', () => {
      const htmlPath = path.join(__dirname, '..', 'frontend', 'voice-agent.html');
      const html = fs.readFileSync(htmlPath, 'utf8');

      assert.ok(html.includes('role="log"'), 'Transcript scroll area must have role="log"');
      assert.ok(html.includes('aria-live="polite"'), 'Transcript scroll area must have aria-live="polite"');
      assert.ok(html.includes('aria-label='), 'Must contain aria-labels for buttons');
      assert.ok(html.includes('font-headline') && html.includes('Merriweather'), 'Merriweather heading font specified');
      assert.ok(html.includes('font-body') && html.includes('Inter'), 'Inter body font specified');
    });

    it('Accessibility: index.html has high-contrast saffron FAB and responsive tags', () => {
      const htmlPath = path.join(__dirname, '..', 'frontend', 'index.html');
      const html = fs.readFileSync(htmlPath, 'utf8');

      assert.ok(html.includes('name="viewport"'), 'Must have responsive viewport tag');
      assert.ok(html.includes('aria-label="Reserve a table using voice agent"'), 'FAB must have aria-label');
      assert.ok(html.includes('bg-saffron'), 'FAB must use design system saffron color');
    });

    it('Runbook: docs/runbook.md exists and covers all operational procedures', () => {
      const runbookPath = path.join(__dirname, '..', 'docs', 'runbook.md');
      assert.ok(fs.existsSync(runbookPath), 'docs/runbook.md must exist');
      const content = fs.readFileSync(runbookPath, 'utf8');

      assert.ok(content.includes('Door Check-in Procedure'));
      assert.ok(content.includes('15-Minute Hold Policy'));
      assert.ok(content.includes('Handling "Code Not Found"'));
      assert.ok(content.includes('Zero Diner PII Storage'));
    });

  } finally {
    server.close();
  }

  // ─── Summary ───────────────────────────────────────────────────────────────
  console.log('\n──────────────────────────────────────────────────────────────────────');
  console.log(`  Results: ${passedCount} passed, ${failedCount} failed, ${passedCount + failedCount} total`);
  if (failedCount === 0) {
    console.log('  ✓ All tests passed. Sprint 6 Definition of Done: MET.\n');
  } else {
    console.error(`  ✗ ${failedCount} test(s) failed.\n`);
    process.exit(1);
  }
}

if (require.main === module) {
  runSprint6Tests().catch(err => {
    console.error('Test runner fatal error:', err);
    process.exit(1);
  });
}

module.exports = { runSprint6Tests };

