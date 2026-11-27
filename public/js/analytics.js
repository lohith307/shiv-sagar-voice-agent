/**
 * analytics.js — Client-side analytics event emitter (Sprint 4: Real Event Dispatch)
 *
 * Sends non-blocking telemetry events to POST /api/analytics.
 * No PII is ever collected or transmitted.
 */

'use strict';

const Analytics = (() => {
  const SESSION_KEY = 'ss_analytics_session';

  // Generate or retrieve an anonymous session ID for analytics grouping
  function getAnalyticsSessionId() {
    try {
      let id = sessionStorage.getItem(SESSION_KEY);
      if (!id) {
        id = 'anon-' + Math.random().toString(36).slice(2, 10);
        sessionStorage.setItem(SESSION_KEY, id);
      }
      return id;
    } catch {
      return 'anon-fallback-' + Math.random().toString(36).slice(2, 8);
    }
  }

  /**
   * Track an analytics event.
   * Sends asynchronously to /api/analytics without blocking UI.
   * @param {string} name  - Event name, e.g. 'booking_confirmed'
   * @param {Object} props - Additional event properties (no PII)
   */
  function track(name, props = {}) {
    const event = {
      event: name,
      analyticsSessionId: getAnalyticsSessionId(),
      timestamp: new Date().toISOString(),
      ...props,
    };

    console.info('[Analytics]', name, event);

    // Send to backend endpoint
    try {
      const baseUrl = (typeof API !== 'undefined' && API.BASE_URL)
        ? API.BASE_URL
        : (typeof window !== 'undefined' && window.location && window.location.origin ? window.location.origin : '');

      if (typeof fetch !== 'undefined') {
        fetch(`${baseUrl}/api/analytics`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(event),
          keepalive: true,
        }).catch(() => {
          // Fail silently for analytics errors
        });
      }
    } catch {
      // Never let analytics crash the application
    }
  }

  // Standard events (mirrors PRD Section 12)
  const events = {
    WIDGET_OPENED:            'widget_opened',
    MIC_PERMISSION_GRANTED:   'mic_permission_granted',
    MIC_PERMISSION_DENIED:    'mic_permission_denied',
    SESSION_STARTED:          'session_started',
    INTENT_DETECTED:          'intent_detected',
    OCCASION_SELECTED:        'occasion_selected',
    SLOT_REQUESTED:           'slot_requested',
    SLOT_OFFERED:             'slot_offered',
    CONFIRMATION_ASKED:       'confirmation_asked',
    BOOKING_CONFIRMED:        'booking_confirmed',
    BOOKING_FAILED:           'booking_failed',
    RESCHEDULE_DONE:          'reschedule_done',
    CANCEL_DONE:              'cancel_done',
    ASR_RETRY:                'asr_retry',
    FALLBACK_TO_TEXT:         'fallback_to_text',
    REFUSAL_TRIGGERED:        'refusal_triggered',
    REDIRECT_TO_WEBSITE:      'redirect_to_website',
    SESSION_ENDED:            'session_ended',
  };

  return { track, events };
})();

if (typeof window !== 'undefined') {
  window.Analytics = Analytics;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Analytics;
}
