/**
 * ui.js — Voice Agent UI State Machine (Sprint 4: Full Integration)
 *
 * States:
 *   idle         → mic button ready; no active session yet
 *   recording    → mic is capturing audio; waveform animated
 *   processing   → audio sent; waiting for backend response
 *   speaking     → agent audio is playing via Web Audio API (Sarvam TTS)
 *   text         → text/chip fallback mode
 *   confirmation → reservation confirmed; ticket card displayed
 *
 * Valid transitions:
 *   idle → recording | text
 *   recording → processing
 *   processing → speaking | text (on error) | confirmation (if booking done without audio)
 *   speaking → idle | recording | confirmation
 *   text → processing | recording
 *   confirmation → idle (new booking)
 */

'use strict';

const VoiceAgentUI = (() => {

  // ─── State ─────────────────────────────────────────────────────────────────
  let _state = 'idle';
  let _sessionStarted = false;
  let _silenceTimer1 = null;
  let _silenceTimer2 = null;
  let _silenceTimer3 = null;
  let _silenceTimedOut = false;

  // Sprint 6: Performance & Duration Tracking
  let _sessionStartTime = null;
  let _turnCount = 0;
  let _turnLatencies = [];
  let _lastTurnMode = 'voice';

  const SILENCE_PROMPT_1 = 6000;   // 6s: first prompt
  const SILENCE_PROMPT_2 = 12000;  // 12s: second prompt
  const SILENCE_END = 18000;       // 18s: graceful session end

  // ─── DOM refs ───────────────────────────────────────────────────────────────
  let $headerSubtitle, $headerControls;
  let $footerIdle, $footerRecording, $footerProcessing, $footerSpeaking, $footerText, $footerConfirmation;
  let $transcriptScroll, $chatMessages, $sessionLabel;
  let $micDeniedBanner;

  // ─── Init ───────────────────────────────────────────────────────────────────

  function init() {
    // Cache DOM references
    $headerSubtitle     = document.getElementById('header-subtitle');
    $headerControls     = document.getElementById('header-controls');
    $footerIdle         = document.getElementById('footer-idle');
    $footerRecording    = document.getElementById('footer-recording');
    $footerProcessing   = document.getElementById('footer-processing');
    $footerSpeaking     = document.getElementById('footer-speaking');
    $footerText         = document.getElementById('footer-text');
    $footerConfirmation = document.getElementById('footer-confirmation');
    $transcriptScroll   = document.getElementById('transcript-scroll');
    $chatMessages       = document.getElementById('chat-messages');
    $sessionLabel       = document.getElementById('session-label');
    $micDeniedBanner    = document.getElementById('mic-denied-banner');

    // Wire AudioManager callbacks
    AudioManager.init({
      onRecordingComplete: _onRecordingComplete,
      onPermissionDenied: _onMicDenied,
    });

    // Bind button events
    _bindEvents();

    // Start in idle state
    _transitionTo('idle');

    // Check browser support
    if (!AudioManager.isSupported()) {
      _showUnsupportedBanner();
    }

    Analytics.track(Analytics.events.WIDGET_OPENED);
  }

  // ─── Event Binding ──────────────────────────────────────────────────────────

  function _bindEvents() {
    // Idle footer
    _on('btn-idle-mic', 'click', _handleMicTap);
    _on('btn-idle-text', 'click', () => _transitionTo('text'));

    // Recording footer
    _on('btn-rec-mic', 'click', _handleMicTap);

    // Speaking footer
    _on('btn-stop-audio', 'click', () => {
      AudioManager.stopPlayback();
      _transitionTo('idle');
    });

    // Text footer
    _on('text-input-form', 'submit', _handleTextSubmit);
    _on('btn-text-to-voice', 'click', _handleMicTap);

    // Occasion chips
    document.querySelectorAll('.chip-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const value = btn.getAttribute('data-value');
        _handleChipSelect(value);
      });
    });

    // Confirmation footer
    _on('btn-new-booking', 'click', () => {
      API.resetSession();
      _clearChat();
      _sessionStarted = false;
      _transitionTo('idle');
    });

    // Mic denied banner dismiss
    _on('btn-dismiss-banner', 'click', () => {
      if ($micDeniedBanner) $micDeniedBanner.classList.add('hidden');
    });

    // Header controls delegation
    document.getElementById('header-controls')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'switch-text') {
        AudioManager.stopPlayback();
        if (_state === 'recording') AudioManager.stopRecording();
        _transitionTo('text');
      }
      if (action === 'switch-voice') {
        _handleMicTap();
      }
    });

    // Sprint 6: Keyboard accessibility — Escape key exits or resets
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (_state === 'recording') AudioManager.stopRecording();
        if (_state === 'speaking') AudioManager.stopPlayback();
        _endSession('abandoned');
        window.location.href = 'index.html';
      }
    });
  }

  // ─── State Machine ──────────────────────────────────────────────────────────

  function _transitionTo(newState, data = {}) {
    console.log(`[UI] ${_state} → ${newState}`);
    _state = newState;
    _clearSilenceTimers();

    // Hide all footers
    [$footerIdle, $footerRecording, $footerProcessing, $footerSpeaking, $footerText, $footerConfirmation]
      .forEach(f => { if (f) { f.classList.remove('active'); } });

    // Show transcript area only when not idle
    if ($transcriptScroll) {
      $transcriptScroll.style.display = newState === 'idle' ? 'none' : 'flex';
    }
    if ($sessionLabel) {
      $sessionLabel.style.display = newState === 'idle' ? 'none' : 'flex';
    }

    switch (newState) {

      case 'idle':
        _showFooter($footerIdle);
        _setHeader('AI-powered table reservations', '');
        _setMicDisabled(false);
        break;

      case 'recording':
        _showFooter($footerRecording);
        _setHeader('Listening…', `
          <button data-action="switch-text"
            class="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-light-outline bg-off-white text-charcoal font-label text-body-sm font-semibold transition-colors hover:bg-white"
            aria-label="Switch to text mode">
            <span class="material-symbols-outlined text-body-sm">keyboard</span> Type instead
          </button>
        `);
        _setMicDisabled(false);
        _startSilenceTimers();
        break;

      case 'processing':
        _showFooter($footerProcessing);
        _setHeader('Processing…', '');
        _setMicDisabled(true);
        break;

      case 'speaking':
        _showFooter($footerSpeaking);
        _setHeader(
          '<span class="text-saffron">Speaking</span>',
          `<button data-action="switch-voice"
            class="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-light-outline bg-off-white text-charcoal font-label text-body-sm font-semibold transition-colors hover:bg-white"
            aria-label="Stop audio">
            <span class="material-symbols-outlined text-body-sm text-saffron">stop_circle</span> Stop
          </button>`
        );
        _setMicDisabled(true);
        break;

      case 'text':
        _showFooter($footerText);
        _setHeader('Text &amp; Quick-Reply Mode', `
          <button data-action="switch-voice"
            class="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-saffron/10 border border-saffron/30 text-saffron font-label text-body-sm font-semibold transition-colors hover:bg-saffron/20"
            aria-label="Switch to voice mode">
            <span class="material-symbols-outlined text-body-sm text-saffron">mic</span> Voice Mode
          </button>
        `);
        _setMicDisabled(false);
        Analytics.track(Analytics.events.FALLBACK_TO_TEXT);
        break;

      case 'confirmation':
        _showFooter($footerConfirmation);
        _setHeader(
          'Shiv Sagar Voice Agent',
          `<span class="inline-flex items-center gap-1 text-success-green font-label text-body-sm font-semibold">
            <span class="w-2 h-2 rounded-full bg-success-green inline-block"></span> Booking Confirmed
          </span>`
        );
        _setMicDisabled(false);
        if (data.reservationCode) {
          _renderConfirmationCard(data.reservationCode, data.bookingDetails);
        }
        break;
    }
  }

  function _showFooter(el) {
    if (el) el.classList.add('active');
  }

  function _setHeader(subtitle, controlsHtml) {
    if ($headerSubtitle) $headerSubtitle.innerHTML = subtitle;
    if ($headerControls) $headerControls.innerHTML = controlsHtml || '';
  }

  function _setMicDisabled(disabled) {
    const micBtns = [
      document.getElementById('btn-idle-mic'),
      document.getElementById('btn-rec-mic'),
    ];
    micBtns.forEach(btn => {
      if (btn) {
        if (disabled) {
          btn.setAttribute('disabled', 'true');
          btn.style.opacity = '0.6';
          btn.style.pointerEvents = 'none';
        } else {
          btn.removeAttribute('disabled');
          btn.style.opacity = '1';
          btn.style.pointerEvents = 'auto';
        }
      }
    });
  }

  // ─── Mic tap handler ────────────────────────────────────────────────────────

  async function _handleMicTap() {
    // If speaking, tapping mic stops playback and immediately begins new recording
    if (_state === 'speaking') {
      AudioManager.stopPlayback();
      _transitionTo('recording');
      try {
        await AudioManager.startRecording();
        Analytics.track(Analytics.events.MIC_PERMISSION_GRANTED);
      } catch {
        _transitionTo('text');
      }
      return;
    }

    if (_state === 'idle' || _state === 'text') {
      // Start recording
      if (!_sessionStarted) {
        try {
          await API.createSession();
          _sessionStarted = true;
          _sessionStartTime = Date.now();
          _ensureSessionLabel();
          Analytics.track(Analytics.events.SESSION_STARTED);
        } catch (err) {
          console.error('[UI] createSession failed:', err);
        }

        // Show opening agent greeting bubble
        _appendAgentBubble("Hello! I can help you reserve a table at Shiv Sagar. What's the occasion?");
      }

      _transitionTo('recording');

      try {
        await AudioManager.startRecording();
        Analytics.track(Analytics.events.MIC_PERMISSION_GRANTED);
      } catch (err) {
        _transitionTo('text');
      }

    } else if (_state === 'recording') {
      // Stop recording → process turn
      _transitionTo('processing');
      AudioManager.stopRecording();
    }
  }

  // ─── Audio processing ───────────────────────────────────────────────────────

  function _onRecordingComplete(audioBlob) {
    if (_silenceTimedOut) {
      _silenceTimedOut = false;
      return;
    }
    if (!audioBlob || audioBlob.size < 200) {
      _transitionTo('idle');
      return;
    }
    _processAudio(audioBlob);
  }

  async function _processAudio(audioBlob) {
    if (_state !== 'processing') _transitionTo('processing');
    _lastTurnMode = 'voice';
    _turnCount++;
    const t0 = performance.now();

    try {
      const response = await API.sendTurn(audioBlob);
      const latencyMs = Math.round(performance.now() - t0);
      _turnLatencies.push(latencyMs);
      console.log(`[Latency] Turn ${_turnCount} roundtrip: ${latencyMs}ms`);
      _logLatencyStats();
      Analytics.track(Analytics.events.TURN_COMPLETED, { turnCount: _turnCount, latencyMs, mode: 'voice' });
      _handleTurnResponse(response);
    } catch (err) {
      console.error('[UI] sendTurn error:', err);
      _appendAgentBubble("Sorry, I ran into a connection problem. Please tap the mic to try again.");
      _transitionTo('idle');
    }
  }

  // ─── Text / chip submit ─────────────────────────────────────────────────────

  async function _handleTextSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();
    const input = document.getElementById('text-input');
    const text = input?.value?.trim();
    if (!text) return;

    if (!_sessionStarted) {
      try {
        await API.createSession();
        _sessionStarted = true;
        _sessionStartTime = Date.now();
        _ensureSessionLabel();
        Analytics.track(Analytics.events.SESSION_STARTED);
      } catch (err) {
        console.error('[UI] createSession failed:', err);
      }
    }

    _appendUserBubble(text, 'typed');
    if (input) input.value = '';

    _transitionTo('processing');
    _lastTurnMode = 'text';
    _turnCount++;
    const t0 = performance.now();

    try {
      const response = await API.sendTextTurn(text);
      const latencyMs = Math.round(performance.now() - t0);
      _turnLatencies.push(latencyMs);
      console.log(`[Latency] Turn ${_turnCount} roundtrip: ${latencyMs}ms`);
      _logLatencyStats();
      Analytics.track(Analytics.events.TURN_COMPLETED, { turnCount: _turnCount, latencyMs, mode: 'text' });
      _handleTurnResponse(response);
    } catch (err) {
      console.error('[UI] sendTextTurn error:', err);
      _appendAgentBubble("Sorry, I ran into a connection problem. Please try again.");
      _transitionTo('text');
    }
  }

  async function _handleChipSelect(value) {
    if (!value) return;
    Analytics.track(Analytics.events.OCCASION_SELECTED, { occasion: value });

    if (!_sessionStarted) {
      try {
        await API.createSession();
        _sessionStarted = true;
        _sessionStartTime = Date.now();
        _ensureSessionLabel();
        Analytics.track(Analytics.events.SESSION_STARTED);
      } catch (err) {
        console.error('[UI] createSession failed:', err);
      }
    }

    _appendUserBubble(value, 'chip');
    _transitionTo('processing');
    _lastTurnMode = 'chip';
    _turnCount++;
    const t0 = performance.now();

    try {
      const response = await API.sendTextTurn(value);
      const latencyMs = Math.round(performance.now() - t0);
      _turnLatencies.push(latencyMs);
      console.log(`[Latency] Turn ${_turnCount} roundtrip: ${latencyMs}ms`);
      _logLatencyStats();
      Analytics.track(Analytics.events.TURN_COMPLETED, { turnCount: _turnCount, latencyMs, mode: 'chip' });
      _handleTurnResponse(response);
    } catch (err) {
      console.error('[UI] chip sendTextTurn error:', err);
      _appendAgentBubble("Sorry, I ran into a connection problem. Please try again.");
      _transitionTo('text');
    }
  }

  // ─── Response handling ──────────────────────────────────────────────────────

  function _handleTurnResponse(response) {
    const { replyText, transcript, reservationCode, bookingDetails, audioBase64 } = response;

    // Show user transcript in chat if available
    if (transcript) {
      _appendUserBubble(transcript, _lastTurnMode);
    }

    // Sprint 6: TTS failure indicator (🔇 icon if voice turn but no audio was generated)
    const ttsUnavailable = _lastTurnMode === 'voice' && !audioBase64;

    // Show agent reply text in chat
    if (replyText) {
      _appendAgentBubble(replyText, { ttsUnavailable });
    }

    // Check if voice audio was returned by Sarvam TTS
    if (audioBase64) {
      _transitionTo('speaking');

      AudioManager.playAudioBase64(audioBase64, 'audio/wav', () => {
        // Playback finished
        _setMicDisabled(false);

        if (reservationCode) {
          Analytics.track(Analytics.events.BOOKING_CONFIRMED, { code: reservationCode });
          _endSession('booking_confirmed');
          _transitionTo('confirmation', { reservationCode, bookingDetails });
        } else {
          // Ready for user's next spoken turn
          _transitionTo('idle');
        }
      });
    } else {
      // No audio (e.g. text mode or TTS unavailable)
      if (reservationCode) {
        Analytics.track(Analytics.events.BOOKING_CONFIRMED, { code: reservationCode });
        _endSession('booking_confirmed');
        setTimeout(() => {
          _transitionTo('confirmation', { reservationCode, bookingDetails });
        }, 400);
      } else {
        if (_state === 'processing') {
          _transitionTo('idle');
        }
      }
    }
  }

  // ─── Latency & Session Helpers ─────────────────────────────────────────────

  function _logLatencyStats() {
    if (_turnLatencies.length === 0) return;
    const sorted = [..._turnLatencies].sort((a, b) => a - b);
    const p50 = sorted[Math.floor(sorted.length * 0.5)];
    const p95 = sorted[Math.floor(sorted.length * 0.95)];
    console.info(`[Latency Metrics] turns: ${_turnLatencies.length}, p50: ${p50}ms, p95: ${p95}ms`);
  }

  function _endSession(outcome = 'abandoned') {
    if (!_sessionStarted) return;
    const durationMs = _sessionStartTime ? (Date.now() - _sessionStartTime) : 0;
    _logLatencyStats();
    Analytics.track(Analytics.events.SESSION_ENDED, {
      turnCount: _turnCount,
      durationMs,
      outcome,
    });
    _sessionStarted = false;
  }

  // ─── Transcript chat rendering ──────────────────────────────────────────────

  function _ensureSessionLabel() {
    if ($sessionLabel) $sessionLabel.style.display = 'flex';
  }

  function _appendAgentBubble(text, opts = {}) {
    if (!$chatMessages) return;
    const bubble = document.createElement('div');
    bubble.className = 'flex gap-2.5 max-w-[88%] items-start';
    const ttsBadge = opts.ttsUnavailable
      ? `<span class="material-symbols-outlined text-body-sm text-charcoal/50 ml-1 inline-block align-middle" title="Voice audio unavailable" aria-label="Audio voice synthesis unavailable">volume_off</span>`
      : '';
    bubble.innerHTML = `
      <div class="w-8 h-8 rounded-full bg-charcoal text-white flex items-center justify-center flex-shrink-0 font-headline font-bold text-body-sm shadow-sm mt-0.5" aria-hidden="true">SS</div>
      <div class="flex flex-col gap-1">
        <p class="font-label text-body-sm text-charcoal font-semibold pl-1 flex items-center">
          Shiv Sagar Concierge ${ttsBadge}
        </p>
        <div class="bg-white border border-light-outline rounded-2xl rounded-tl-sm p-3.5 shadow-sm">
          <p class="font-body text-body-md text-charcoal leading-relaxed">${_escapeHtml(text)}</p>
        </div>
      </div>
    `;
    $chatMessages.appendChild(bubble);
    _scrollToBottom();
  }

  function _appendUserBubble(text, mode = 'voice') {
    if (!$chatMessages) return;
    const isVoice = mode === 'voice';
    const isChip = mode === 'chip';

    const bubble = document.createElement('div');
    bubble.className = 'flex flex-col items-end ml-auto max-w-[85%] gap-1';
    bubble.innerHTML = `
      <p class="font-label text-body-sm text-charcoal font-semibold pr-1">You${isVoice ? ' (voice)' : isChip ? ' (quick reply)' : ''}</p>
      <div class="bg-warm-gold/25 border border-warm-gold/50 rounded-2xl rounded-tr-sm p-3.5 shadow-sm">
        <p class="font-body text-body-md text-charcoal font-medium leading-relaxed">"${_escapeHtml(text)}"</p>
      </div>
      ${isVoice ? '<span class="font-body text-body-sm text-charcoal/60 pr-1">Voice recognised</span>' : ''}
    `;
    $chatMessages.appendChild(bubble);
    _scrollToBottom();
  }

  function _scrollToBottom() {
    if ($transcriptScroll) {
      $transcriptScroll.scrollTop = $transcriptScroll.scrollHeight;
    }
  }

  function _clearChat() {
    if ($chatMessages) $chatMessages.innerHTML = '';
  }

  // ─── Confirmation card ──────────────────────────────────────────────────────

  function _renderConfirmationCard(code, details) {
    if (!$chatMessages) return;

    const d = details || {};
    const occasion = d.occasion || 'Dining Reservation';
    const date = d.date || '—';
    const time = d.time || '—';
    const holdNote = d.holdNote || 'Table held for 15 minutes from reservation time.';

    const occasionIcons = {
      'Standard Dining': 'restaurant',
      'Large Group (6+)': 'groups',
      'Outdoor/Patio': 'deck',
      'Special Occasion/Anniversary': 'celebration',
      'Bar/Lounge': 'local_bar',
    };
    const icon = occasionIcons[occasion] || 'event_seat';

    const card = document.createElement('div');
    card.className = 'pt-1 spring-in';
    card.setAttribute('role', 'region');
    card.setAttribute('aria-label', `Reservation confirmed: ${code}`);
    card.innerHTML = `
      <div class="bg-white rounded-2xl border-2 border-success-green shadow-md overflow-hidden">
        <!-- Banner -->
        <div class="bg-success-green/10 border-b border-success-green/20 px-4 py-3 flex items-center justify-between">
          <div class="flex items-center gap-2">
            <span class="w-7 h-7 rounded-full bg-success-green text-white flex items-center justify-center">
              <span class="material-symbols-outlined text-body-md">check</span>
            </span>
            <div>
              <span class="font-label text-body-sm font-bold text-success-green uppercase tracking-wider block">Confirmed Pass</span>
              <span class="font-headline font-bold text-charcoal text-body-sm">Shiv Sagar Restaurant</span>
            </div>
          </div>
          <span class="px-2.5 py-0.5 rounded-full bg-white border border-success-green/40 text-success-green font-label text-body-sm font-bold">Live Ticket</span>
        </div>

        <!-- Body -->
        <div class="p-5">
          <!-- Reservation code -->
          <div class="text-center pb-4 border-b border-dashed border-light-outline">
            <p class="font-label text-body-sm text-charcoal/80 uppercase tracking-widest font-semibold mb-1">Reservation Code</p>
            <h2 class="font-headline font-bold text-headline-lg text-saffron tracking-wider" aria-label="Reservation code: ${code}">${_escapeHtml(code)}</h2>
            <p class="font-body text-body-sm text-charcoal/80 mt-1 flex items-center justify-center gap-1">
              <span class="material-symbols-outlined text-body-sm text-saffron">${icon}</span>
              ${_escapeHtml(occasion)}
            </p>
          </div>

          <!-- Ticket notch -->
          <div class="ticket-notch my-0">
            <div class="notch-circle notch-left"></div>
            <div class="notch-line"></div>
            <div class="notch-circle notch-right"></div>
          </div>

          <!-- Date / Time / Occasion grid -->
          <div class="grid grid-cols-2 gap-3.5 pt-3 pb-4">
            <div class="bg-off-white rounded-xl p-3 border border-light-outline/80">
              <span class="font-label text-body-sm uppercase tracking-wider text-charcoal/80 block mb-0.5">Date</span>
              <p class="font-body text-body-md font-bold text-charcoal flex items-center gap-1">
                <span class="material-symbols-outlined text-body-md text-saffron">calendar_today</span>
                ${_escapeHtml(date)}
              </p>
            </div>
            <div class="bg-off-white rounded-xl p-3 border border-light-outline/80">
              <span class="font-label text-body-sm uppercase tracking-wider text-charcoal/80 block mb-0.5">Time</span>
              <p class="font-body text-body-md font-bold text-charcoal flex items-center gap-1">
                <span class="material-symbols-outlined text-body-md text-saffron">schedule</span>
                ${_escapeHtml(time)}
              </p>
            </div>
            <div class="col-span-2 bg-off-white rounded-xl p-3 border border-light-outline/80">
              <span class="font-label text-body-sm uppercase tracking-wider text-charcoal/80 block mb-0.5">Occasion</span>
              <p class="font-body text-body-md font-bold text-charcoal flex items-center gap-1.5">
                <span class="material-symbols-outlined text-body-md text-saffron">${icon}</span>
                ${_escapeHtml(occasion)}
              </p>
            </div>
          </div>

          <!-- 15-minute hold note -->
          <div class="flex items-center gap-2 p-3 rounded-xl bg-amber-50 border border-amber-200 mb-5">
            <span class="material-symbols-outlined text-amber-800 text-body-lg flex-shrink-0">info</span>
            <p class="font-body text-body-sm text-charcoal leading-snug">${_escapeHtml(holdNote)}</p>
          </div>

          <!-- Copy code button -->
          <button
            id="copy-code-btn"
            onclick="VoiceAgentUI.copyCode('${_escapeHtml(code)}')"
            class="w-full py-3 px-4 rounded-xl border-2 border-charcoal hover:bg-charcoal hover:text-white text-charcoal font-label text-body-md font-bold flex items-center justify-center gap-2 transition-all active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-saffron/40"
            aria-label="Copy reservation code ${code} to clipboard"
          >
            <span id="copy-icon" class="material-symbols-outlined text-body-md">content_copy</span>
            <span id="copy-text">Copy Code</span>
          </button>
        </div>
      </div>

      <!-- Follow-up message -->
      <div class="flex gap-2 max-w-[90%] items-start pt-3">
        <div class="w-8 h-8 rounded-full bg-charcoal text-white flex items-center justify-center flex-shrink-0 font-headline font-bold text-body-sm shadow-sm mt-0.5" aria-hidden="true">SS</div>
        <div class="bg-white border border-light-outline rounded-2xl rounded-tl-sm p-3.5 shadow-sm">
          <p class="font-body text-body-sm text-charcoal leading-relaxed">
            Simply present <strong>${_escapeHtml(code)}</strong> at our host desk on arrival. We look forward to welcoming you!
          </p>
        </div>
      </div>
    `;

    $chatMessages.appendChild(card);
    _scrollToBottom();
  }

  // ─── Copy code ──────────────────────────────────────────────────────────────

  function copyCode(code) {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(code).catch(() => _fallbackCopy(code));
    } else {
      _fallbackCopy(code);
    }
    const textEl = document.getElementById('copy-text');
    const iconEl = document.getElementById('copy-icon');
    if (textEl) textEl.textContent = 'Code Copied!';
    if (iconEl) iconEl.textContent = 'done';
    setTimeout(() => {
      if (textEl) textEl.textContent = 'Copy Code';
      if (iconEl) iconEl.textContent = 'content_copy';
    }, 2200);
  }

  function _fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  }

  // ─── Silence timer progression ──────────────────────────────────────────────

  function _startSilenceTimers() {
    _clearSilenceTimers();

    // 1st prompt after 6s
    _silenceTimer1 = setTimeout(() => {
      if (_state === 'recording') {
        _appendAgentBubble("Sorry, I didn't catch that — could you say that again?");
        Analytics.track(Analytics.events.ASR_RETRY);
      }
    }, SILENCE_PROMPT_1);

    // 2nd prompt after 12s
    _silenceTimer2 = setTimeout(() => {
      if (_state === 'recording') {
        _appendAgentBubble("Are you still there? Take your time.");
      }
    }, SILENCE_PROMPT_2);

    // End session after 18s
    _silenceTimer3 = setTimeout(() => {
      if (_state === 'recording') {
        _silenceTimedOut = true;
        _appendAgentBubble("Session ended. Tap the mic to start again.");
        AudioManager.stopRecording();
        Analytics.track(Analytics.events.SESSION_ENDED);
        _sessionStarted = false;
        _transitionTo('idle');
      }
    }, SILENCE_END);
  }

  function _clearSilenceTimers() {
    if (_silenceTimer1) { clearTimeout(_silenceTimer1); _silenceTimer1 = null; }
    if (_silenceTimer2) { clearTimeout(_silenceTimer2); _silenceTimer2 = null; }
    if (_silenceTimer3) { clearTimeout(_silenceTimer3); _silenceTimer3 = null; }
  }

  // ─── Error / edge-case UI ───────────────────────────────────────────────────

  function _onMicDenied() {
    Analytics.track(Analytics.events.MIC_PERMISSION_DENIED);
    if ($micDeniedBanner) $micDeniedBanner.classList.remove('hidden');
    _transitionTo('text');
  }

  function _showUnsupportedBanner() {
    const banner = document.createElement('div');
    banner.className = 'fixed top-16 left-0 right-0 z-50 bg-charcoal text-white px-page-margin py-3 text-center font-body text-body-sm';
    banner.innerHTML = `Your browser doesn't support voice input. <a href="index.html" class="underline text-warm-gold">Use text mode or visit Shiv Sagar</a>.`;
    document.body.prepend(banner);
    _transitionTo('text');
  }

  // ─── Utilities ──────────────────────────────────────────────────────────────

  function _on(id, event, handler) {
    const el = document.getElementById(id);
    if (el) el.addEventListener(event, handler);
  }

  function _escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function getState() { return _state; }

  return { init, copyCode, getState, _transitionTo };
})();

if (typeof window !== 'undefined') {
  window.VoiceAgentUI = VoiceAgentUI;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = VoiceAgentUI;
}
