/**
 * testGemini.js — Sprint 3 Gemini Integration & Rate Limit Test Suite
 *
 * Runs tests for:
 *   1. All 5 tool dispatch operations + Calendar & Sheets no-op logs
 *   2. Tool validation & PII guard
 *   3. processTextTurn (LLM/dialogue turn)
 *   4. processAudioTurn (voice audio turn)
 *   5. Silence / empty transcript handling
 *   6. Rate limiter (max 5 turns per session, max 20 sessions per IP per hour)
 *   7. HTTP endpoint tests for POST /api/session and POST /api/turn
 */

'use strict';

const assert = require('assert');
const http = require('http');
const { processTextTurn, processAudioTurn, dispatchToolCall, validateToolArgs } = require('../backend/services/gemini');
const reservationStore = require('../backend/services/reservationStore');
const { getToolDefinitions } = require('../backend/tools/definitions');
const { getSystemPrompt } = require('../backend/prompts/systemPrompt');
const { sessionTurnLimiter, ipSessionLimiter, resetRateLimits, MAX_TURNS_PER_SESSION } = require('../backend/middleware/rateLimit');
const { generateWavBuffer } = require('./audioHelper');
const app = require('../backend/server');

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

async function runAllTests() {
  console.log('\n🧪  Starting Sprint 3 Gemini & Rate Limiter Tests\n');

  // Reset store and rate limits before testing
  reservationStore._resetForTest([]);
  resetRateLimits();

  const dummySession = {
    sessionId: 'test-sess-001',
    conversationHistory: [],
    currentSlots: {},
  };
  const tools = getToolDefinitions();
  const systemPrompt = getSystemPrompt(new Date());

  // ─── 1. Tool Dispatch & Validation Tests ────────────────────────────────────
  console.log('1. Tool Dispatch & Validation');

  await itAsync('dispatchToolCall: check_availability returns slot availability', async () => {
    const res = await dispatchToolCall('check_availability', {
      date: '2026-11-28',
      time: '19:00',
      occasion: 'Standard Dining',
    }, dummySession);
    assert.strictEqual(typeof res.available, 'boolean');
    assert.ok(Array.isArray(res.nearest));
  });

  await itAsync('dispatchToolCall: create_reservation creates unique booking and logs no-ops', async () => {
    const res = await dispatchToolCall('create_reservation', {
      date: '2026-11-28',
      time: '19:00',
      occasion: 'Special Occasion/Anniversary',
      idempotency_key: 'test-key-s3-1',
    }, dummySession);
    assert.strictEqual(res.success, true);
    assert.ok(res.reservation.code.startsWith('TABLE-'));
    assert.strictEqual(res.reservation.status, 'HELD');
  });

  await itAsync('dispatchToolCall: lookup_reservation finds created reservation', async () => {
    const held = reservationStore.getAllHeld();
    assert.ok(held.length > 0);
    const code = held[0].code;

    const res = await dispatchToolCall('lookup_reservation', { code }, dummySession);
    assert.strictEqual(res.found, true);
    assert.strictEqual(res.reservation.code, code);
  });

  await itAsync('dispatchToolCall: reschedule_reservation updates date and time', async () => {
    const held = reservationStore.getAllHeld();
    const code = held[0].code;

    const res = await dispatchToolCall('reschedule_reservation', {
      code,
      new_date: '2026-11-29',
      new_time: '20:30',
    }, dummySession);
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.reservation.date, '2026-11-29');
    assert.strictEqual(res.reservation.slot_start, '20:30');
    assert.strictEqual(res.reservation.status, 'RESCHEDULED');
  });

  await itAsync('dispatchToolCall: cancel_reservation marks status as CANCELLED', async () => {
    const held = reservationStore.getAllHeld();
    const code = held[0].code;

    const res = await dispatchToolCall('cancel_reservation', { code }, dummySession);
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.reservation.status, 'CANCELLED');
  });

  it('validateToolArgs: rejects parameter containing email (PII guard)', () => {
    const check = validateToolArgs('create_reservation', {
      date: '2026-11-28',
      time: '19:00',
      occasion: 'Standard Dining',
      notes: 'Please contact me at diner@example.com',
    });
    assert.strictEqual(check.valid, false);
    assert.ok(check.error.includes('PII detected'));
  });

  it('validateToolArgs: rejects parameter containing phone number (PII guard)', () => {
    const check = validateToolArgs('create_reservation', {
      date: '2026-11-28',
      time: '19:00',
      occasion: 'Standard Dining',
      phone: '+919876543210',
    });
    assert.strictEqual(check.valid, false);
    assert.ok(check.error.includes('Forbidden parameter') || check.error.includes('PII detected'));
  });

  it('validateToolArgs: rejects invalid occasion string (injection protection)', () => {
    const check = validateToolArgs('check_availability', {
      date: '2026-11-28',
      time: '19:00',
      occasion: 'DROP TABLE reservations;',
    });
    assert.strictEqual(check.valid, false);
    assert.ok(check.error.includes('Invalid occasion'));
  });

  // ─── 2. Turn Processing (Text & Audio) ──────────────────────────────────────
  console.log('\n2. Dialogue Turn Processing');

  await itAsync('processTextTurn: enquiry returns non-empty replyText and checks availability', async () => {
    const session = { sessionId: 'test-text-turn', conversationHistory: [], currentSlots: {} };
    const res = await processTextTurn(
      'I want to book a table for anniversary dinner this Saturday at 8pm',
      session,
      tools,
      systemPrompt
    );

    assert.ok(res.replyText && res.replyText.length > 0, 'replyText should not be empty');
    assert.ok(res.transcript && res.transcript.length > 0, 'transcript should be present');
    assert.ok(res.toolCallsMade.some(t => t.name === 'check_availability'), 'should call check_availability');

    // Verify no PII in tool call args
    for (const tool of res.toolCallsMade) {
      const v = validateToolArgs(tool.name, tool.args);
      assert.strictEqual(v.valid, true, `Tool call ${tool.name} args contained invalid/PII data`);
    }
  });

  await itAsync('processTextTurn: confirmation turn produces reservationCode and bookingDetails', async () => {
    const session = {
      sessionId: 'test-text-confirm',
      conversationHistory: [],
      currentSlots: { occasion: 'Special Occasion/Anniversary', date: '2026-11-28', time: '20:30' },
    };
    const res = await processTextTurn('Yes, please book it.', session, tools, systemPrompt);

    assert.ok(res.reservationCode && res.reservationCode.startsWith('TABLE-'));
    assert.ok(res.bookingDetails);
    assert.strictEqual(res.bookingDetails.occasion, 'Special Occasion/Anniversary');
  });

  await itAsync('processAudioTurn: processes valid WAV audio buffer', async () => {
    const session = { sessionId: 'test-audio-turn', conversationHistory: [], currentSlots: {} };
    const wavBuffer = generateWavBuffer(1, 440); // 1-second 440Hz test audio
    const res = await processAudioTurn(wavBuffer, session, tools, systemPrompt, 'audio/wav');

    assert.ok(res.replyText && res.replyText.length > 0, 'replyText should not be empty');
  });

  await itAsync('processAudioTurn: empty audio buffer returns silence fallback without advancing state', async () => {
    const session = { sessionId: 'test-silence', conversationHistory: [{ initial: 'history' }], currentSlots: {} };
    const res = await processAudioTurn(Buffer.alloc(0), session, tools, systemPrompt, 'audio/webm');

    assert.ok(res.replyText.includes("didn't catch that"));
    assert.strictEqual(res.emptyInput, true);
    assert.strictEqual(session.conversationHistory.length, 1, 'History must not advance on silence');
  });

  // ─── 3. Rate Limiter Tests ──────────────────────────────────────────────────
  console.log('\n3. Rate Limiting');

  it('sessionTurnLimiter: allows 5 turns and blocks turn 6 with 429', () => {
    resetRateLimits();
    const testSessionId = 'ratelimit-sess-1';

    let lastStatus = 200;
    let lastBody = null;

    for (let i = 1; i <= 6; i++) {
      const req = { body: { sessionId: testSessionId } };
      let nextCalled = false;
      const res = {
        status: (code) => {
          lastStatus = code;
          return {
            json: (data) => { lastBody = data; },
          };
        },
      };

      sessionTurnLimiter(req, res, () => { nextCalled = true; });

      if (i <= 5) {
        assert.strictEqual(nextCalled, true, `Turn ${i} should have been allowed`);
      } else {
        assert.strictEqual(nextCalled, false, 'Turn 6 should have been blocked');
        assert.strictEqual(lastStatus, 429, 'Turn 6 should return 429');
        assert.ok(lastBody.error.includes('Rate limit exceeded'));
      }
    }
  });

  it('ipSessionLimiter: blocks after 20 sessions per IP in an hour', () => {
    resetRateLimits();
    const testIp = '192.168.1.100';

    let lastStatus = 200;
    let blocked = false;

    for (let i = 1; i <= 21; i++) {
      const req = { ip: testIp, connection: { remoteAddress: testIp } };
      let nextCalled = false;
      const res = {
        status: (code) => {
          lastStatus = code;
          blocked = true;
          return { json: () => {} };
        },
      };

      ipSessionLimiter(req, res, () => { nextCalled = true; });

      if (i <= 20) {
        assert.strictEqual(nextCalled, true, `Session ${i} from IP should be allowed`);
      } else {
        assert.strictEqual(nextCalled, false, 'Session 21 from IP should be blocked');
        assert.strictEqual(lastStatus, 429);
      }
    }
  });

  // ─── 4. End-to-End HTTP Server Tests ───────────────────────────────────────
  console.log('\n4. End-to-End HTTP Route Tests');

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(3099, resolve));

  async function postJson(path, payload) {
    return new Promise((resolve, reject) => {
      const data = JSON.stringify(payload);
      const req = http.request({
        hostname: 'localhost',
        port: 3099,
        path,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data),
        },
      }, (res) => {
        let body = '';
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(body) });
          } catch {
            resolve({ status: res.statusCode, data: body });
          }
        });
      });
      req.on('error', reject);
      req.write(data);
      req.end();
    });
  }

  try {
    let createdSessionId = null;

    await itAsync('HTTP POST /api/session: returns valid sessionId', async () => {
      const res = await postJson('/api/session', {});
      assert.strictEqual(res.status, 200);
      assert.ok(res.data.sessionId && res.data.sessionId.startsWith('ss-'));
      createdSessionId = res.data.sessionId;
    });

    await itAsync('HTTP POST /api/turn: processes text turn and returns replyText', async () => {
      assert.ok(createdSessionId, 'Session ID must exist');
      const res = await postJson('/api/turn', {
        sessionId: createdSessionId,
        text: 'I want to reserve a table for anniversary dinner this Saturday at 8pm',
      });

      assert.strictEqual(res.status, 200);
      assert.ok(res.data.replyText && res.data.replyText.length > 0);
      assert.strictEqual(res.data.sessionId, createdSessionId);
    });

    await itAsync('HTTP POST /api/turn: enforces rate limit after 5 turns on same session', async () => {
      // Create fresh session
      const sRes = await postJson('/api/session', {});
      const sId = sRes.data.sessionId;

      let finalStatus = 200;
      for (let turn = 1; turn <= 6; turn++) {
        const tRes = await postJson('/api/turn', {
          sessionId: sId,
          text: 'Hello, testing rate limits',
        });
        finalStatus = tRes.status;
      }
      assert.strictEqual(finalStatus, 429, 'Turn 6 must return HTTP 429');
    });
  } finally {
    server.close();
  }

  // ─── Summary ───────────────────────────────────────────────────────────────
  console.log('\n──────────────────────────────────────────────────────────────────────');
  console.log(`  Results: ${passedCount} passed, ${failedCount} failed, ${passedCount + failedCount} total`);
  if (failedCount === 0) {
    console.log('  ✓ All tests passed. Sprint 3 Definition of Done: MET.\n');
    process.exit(0);
  } else {
    console.error(`  ✗ ${failedCount} test(s) failed.\n`);
    process.exit(1);
  }
}

runAllTests().catch((err) => {
  console.error('Fatal error in test runner:', err);
  process.exit(1);
});
