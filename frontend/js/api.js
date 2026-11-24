/**
 * api.js — Backend API client (Sprint 4: Real HTTP Integration)
 *
 * Connects the frontend to:
 *   - POST /api/session   → creates a new session
 *   - POST /api/turn      → sends audio (multipart) or text (json) turn
 *   - POST /api/analytics → tracks client analytics events
 */

'use strict';

const API = (() => {

  // Dynamic Base URL: use current origin if on HTTP(S), else default to localhost:3001
  const BASE_URL = (typeof window !== 'undefined' && window.location && window.location.origin && window.location.origin.startsWith('http'))
    ? window.location.origin
    : 'http://localhost:3001';

  // Current active session ID
  let _sessionId = null;

  /**
   * Create a new conversation session with the backend.
   * Calls POST /api/session.
   * @returns {Promise<{ sessionId: string }>}
   */
  async function createSession() {
    try {
      const res = await fetch(`${BASE_URL}/api/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!res.ok) {
        let errMessage = `Session creation failed: HTTP ${res.status}`;
        try {
          const errData = await res.json();
          if (errData.error) errMessage = errData.error;
        } catch { /* ignore */ }
        throw new Error(errMessage);
      }

      const data = await res.json();
      _sessionId = data.sessionId;
      console.log('[API] Session created:', _sessionId);
      return data;
    } catch (err) {
      console.error('[API] createSession error:', err);
      throw err;
    }
  }

  /**
   * Send an audio turn to the backend via multipart/form-data.
   * Calls POST /api/turn.
   * @param {Blob} audioBlob  - WebM/Opus audio recording from mic
   * @returns {Promise<TurnResponse>}
   */
  async function sendTurn(audioBlob) {
    if (!_sessionId) {
      await createSession();
    }

    const form = new FormData();
    form.append('sessionId', _sessionId);
    // Include extension based on blob type
    const filename = (audioBlob.type && audioBlob.type.includes('mp4'))
      ? 'recording.mp4'
      : 'recording.webm';
    form.append('audio', audioBlob, filename);

    console.log('[API] Sending audio turn —', audioBlob.size, 'bytes, type:', audioBlob.type);

    try {
      const res = await fetch(`${BASE_URL}/api/turn`, {
        method: 'POST',
        body: form,
      });

      if (!res.ok) {
        let errMessage = `Turn failed: HTTP ${res.status}`;
        try {
          const errData = await res.json();
          if (errData.error) errMessage = errData.error;
          if (errData.replyText) {
            return {
              replyText: errData.replyText,
              transcript: null,
              reservationCode: null,
              bookingDetails: null,
              audioBase64: null,
              error: errMessage,
            };
          }
        } catch { /* ignore */ }
        throw new Error(errMessage);
      }

      const data = await res.json();
      console.log('[API] Turn response received:', {
        hasReply: !!data.replyText,
        hasAudio: !!data.audioBase64,
        reservationCode: data.reservationCode,
      });
      return data;
    } catch (err) {
      console.error('[API] sendTurn error:', err);
      throw err;
    }
  }

  /**
   * Send a text turn (fallback / typed mode).
   * Calls POST /api/turn with JSON.
   * @param {string} text
   * @returns {Promise<TurnResponse>}
   */
  async function sendTextTurn(text) {
    if (!_sessionId) {
      await createSession();
    }

    console.log('[API] Sending text turn:', text);

    try {
      const res = await fetch(`${BASE_URL}/api/turn`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: _sessionId, text }),
      });

      if (!res.ok) {
        let errMessage = `Turn failed: HTTP ${res.status}`;
        try {
          const errData = await res.json();
          if (errData.error) errMessage = errData.error;
          if (errData.replyText) {
            return {
              replyText: errData.replyText,
              transcript: text,
              reservationCode: null,
              bookingDetails: null,
              audioBase64: null,
              error: errMessage,
            };
          }
        } catch { /* ignore */ }
        throw new Error(errMessage);
      }

      const data = await res.json();
      console.log('[API] Text turn response received:', {
        hasReply: !!data.replyText,
        hasAudio: !!data.audioBase64,
        reservationCode: data.reservationCode,
      });
      return data;
    } catch (err) {
      console.error('[API] sendTextTurn error:', err);
      throw err;
    }
  }

  function getSessionId() {
    return _sessionId;
  }

  function setSessionId(id) {
    _sessionId = id;
  }

  function resetSession() {
    _sessionId = null;
  }

  return {
    createSession,
    sendTurn,
    sendTextTurn,
    getSessionId,
    setSessionId,
    resetSession,
    BASE_URL,
  };
})();

if (typeof window !== 'undefined') {
  window.API = API;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = API;
}
