/**
 * turn.js — POST /api/turn
 *
 * Processes one push-to-talk turn. Accepts either:
 *   - multipart/form-data with `sessionId` + `audio` file (voice mode)
 *   - application/json with `sessionId` + `text` string (text fallback mode)
 *
 * Sprint 3: Real Gemini 2.5 Flash-Lite LLM + STT + Function Calling integration.
 * Sprint 4: Adds Sarvam TTS → audioBase64 in response.
 */

'use strict';

const { Router } = require('express');
const multer = require('multer');
const { touchSession } = require('./session');
const logger = require('../utils/logger');
const { getToolDefinitions } = require('../tools/definitions');
const { getSystemPrompt } = require('../prompts/systemPrompt');
const { processAudioTurn, processTextTurn } = require('../services/gemini');
const { sessionTurnLimiter } = require('../middleware/rateLimit');
const ttsService = require('../services/tts');

const router = Router();

// Multer: store audio in memory (max 10 MB)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('audio/')) {
      cb(null, true);
    } else {
      cb(new Error('Only audio files accepted'), false);
    }
  },
});

const TURN_TIMEOUT_MS = 10000; // 10-second timeout

/**
 * POST /api/turn
 * Middleware pipeline:
 *   1. upload.single('audio') (multer)
 *   2. sessionTurnLimiter (enforce max 5 turns per session)
 *   3. Main turn handler
 */
router.post('/', upload.single('audio'), sessionTurnLimiter, async (req, res) => {
  const sessionId = req.body?.sessionId || req.query?.sessionId;
  if (!sessionId) {
    return res.status(400).json({ error: 'sessionId is required' });
  }

  const session = touchSession(sessionId);
  if (!session) {
    return res.status(404).json({
      error: 'Session not found or expired',
      replyText: 'It looks like we got disconnected. Tap the mic to start a fresh reservation.',
      expired: true,
    });
  }

  const audioFile = req.file;
  const textInput = req.body?.text;

  if (!audioFile && (!textInput || !textInput.trim())) {
    return res.status(400).json({ error: 'Either audio file or text input is required.' });
  }

  logger.info('turn_received', {
    sessionId,
    mode: audioFile ? 'audio' : 'text',
    audioSize: audioFile?.size,
    textLength: textInput?.length,
  });

  const tools = getToolDefinitions();
  const systemPrompt = getSystemPrompt(new Date());

  // 10-second timeout wrapper
  const timeoutPromise = new Promise((_, reject) => {
    setTimeout(() => {
      const err = new Error('Turn processing timed out after 10s');
      err.code = 'TIMEOUT';
      reject(err);
    }, TURN_TIMEOUT_MS);
  });

  try {
    const processPromise = audioFile
      ? processAudioTurn(audioFile.buffer, session, tools, systemPrompt, audioFile.mimetype)
      : processTextTurn(textInput, session, tools, systemPrompt);

    const result = await Promise.race([processPromise, timeoutPromise]);

    // Sprint 4: Synthesise speech via Sarvam TTS
    let audioBase64 = null;
    if (result.replyText) {
      try {
        const ttsResult = await ttsService.synthesise(result.replyText);
        audioBase64 = ttsResult?.base64 || null;
      } catch (ttsErr) {
        logger.warn('turn_tts_synthesis_failed', { sessionId, error: ttsErr.message });
      }
    }

    logger.info('turn_completed', {
      sessionId,
      hasCode: !!result.reservationCode,
      replyLength: result.replyText?.length,
      hasAudio: !!audioBase64,
      toolCallsCount: result.toolCallsMade?.length || 0,
    });

    return res.json({
      replyText: result.replyText,
      transcript: result.transcript,
      reservationCode: result.reservationCode || null,
      bookingDetails: result.bookingDetails || null,
      audioBase64,
      sessionId,
    });
  } catch (err) {
    if (err.code === 'TIMEOUT') {
      logger.warn('turn_timeout', { sessionId });
      return res.status(504).json({
        error: 'Response timeout',
        replyText: "One moment — let me try that again for you.",
        transcript: textInput || null,
        reservationCode: null,
        bookingDetails: null,
        sessionId,
        audioBase64: null,
      });
    }

    logger.error('turn_unhandled_error', { sessionId, message: err.message, stack: err.stack });
    return res.status(500).json({
      error: 'Turn processing error',
      replyText: "Sorry, I ran into a problem. Could you try again?",
      transcript: textInput || null,
      reservationCode: null,
      bookingDetails: null,
      sessionId,
      audioBase64: null,
    });
  }
});

module.exports = router;
