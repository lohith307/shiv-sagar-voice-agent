/**
 * audio.js — Microphone capture, MediaRecorder, audio level visualiser & Web Audio Playback
 *
 * Sprint 4:
 *   - getUserMedia with noiseSuppression, echoCancellation, autoGainControl
 *   - MediaRecorder (WebM/Opus, with MP4 fallback for Safari)
 *   - AnalyserNode driving the waveform bar heights in real time from live frequency data
 *   - Web Audio API playback of base64 TTS audio with Safari resume() support
 *   - Clean interruption/stop playback support
 */

'use strict';

const AudioManager = (() => {
  // ─── Recording State ───────────────────────────────────────────────────────
  let _stream = null;              // MediaStream from getUserMedia
  let _recorder = null;            // MediaRecorder
  let _chunks = [];                // Recorded audio chunks
  let _audioCtx = null;            // AudioContext (shared for mic analyser & playback)
  let _analyser = null;            // AnalyserNode for recording waveform
  let _source = null;              // MediaStreamAudioSourceNode
  let _animFrameId = null;         // requestAnimationFrame id for waveform
  let _onRecordingComplete = null;    // callback(Blob)
  let _onPermissionDenied = null;     // callback()

  // ─── Playback State ────────────────────────────────────────────────────────
  let _playSource = null;          // AudioBufferSourceNode currently playing
  let _isPlaying = false;          // boolean flag
  let _onPlaybackEnded = null;     // callback()

  // Waveform bar elements
  let _waveBars = [];

  // ─── Public API ────────────────────────────────────────────────────────────

  /**
   * Initialize — call once after DOM is ready.
   * @param {Object} opts
   * @param {Function} opts.onRecordingComplete  - Called with Blob when mic is stopped
   * @param {Function} opts.onPermissionDenied   - Called if getUserMedia is denied
   */
  function init({ onRecordingComplete, onPermissionDenied }) {
    _onRecordingComplete = onRecordingComplete;
    _onPermissionDenied = onPermissionDenied;

    // Cache waveform bar elements
    _waveBars = [
      document.getElementById('wb1'),
      document.getElementById('wb2'),
      document.getElementById('wb3'),
      document.getElementById('wb4'),
      document.getElementById('wb5'),
      document.getElementById('wb6'),
      document.getElementById('wb7'),
    ].filter(Boolean);
  }

  /**
   * Ensure AudioContext exists and is running (required for Safari / mobile browsers).
   */
  async function _ensureAudioContext() {
    if (!_audioCtx) {
      const AudioCtxClass = window.AudioContext || window.webkitAudioContext;
      _audioCtx = new AudioCtxClass();
    }
    if (_audioCtx.state === 'suspended') {
      await _audioCtx.resume();
    }
    return _audioCtx;
  }

  /**
   * Request mic permission and start recording.
   * Resolves when recording starts.
   * Rejects (and calls onPermissionDenied) if permission denied.
   */
  async function startRecording() {
    // Stop any in-flight playback immediately when recording starts
    stopPlayback();

    await _ensureAudioContext();

    try {
      _stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          noiseSuppression: true,
          echoCancellation: true,
          autoGainControl: true,
          sampleRate: 16000,
        },
        video: false,
      });
    } catch (err) {
      console.warn('[Audio] getUserMedia failed:', err.name, err.message);
      if (_onPermissionDenied) _onPermissionDenied();
      throw err;
    }

    // Set up analyser for real-time waveform visualisation
    _source = _audioCtx.createMediaStreamSource(_stream);
    _analyser = _audioCtx.createAnalyser();
    _analyser.fftSize = 128;
    _analyser.smoothingTimeConstant = 0.6;
    _source.connect(_analyser);

    // Start MediaRecorder with best available codec
    const mimeType = _getSupportedMimeType();
    _recorder = new MediaRecorder(_stream, mimeType ? { mimeType } : undefined);
    _chunks = [];

    _recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) _chunks.push(e.data);
    };

    _recorder.onstop = () => {
      const blob = new Blob(_chunks, { type: mimeType || 'audio/webm' });
      console.log('[Audio] Recording complete —', blob.size, 'bytes,', mimeType || 'default');
      if (_onRecordingComplete) _onRecordingComplete(blob);
    };

    _recorder.start(100); // Collect data every 100ms
    _startWaveformAnimation();

    console.log('[Audio] Recording started with mime:', mimeType || 'browser default');
  }

  /**
   * Stop recording. Triggers _recorder.onstop → onRecordingComplete callback.
   */
  function stopRecording() {
    _stopWaveformAnimation();

    if (_recorder && _recorder.state !== 'inactive') {
      try {
        _recorder.stop();
      } catch (err) {
        console.warn('[Audio] Error stopping recorder:', err);
      }
    }

    // Release microphone tracks
    if (_stream) {
      _stream.getTracks().forEach(t => t.stop());
      _stream = null;
    }

    if (_source) {
      _source.disconnect();
      _source = null;
    }
  }

  // ─── Playback API ──────────────────────────────────────────────────────────

  /**
   * Play base64-encoded audio (WAV or MP3) using Web Audio API.
   * @param {string} base64Audio
   * @param {string} [mimeType='audio/wav']
   * @param {Function} [onEnded] - Callback when playback finishes
   * @returns {Promise<void>}
   */
  async function playAudioBase64(base64Audio, mimeType = 'audio/wav', onEnded = null) {
    if (!base64Audio) {
      if (onEnded) onEnded();
      return;
    }

    // Stop any existing playback
    stopPlayback();

    _onPlaybackEnded = onEnded;

    try {
      const ctx = await _ensureAudioContext();

      // Convert base64 string to ArrayBuffer
      const binaryStr = atob(base64Audio);
      const len = binaryStr.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      const arrayBuffer = bytes.buffer;

      // Decode audio data asynchronously
      const audioBuffer = await new Promise((resolve, reject) => {
        ctx.decodeAudioData(arrayBuffer, resolve, reject);
      });

      // Create and configure source node
      _playSource = ctx.createBufferSource();
      _playSource.buffer = audioBuffer;
      _playSource.connect(ctx.destination);

      _playSource.onended = () => {
        _isPlaying = false;
        _playSource = null;
        console.log('[Audio] Playback ended');
        if (_onPlaybackEnded) {
          const cb = _onPlaybackEnded;
          _onPlaybackEnded = null;
          cb();
        }
      };

      _isPlaying = true;
      _playSource.start(0);
      console.log('[Audio] Playback started, duration:', audioBuffer.duration.toFixed(2), 's');
    } catch (err) {
      console.error('[Audio] playAudioBase64 failed:', err);
      _isPlaying = false;
      _playSource = null;
      if (_onPlaybackEnded) {
        const cb = _onPlaybackEnded;
        _onPlaybackEnded = null;
        cb();
      }
    }
  }

  /**
   * Stop active playback immediately (e.g. when user taps mic or stop button).
   */
  function stopPlayback() {
    if (_playSource) {
      try {
        _playSource.stop(0);
        _playSource.disconnect();
      } catch { /* already stopped */ }
      _playSource = null;
    }
    _isPlaying = false;
  }

  /**
   * Returns whether audio is currently playing.
   * @returns {boolean}
   */
  function isPlaying() {
    return _isPlaying;
  }

  /**
   * Check if the browser supports getUserMedia.
   * @returns {boolean}
   */
  function isSupported() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }

  // ─── Waveform Visualisation ────────────────────────────────────────────────

  function _startWaveformAnimation() {
    if (!_analyser || _waveBars.length === 0) return;
    _animFrameId = requestAnimationFrame(_drawWaveform);
  }

  function _stopWaveformAnimation() {
    if (_animFrameId) {
      cancelAnimationFrame(_animFrameId);
      _animFrameId = null;
    }
    // Reset bars to resting height
    _waveBars.forEach(bar => {
      if (bar) bar.style.height = '6px';
    });
  }

  function _drawWaveform() {
    if (!_analyser) return;

    const bufferLength = _analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    _analyser.getByteFrequencyData(dataArray);

    const barCount = _waveBars.length;
    const bucketSize = Math.floor(bufferLength / barCount);

    for (let i = 0; i < barCount; i++) {
      let sum = 0;
      for (let j = i * bucketSize; j < (i + 1) * bucketSize; j++) {
        sum += dataArray[j];
      }
      const avg = sum / bucketSize; // 0–255
      // Map avg (0–255) to height (6px–36px) with dynamic scaling
      const minH = 6;
      const maxH = 36;
      const height = minH + ((avg / 255) ** 0.7) * (maxH - minH);

      if (_waveBars[i]) {
        _waveBars[i].style.height = `${Math.round(height)}px`;
        _waveBars[i].classList.remove('animated');
      }
    }

    _animFrameId = requestAnimationFrame(_drawWaveform);
  }

  // ─── Codec selection ───────────────────────────────────────────────────────

  function _getSupportedMimeType() {
    if (typeof MediaRecorder === 'undefined') return '';
    const types = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/mp4',
      'audio/aac',
    ];
    for (const type of types) {
      if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(type)) {
        return type;
      }
    }
    return ''; // Browser default
  }

  return {
    init,
    startRecording,
    stopRecording,
    playAudioBase64,
    stopPlayback,
    isPlaying,
    isSupported,
  };
})();

if (typeof window !== 'undefined') {
  window.AudioManager = AudioManager;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = AudioManager;
}
