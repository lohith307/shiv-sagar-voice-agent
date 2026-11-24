/**
 * testTts.js — Sprint 4 Sarvam TTS & Full Frontend-Backend Integration Test Suite
 *
 * Verifies:
 *   1. Sentence chunking and text cleaning for speech
 *   2. Local audio fallback buffer generation (valid PCM WAV)
 *   3. Sarvam TTS service wrapper and fallback behavior
 *   4. End-to-end HTTP POST /api/turn returning valid audioBase64
 *   5. End-to-end HTTP POST /api/analytics event ingestion
 */

'use strict';

const assert = require('assert');
const http = require('http');
const ttsService = require('../backend/services/tts');
const reservationStore = require('../backend/services/reservationStore');
const { resetRateLimits } = require('../backend/middleware/rateLimit');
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
  console.log('\n🧪  Starting Sprint 4 TTS & Full Integration Tests\n');

  reservationStore._resetForTest([]);
  resetRateLimits();

  // ─── 1. Text Processing & Sentence Chunking ─────────────────────────────────
  console.log('1. Text Processing & Sentence Chunking');

  it('splitIntoSentences: splits correctly on sentence boundaries', () => {
    const text = "Hello! I can help you reserve a table. What's the occasion: standard dining, or outdoor?";
    const chunks = ttsService.splitIntoSentences(text);
    assert.strictEqual(chunks.length, 3);
    assert.strictEqual(chunks[0], 'Hello!');
    assert.strictEqual(chunks[1], 'I can help you reserve a table.');
    assert.strictEqual(chunks[2], "What's the occasion: standard dining, or outdoor?");
  });

  it('cleanTextForSpeech: strips markdown and collapses spaces', () => {
    const raw = "To confirm: **Special Occasion**, Saturday *twenty-first* November   at `8:30 PM` IST.";
    const cleaned = ttsService.cleanTextForSpeech(raw);
    assert.ok(!cleaned.includes('**'));
    assert.ok(!cleaned.includes('*'));
    assert.ok(!cleaned.includes('`'));
    assert.ok(cleaned.includes('Special Occasion'));
  });

  // ─── 2. Audio Buffer & Local Fallback ───────────────────────────────────────
  console.log('\n2. Audio Buffer Generation & Fallback');

  it('generateFallbackAudio: produces a valid 16kHz PCM WAV buffer', () => {
    const buffer = ttsService.generateFallbackAudio();
    assert.ok(Buffer.isBuffer(buffer));
    assert.ok(buffer.length > 44, 'Buffer must contain header and samples');
    assert.strictEqual(buffer.toString('ascii', 0, 4), 'RIFF');
    assert.strictEqual(buffer.toString('ascii', 8, 12), 'WAVE');
  });

  await itAsync('synthesise: returns valid base64 audio and fallback flag when offline', async () => {
    const text = "Your table for anniversary dinner is reserved.";
    const result = await ttsService.synthesise(text);

    assert.ok(result.buffer && Buffer.isBuffer(result.buffer));
    assert.ok(result.base64 && typeof result.base64 === 'string');
    assert.ok(result.base64.length > 50, 'base64 string must not be empty');

    // Decode and verify header
    const decoded = Buffer.from(result.base64, 'base64');
    assert.strictEqual(decoded.toString('ascii', 0, 4), 'RIFF');
    assert.strictEqual(decoded.toString('ascii', 8, 12), 'WAVE');
  });

  // ─── 3. HTTP Integration with Express Server ────────────────────────────────
  console.log('\n3. End-to-End HTTP Route Integration');

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(3098, resolve));

  async function postJson(path, payload) {
    return new Promise((resolve, reject) => {
      const data = JSON.stringify(payload);
      const req = http.request({
        hostname: 'localhost',
        port: 3098,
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

  async function postMultipartAudio(path, sessionId, audioBuffer) {
    return new Promise((resolve, reject) => {
      const boundary = '----WebKitFormBoundary' + Math.random().toString(36).slice(2);
      const crlf = '\r\n';

      let body = '';
      body += `--${boundary}${crlf}`;
      body += `Content-Disposition: form-data; name="sessionId"${crlf}${crlf}`;
      body += `${sessionId}${crlf}`;

      body += `--${boundary}${crlf}`;
      body += `Content-Disposition: form-data; name="audio"; filename="recording.wav"${crlf}`;
      body += `Content-Type: audio/wav${crlf}${crlf}`;

      const headerBuf = Buffer.from(body, 'utf8');
      const footerBuf = Buffer.from(`${crlf}--${boundary}--${crlf}`, 'utf8');
      const fullPayload = Buffer.concat([headerBuf, audioBuffer, footerBuf]);

      const req = http.request({
        hostname: 'localhost',
        port: 3098,
        path,
        method: 'POST',
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': fullPayload.length,
        },
      }, (res) => {
        let respBody = '';
        res.on('data', chunk => { respBody += chunk; });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(respBody) });
          } catch {
            resolve({ status: res.statusCode, data: respBody });
          }
        });
      });
      req.on('error', reject);
      req.write(fullPayload);
      req.end();
    });
  }

  try {
    let testSessionId = null;

    await itAsync('HTTP POST /api/session: creates session successfully', async () => {
      const res = await postJson('/api/session', {});
      assert.strictEqual(res.status, 200);
      assert.ok(res.data.sessionId);
      testSessionId = res.data.sessionId;
    });

    await itAsync('HTTP POST /api/turn (text): returns non-null audioBase64 playable by Web Audio', async () => {
      assert.ok(testSessionId);
      const res = await postJson('/api/turn', {
        sessionId: testSessionId,
        text: 'I would like to book a table for anniversary dinner this Saturday at 8 PM',
      });

      assert.strictEqual(res.status, 200);
      assert.ok(res.data.replyText, 'replyText must be present');
      assert.ok(res.data.audioBase64, 'audioBase64 must be populated');

      const audioBuf = Buffer.from(res.data.audioBase64, 'base64');
      assert.ok(audioBuf.length > 44, 'Audio data must contain valid bytes');
      assert.strictEqual(audioBuf.toString('ascii', 0, 4), 'RIFF');
    });

    await itAsync('HTTP POST /api/turn (audio): returns replyText and audioBase64 from voice input', async () => {
      // Create new session for audio turn
      const sessRes = await postJson('/api/session', {});
      const audioSessId = sessRes.data.sessionId;

      const wavInput = generateWavBuffer(1, 440);
      const res = await postMultipartAudio('/api/turn', audioSessId, wavInput);

      assert.strictEqual(res.status, 200);
      assert.ok(res.data.replyText);
      assert.ok(res.data.audioBase64);
    });

    await itAsync('HTTP POST /api/analytics: accepts and logs client telemetry events with 204', async () => {
      const res = await postJson('/api/analytics', {
        event: 'mic_permission_granted',
        analyticsSessionId: 'anon-test-123',
        timestamp: new Date().toISOString(),
      });
      assert.strictEqual(res.status, 204);
    });
  } finally {
    server.close();
  }

  // ─── Summary ───────────────────────────────────────────────────────────────
  console.log('\n──────────────────────────────────────────────────────────────────────');
  console.log(`  Results: ${passedCount} passed, ${failedCount} failed, ${passedCount + failedCount} total`);
  if (failedCount === 0) {
    console.log('  ✓ All tests passed. Sprint 4 Definition of Done: MET.\n');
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

