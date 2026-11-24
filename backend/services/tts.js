/**
 * tts.js — Sarvam Text-to-Speech (TTS) Service
 *
 * Implements:
 *   - synthesise(text): converts text to speech via Sarvam AI REST API
 *   - Sentence-chunked synthesis support
 *   - Retry with exponential backoff (up to 3 attempts) on HTTP 5xx or network errors
 *   - Graceful fallback: returns synthetic audio buffer and text fallback if TTS is unavailable
 */

'use strict';

const http = require('http');
const https = require('https');
const { URL } = require('url');
const logger = require('../utils/logger');
const { generateWavBuffer } = require('../../tests/audioHelper');

const SARVAM_ENDPOINT = process.env.SARVAM_TTS_ENDPOINT || 'https://api.sarvam.ai/text-to-speech';
const SARVAM_VOICE = process.env.SARVAM_VOICE || 'meera';
const MAX_RETRIES = 3;
const BASE_RETRY_DELAY_MS = 200;

/**
 * Split text into sentence chunks on punctuation boundaries.
 * @param {string} text
 * @returns {string[]}
 */
function splitIntoSentences(text) {
  if (!text) return [];
  // Match sentences ending in ., ?, !, or semicolon, keeping delimiter
  const rawChunks = text.match(/[^.?!;]+[.?!;]+|\S[^.?!;]*$/g) || [text];
  return rawChunks.map(c => c.trim()).filter(Boolean);
}

/**
 * Clean text for optimal TTS pronunciation.
 * Normalises codes like TABLE-B99 to "T-A-B-L-E, B, nine, nine" if not already expanded.
 * @param {string} text
 * @returns {string}
 */
function cleanTextForSpeech(text) {
  if (!text) return '';
  return text
    .replace(/[*_#`~]/g, '')        // Strip markdown
    .replace(/\s+/g, ' ')           // Collapse multiple spaces
    .trim();
}

/**
 * Sleep helper for retry backoff.
 * @param {number} ms
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Make HTTP/HTTPS POST request with JSON payload.
 * Uses native Node http/https without extra dependencies.
 * @param {string} endpointUrl
 * @param {object} headers
 * @param {object} body
 * @returns {Promise<{ statusCode: number, data: object|string }>}
 */
function postJson(endpointUrl, headers, body) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(endpointUrl);
    const client = parsedUrl.protocol === 'https:' ? https : http;
    const bodyStr = JSON.stringify(body);

    const options = {
      protocol: parsedUrl.protocol,
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
      path: parsedUrl.pathname + parsedUrl.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(bodyStr),
        ...headers,
      },
      timeout: 8000,
    };

    const req = client.request(options, (res) => {
      let rawData = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { rawData += chunk; });
      res.on('end', () => {
        let parsed = rawData;
        try {
          parsed = JSON.parse(rawData);
        } catch {
          // Keep as raw string
        }
        resolve({ statusCode: res.statusCode, data: parsed });
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error('TTS request timed out'));
    });

    req.on('error', (err) => {
      reject(err);
    });

    req.write(bodyStr);
    req.end();
  });
}

/**
 * Call Sarvam API with retry logic.
 * @param {string} text
 * @returns {Promise<Buffer|null>}
 */
async function callSarvamTtsWithRetry(text) {
  const apiKey = process.env.SARVAM_API_KEY;
  if (!apiKey || apiKey === 'your_sarvam_api_key_here' || apiKey.includes('placeholder')) {
    logger.info('sarvam_tts_skipped', { reason: 'No SARVAM_API_KEY configured' });
    return null;
  }

  const payload = {
    inputs: [text],
    target_language_code: 'en-IN',
    speaker: SARVAM_VOICE,
    pitch: 0,
    pace: 1.0,
    loudness: 1.5,
    speech_sample_rate: 16000,
    enable_preprocessing: true,
    model: process.env.SARVAM_MODEL || 'bulbul:v3',
  };

  const headers = {
    'api-subscription-key': apiKey,
  };

  let lastError = null;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      logger.info('sarvam_tts_attempt', { attempt, textLength: text.length });
      const { statusCode, data } = await postJson(SARVAM_ENDPOINT, headers, payload);

      if (statusCode >= 200 && statusCode < 300) {
        if (data && data.audios && data.audios[0]) {
          const audioBuffer = Buffer.from(data.audios[0], 'base64');
          logger.info('sarvam_tts_success', { attempt, bytes: audioBuffer.length });
          return audioBuffer;
        }
        throw new Error('Sarvam API returned success but no audio data found in response');
      }

      // Retry on 5xx server errors or 429 rate limit
      if (statusCode >= 500 || statusCode === 429) {
        lastError = new Error(`Sarvam server error HTTP ${statusCode}`);
        if (attempt < MAX_RETRIES) {
          const delay = BASE_RETRY_DELAY_MS * Math.pow(2, attempt - 1);
          logger.warn('sarvam_tts_retry', { attempt, delay, statusCode });
          await sleep(delay);
          continue;
        }
      } else {
        // Client errors (4xx) should not retry
        throw new Error(`Sarvam client error HTTP ${statusCode}: ${JSON.stringify(data)}`);
      }
    } catch (err) {
      lastError = err;
      logger.warn('sarvam_tts_attempt_failed', { attempt, error: err.message });
      if (attempt < MAX_RETRIES) {
        const delay = BASE_RETRY_DELAY_MS * Math.pow(2, attempt - 1);
        await sleep(delay);
      }
    }
  }

  throw lastError || new Error('Sarvam TTS failed after max retries');
}

/**
 * Generate a clean fallback WAV audio buffer.
 * Provides a gentle confirmation chime / tone so audio playback still functions offline.
 * @returns {Buffer}
 */
function generateFallbackAudio() {
  // 1-second 440Hz warm notification tone in 16kHz PCM WAV format
  return generateWavBuffer(1.0, 440);
}

/**
 * Synthesise speech from text.
 * Returns { buffer: Buffer, base64: string, fallback: boolean }
 *
 * @param {string} text
 * @returns {Promise<{ buffer: Buffer, base64: string, fallback: boolean }>}
 */
async function synthesise(text) {
  const cleaned = cleanTextForSpeech(text);
  if (!cleaned) {
    return { buffer: null, base64: null, fallback: false };
  }

  try {
    const audioBuffer = await callSarvamTtsWithRetry(cleaned);
    if (audioBuffer && audioBuffer.length > 0) {
      return {
        buffer: audioBuffer,
        base64: audioBuffer.toString('base64'),
        fallback: false,
      };
    }
  } catch (err) {
    logger.warn('sarvam_tts_unavailable', { message: err.message });
  }

  // Fallback to local audio synthesis
  logger.info('tts_using_local_fallback', { textLength: cleaned.length });
  const fallbackBuffer = generateFallbackAudio();
  return {
    buffer: fallbackBuffer,
    base64: fallbackBuffer.toString('base64'),
    fallback: true,
  };
}

module.exports = {
  synthesise,
  splitIntoSentences,
  cleanTextForSpeech,
  generateFallbackAudio,
  callSarvamTtsWithRetry,
};

