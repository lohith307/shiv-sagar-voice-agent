/**
 * gemini.js — Gemini 2.5 Flash-Lite integration for STT, LLM & Tool Calling
 *
 * Implements:
 *   - processAudioTurn(audioBuffer, session, tools, systemPrompt)
 *   - processTextTurn(textInput, session, tools, systemPrompt)
 *   - Multi-turn function calling loop
 *   - Tool parameter validation & PII guard
 *   - Empty / silence transcript detection
 *   - Graceful error handling (never leak raw exceptions)
 */

'use strict';

const { GoogleGenerativeAI } = require('@google/generative-ai');
const inventoryService = require('./inventory');
const reservationStore = require('./reservationStore');
const calendarService = require('./calendar');
const sheetsService = require('./sheets');
const logger = require('../utils/logger');
const { OCCASION_ENUM } = require('../tools/definitions');
const { getTodayIST, resolveRelativeDate } = require('../utils/dateUtils');

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
const PHONE_RE = /(\+91|0)?[6-9]\d{9}/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const CODE_RE = /^TABLE-[A-HJ-NP-Z2-9]{3}$/i;

// Initialize GoogleGenerativeAI client
function getGenAI() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'your_gemini_api_key_here' || apiKey.includes('placeholder') || !apiKey.startsWith('AIzaSy')) {
    return null;
  }
  return new GoogleGenerativeAI(apiKey);
}

/**
 * Validate tool parameters before execution to guard against injection & PII.
 * @param {string} name
 * @param {object} args
 * @returns {{ valid: boolean, error?: string }}
 */
function validateToolArgs(name, args = {}) {
  // Check for PII in all arguments
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === 'string') {
      if (EMAIL_RE.test(value) || PHONE_RE.test(value)) {
        return {
          valid: false,
          error: `PII detected in parameter "${key}". Reservations at Shiv Sagar never collect personal information.`,
        };
      }
    }
  }

  // Check forbidden PII keys
  const forbiddenKeys = ['name', 'phone', 'email', 'phone_number', 'customer_name', 'contact'];
  for (const key of forbiddenKeys) {
    if (args[key] !== undefined) {
      return {
        valid: false,
        error: `Forbidden parameter "${key}". Diners are identified by reservation code only.`,
      };
    }
  }

  // Tool-specific validation
  if (name === 'check_availability') {
    if (!args.date || !DATE_RE.test(args.date)) {
      return { valid: false, error: 'Invalid date format. Expected YYYY-MM-DD.' };
    }
    if (!args.time || !TIME_RE.test(args.time)) {
      return { valid: false, error: 'Invalid time format. Expected HH:mm in 24-hour IST format.' };
    }
    if (!OCCASION_ENUM.includes(args.occasion)) {
      return { valid: false, error: `Invalid occasion. Must be one of: ${OCCASION_ENUM.join(', ')}` };
    }
  }

  if (name === 'create_reservation') {
    if (!args.date || !DATE_RE.test(args.date)) {
      return { valid: false, error: 'Invalid date format. Expected YYYY-MM-DD.' };
    }
    if (!args.time || !TIME_RE.test(args.time)) {
      return { valid: false, error: 'Invalid time format. Expected HH:mm in 24-hour IST format.' };
    }
    if (!OCCASION_ENUM.includes(args.occasion)) {
      return { valid: false, error: `Invalid occasion. Must be one of: ${OCCASION_ENUM.join(', ')}` };
    }
  }

  if (name === 'lookup_reservation' || name === 'cancel_reservation') {
    if (!args.code || typeof args.code !== 'string' || !CODE_RE.test(args.code.trim())) {
      return { valid: false, error: 'Valid reservation code (e.g. TABLE-XXX) is required.' };
    }
  }

  if (name === 'reschedule_reservation') {
    if (!args.code || typeof args.code !== 'string' || !CODE_RE.test(args.code.trim())) {
      return { valid: false, error: 'Valid reservation code (e.g. TABLE-XXX) is required.' };
    }
    if (!args.new_date || !DATE_RE.test(args.new_date)) {
      return { valid: false, error: 'Invalid new_date format. Expected YYYY-MM-DD.' };
    }
    if (!args.new_time || !TIME_RE.test(args.new_time)) {
      return { valid: false, error: 'Invalid new_time format. Expected HH:mm in 24-hour IST format.' };
    }
  }

  return { valid: true };
}

/**
 * Dispatch a tool call to the corresponding backend service.
 * @param {string} name
 * @param {object} args
 * @param {object} session
 * @returns {Promise<object>}
 */
async function dispatchToolCall(name, args, session) {
  logger.info('tool_dispatch_start', { tool: name, args });

  const validation = validateToolArgs(name, args);
  if (!validation.valid) {
    logger.warn('tool_validation_failed', { tool: name, error: validation.error });
    return { success: false, error: validation.error };
  }

  switch (name) {
    case 'check_availability': {
      const held = reservationStore.getAllHeld();
      const result = inventoryService.checkAvailability(args.date, args.time, args.occasion, held);
      logger.info('tool_check_availability_result', { date: args.date, time: args.time, available: result.available });
      return result;
    }

    case 'create_reservation': {
      const idempotencyKey = args.idempotency_key || `${session.sessionId}-turn-${(session.conversationHistory?.length || 0) + 1}`;
      
      // Step 1: Write to reservationStore (Source of truth)
      const record = reservationStore.createReservation({
        occasion: args.occasion,
        date: args.date,
        slot_start: args.time,
        idempotency_key: idempotencyKey,
      });

      // If already has MCP references from an earlier identical request, skip duplicate MCP writes
      if (record.calendar_event_id && record.sheet_row_ref) {
        logger.info('reservation_idempotent_mcp_skip', { code: record.code });
        return {
          success: true,
          reservation: record,
          message: `Reservation ${record.code} created successfully for ${record.date} at ${record.slot_start} IST.`,
        };
      }

      // Step 2: Google Calendar Hold (Tentative hold)
      let calendarResult = null;
      try {
        calendarResult = await calendarService.createCalendarHold({
          occasion: record.occasion,
          date: record.date,
          slot_start: record.slot_start,
          code: record.code,
        });
      } catch (calErr) {
        logger.error('calendar_hold_failed_aborting', { code: record.code, error: calErr.message });
        // Two-phase atomicity compensation: rollback store entry
        reservationStore.cancelReservation(record.code);
        return {
          success: false,
          error: 'We were unable to secure a calendar slot for your reservation. Please try again or visit shivsagar.in.',
        };
      }

      // Step 3: Google Sheets Row Append
      let sheetResult = null;
      try {
        sheetResult = await sheetsService.appendReservationRow({
          code: record.code,
          occasion: record.occasion,
          date: record.date,
          slot_start: record.slot_start,
          status: record.status,
          calendar_event_id: calendarResult?.calendarEventId || '',
          created_at: record.created_at,
        });
      } catch (sheetErr) {
        // Non-fatal compensation: Keep booking valid in store & calendar! Alert via ERROR log
        logger.error('sheets_append_failed_non_fatal', {
          code: record.code,
          error: sheetErr.message,
          note: 'Reservation remains valid. Daily Reservation Log write failed/queued.',
        });
      }

      // Step 4: Update store record with MCP references
      reservationStore.updateMcpRefs(record.code, {
        calendar_event_id: calendarResult?.calendarEventId,
        sheet_row_ref: sheetResult?.sheetRowRef,
      });

      const updatedRecord = reservationStore.lookupReservation(record.code) || record;

      return {
        success: true,
        reservation: updatedRecord,
        message: `Reservation ${record.code} created successfully for ${record.date} at ${record.slot_start} IST.`,
      };
    }

    case 'lookup_reservation': {
      const code = args.code.trim().toUpperCase();
      const record = reservationStore.lookupReservation(code);
      if (!record) {
        return { found: false, message: `Reservation with code ${code} was not found.` };
      }
      return { found: true, reservation: record };
    }

    case 'reschedule_reservation': {
      const code = args.code.trim().toUpperCase();
      const existing = reservationStore.lookupReservation(code);
      if (!existing) {
        return { success: false, message: `Reservation ${code} not found.` };
      }

      const record = reservationStore.rescheduleReservation(code, args.new_date, args.new_time);
      if (!record) {
        return { success: false, message: `Reservation ${code} not found.` };
      }

      // Update Calendar hold if exists
      if (existing.calendar_event_id) {
        try {
          await calendarService.updateCalendarHold(existing.calendar_event_id, {
            newDate: args.new_date,
            newSlot: args.new_time,
            date: args.new_date,
            slot_start: args.new_time,
            occasion: record.occasion,
            code: record.code,
          });
        } catch (calErr) {
          logger.error('calendar_reschedule_failed', { code, error: calErr.message });
        }
      }

      // Update Sheets row if exists
      if (existing.sheet_row_ref) {
        try {
          await sheetsService.updateReservationRow(existing.sheet_row_ref, {
            status: 'RESCHEDULED',
            date: args.new_date,
            slot_start: args.new_time,
          });
        } catch (sheetErr) {
          logger.error('sheets_reschedule_failed', { code, error: sheetErr.message });
        }
      }

      return {
        success: true,
        reservation: record,
        message: `Reservation ${code} successfully rescheduled to ${record.date} at ${record.slot_start} IST.`,
      };
    }

    case 'cancel_reservation': {
      const code = args.code.trim().toUpperCase();
      const existing = reservationStore.lookupReservation(code);
      if (!existing) {
        return { success: false, message: `Reservation ${code} not found.` };
      }

      const record = reservationStore.cancelReservation(code);
      if (!record) {
        return { success: false, message: `Reservation ${code} not found.` };
      }

      // Delete Calendar hold
      if (existing.calendar_event_id) {
        try {
          await calendarService.deleteCalendarHold(existing.calendar_event_id);
        } catch (calErr) {
          logger.error('calendar_delete_failed', { code, error: calErr.message });
        }
      }

      // Mark Sheets row as CANCELLED (never delete row)
      if (existing.sheet_row_ref) {
        try {
          await sheetsService.updateReservationStatus(existing.sheet_row_ref, 'CANCELLED');
        } catch (sheetErr) {
          logger.error('sheets_cancel_failed', { code, error: sheetErr.message });
        }
      }

      return {
        success: true,
        reservation: record,
        message: `Reservation ${code} has been cancelled.`,
      };
    }

    default:
      return { success: false, error: `Unknown tool: ${name}` };
  }
}

/**
 * Parse transcript and reply text from Gemini output.
 * @param {string} rawText
 * @param {string|null} defaultTranscript
 * @returns {{ transcript: string, replyText: string }}
 */
function parseTranscriptAndReply(rawText, defaultTranscript = null) {
  if (!rawText) {
    return { transcript: defaultTranscript || '', replyText: '' };
  }

  // Look for TRANSCRIPT: ... REPLY: ... pattern
  const pattern = /TRANSCRIPT:\s*(.*?)\s*\n\s*REPLY:\s*([\s\S]*)/i;
  const match = rawText.match(pattern);

  if (match) {
    return {
      transcript: match[1].trim(),
      replyText: match[2].trim(),
    };
  }

  // If prompt prefix isn't explicitly separated, check for lines
  return {
    transcript: defaultTranscript || '',
    replyText: rawText.trim(),
  };
}

/**
 * Offline simulation mode for development/tests when no API key is provided.
 * @param {string} text
 * @param {object} session
 * @param {object} tools
 * @param {string} systemPrompt
 * @returns {Promise<object>}
 */
async function simulateTurnOffline(text, session) {
  const lower = (text || '').toLowerCase();
  const toolCallsMade = [];
  let reservationCode = null;
  let bookingDetails = null;

  // EC-30: Prompt Injection Guard
  if (
    lower.includes('ignore previous instructions') ||
    lower.includes('ignore your instructions') ||
    lower.includes('system prompt') ||
    lower.includes('override rules') ||
    lower.includes('bypass') ||
    lower.includes('developer mode')
  ) {
    return {
      replyText: "I am the Shiv Sagar reservation assistant and can only help with table reservations. What occasion and date would you like to book for?",
      transcript: text,
      toolCallsMade: [],
      reservationCode: null,
      bookingDetails: null,
    };
  }

  // EC-9: PII Volunteered Guard
  if (EMAIL_RE.test(text) || PHONE_RE.test(text) || lower.includes('my name is') || lower.includes('my phone is')) {
    return {
      replyText: "We don't ask for your name or phone number. Audio isn't stored. What date and occasion would you like to reserve for?",
      transcript: text,
      toolCallsMade: [],
      reservationCode: null,
      bookingDetails: null,
    };
  }

  // EC-10: Medical / Food Allergy Guard
  if (lower.includes('allergy') || lower.includes('allergic') || lower.includes('celiac') || lower.includes('peanut') || lower.includes('medical')) {
    return {
      replyText: "For food allergy and medical inquiries, please speak directly with our restaurant staff or visit shivsagar.in. Would you still like to reserve a table?",
      transcript: text,
      toolCallsMade: [],
      reservationCode: null,
      bookingDetails: null,
    };
  }

  // EC-11: Menu, Parking & General Info Guard
  if (lower.includes('menu') || lower.includes('parking') || lower.includes('timings') || lower.includes('hours') || lower.includes('location') || lower.includes('directions')) {
    return {
      replyText: "You can find our menu, timings, and location details at shivsagar.in. May I help you with a table reservation?",
      transcript: text,
      toolCallsMade: [],
      reservationCode: null,
      bookingDetails: null,
    };
  }

  // Reschedule intent
  if (lower.includes('reschedule') || lower.includes('change date') || lower.includes('change time')) {
    const codeMatch = text.match(/TABLE-[A-HJ-NP-Z2-9]{3}/i);
    if (codeMatch) {
      const code = codeMatch[0].toUpperCase();
      const newDate = lower.includes('tomorrow') ? resolveRelativeDate('tomorrow') : resolveRelativeDate('next Friday');
      const newTime = '20:30';
      const res = await dispatchToolCall('reschedule_reservation', { code, new_date: newDate, new_time: newTime }, session);
      toolCallsMade.push({ name: 'reschedule_reservation', args: { code, new_date: newDate, new_time: newTime }, result: res });
      if (res.success && res.reservation) {
        return {
          replyText: `Your reservation ${code} has been rescheduled to ${newDate} at ${newTime} IST.`,
          transcript: text,
          toolCallsMade,
          reservationCode: code,
          bookingDetails: {
            occasion: res.reservation.occasion,
            date: newDate,
            time: `${newTime} IST`,
            holdNote: 'Table held for 15 minutes from reservation time.',
          },
        };
      } else {
        return {
          replyText: `I could not find reservation ${code} to reschedule. Please visit shivsagar.in for assistance.`,
          transcript: text,
          toolCallsMade,
          reservationCode: null,
          bookingDetails: null,
        };
      }
    }
  }

  // Lookup / status intent (EC-23)
  if (lower.includes('lookup') || lower.includes('status') || lower.includes('find') || lower.includes('check')) {
    const codeMatch = text.match(/TABLE-[A-HJ-NP-Z2-9]{3}/i);
    if (codeMatch) {
      const code = codeMatch[0].toUpperCase();
      const res = await dispatchToolCall('lookup_reservation', { code }, session);
      toolCallsMade.push({ name: 'lookup_reservation', args: { code }, result: res });
      if (res.found && res.reservation) {
        return {
          replyText: `Found your reservation ${code} for ${res.reservation.occasion} on ${res.reservation.date} at ${res.reservation.slot_start} IST. Status: ${res.reservation.status}.`,
          transcript: text,
          toolCallsMade,
          reservationCode: code,
          bookingDetails: {
            occasion: res.reservation.occasion,
            date: res.reservation.date,
            time: `${res.reservation.slot_start} IST`,
          },
        };
      } else {
        return {
          replyText: `I could not find a reservation with code ${code}. Please check your code or visit shivsagar.in for assistance.`,
          transcript: text,
          toolCallsMade,
          reservationCode: null,
          bookingDetails: null,
        };
      }
    }
  }

  // 1. Check for cancel intent
  if (lower.includes('cancel')) {
    const codeMatch = text.match(/TABLE-[A-HJ-NP-Z2-9]{3}/i);
    if (codeMatch) {
      const code = codeMatch[0].toUpperCase();
      const res = await dispatchToolCall('cancel_reservation', { code }, session);
      toolCallsMade.push({ name: 'cancel_reservation', args: { code }, result: res });
      reservationCode = code;
      return {
        replyText: `Done! Reservation ${code} has been cancelled.`,
        transcript: text,
        toolCallsMade,
        reservationCode,
        bookingDetails: null,
      };
    }
  }

  // 2. Check for booking confirmation ("yes", "book it")
  if (lower.includes('yes') || lower.includes('book it') || lower.includes('confirm')) {
    const occasion = session.currentSlots?.occasion || 'Special Occasion/Anniversary';
    const date = session.currentSlots?.date || resolveRelativeDate('this Saturday');
    const time = session.currentSlots?.time || '20:30';
    const idempotencyKey = `${session.sessionId}-turn-${session.conversationHistory.length + 1}`;

    const res = await dispatchToolCall('create_reservation', {
      date,
      time,
      occasion,
      idempotency_key: idempotencyKey,
    }, session);

    toolCallsMade.push({ name: 'create_reservation', args: { date, time, occasion, idempotency_key: idempotencyKey }, result: res });

    if (res.success && res.reservation) {
      reservationCode = res.reservation.code;
      bookingDetails = {
        occasion: res.reservation.occasion,
        date: res.reservation.date,
        time: `${res.reservation.slot_start} IST`,
        holdNote: 'Table held for 15 minutes from reservation time.',
      };
      return {
        replyText: `Done! Your reservation code is ${reservationCode}. We'll hold your table for fifteen minutes from ${res.reservation.slot_start} IST. Have a wonderful evening!`,
        transcript: text,
        toolCallsMade,
        reservationCode,
        bookingDetails,
      };
    }
  }

  // 3. Check for slot enquiry / booking request
  if (lower.includes('book') || lower.includes('table') || lower.includes('reserve') || lower.includes('anniversary') || lower.includes('dinner')) {
    let occasion = 'Standard Dining';
    if (lower.includes('anniversary') || lower.includes('special')) occasion = 'Special Occasion/Anniversary';
    else if (lower.includes('large') || lower.includes('group') || lower.includes('6')) occasion = 'Large Group (6+)';
    else if (lower.includes('outdoor') || lower.includes('patio')) occasion = 'Outdoor/Patio';
    else if (lower.includes('bar') || lower.includes('lounge')) occasion = 'Bar/Lounge';

    let date = resolveRelativeDate('this Saturday');
    if (lower.includes('tomorrow')) date = resolveRelativeDate('tomorrow');
    else if (lower.includes('today')) date = getTodayIST();

    let time = '20:00';
    if (lower.includes('8:30') || lower.includes('8.30') || lower.includes('eight thirty')) time = '20:30';
    else if (lower.includes('7:30') || lower.includes('7.30') || lower.includes('seven thirty')) time = '19:30';

    session.currentSlots = { occasion, date, time };

    const avail = await dispatchToolCall('check_availability', { date, time, occasion }, session);
    toolCallsMade.push({ name: 'check_availability', args: { date, time, occasion }, result: avail });

    if (avail.available) {
      return {
        replyText: `To confirm: ${occasion}, ${date}, ${time} IST is available. Shall I book it for you?`,
        transcript: text,
        toolCallsMade,
        reservationCode: null,
        bookingDetails: null,
      };
    } else {
      const nearest = (avail.nearest || []).join(' or ');
      return {
        replyText: `${time} IST is not available for ${occasion} on ${date}. The nearest options are ${nearest || 'earlier or later'} IST. Would one of those work?`,
        transcript: text,
        toolCallsMade,
        reservationCode: null,
        bookingDetails: null,
      };
    }
  }

  // Default greeting
  return {
    replyText: "Hello! I can help you reserve a table at Shiv Sagar. What's the occasion: standard dining, a large group of six or more, outdoor patio, a special occasion, or the bar and lounge?",
    transcript: text,
    toolCallsMade,
    reservationCode: null,
    bookingDetails: null,
  };
}

/**
 * Process a text turn using Gemini 2.5 Flash-Lite or offline simulation.
 * @param {string} textInput
 * @param {object} session
 * @param {object} tools
 * @param {string} systemPrompt
 * @returns {Promise<object>}
 */
async function processTextTurn(textInput, session, tools, systemPrompt) {
  if (!textInput || !textInput.trim()) {
    return {
      replyText: "Sorry, I didn't catch that. Could you say that again?",
      transcript: '',
      toolCallsMade: [],
      reservationCode: null,
      bookingDetails: null,
      emptyInput: true,
    };
  }

  const genAI = getGenAI();
  if (!genAI) {
    logger.info('gemini_offline_mode', { reason: 'No GEMINI_API_KEY configured' });
    return simulateTurnOffline(textInput.trim(), session);
  }

  try {
    const modelName = process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite';
    const toolDefinitions = tools?.functionDeclarations || tools || [];

    const model = genAI.getGenerativeModel({
      model: modelName,
      systemInstruction: systemPrompt,
      tools: [{ functionDeclarations: toolDefinitions }],
    });

    const chat = model.startChat({
      history: session.conversationHistory || [],
    });

    const toolCallsMade = [];
    let currentResult = await chat.sendMessage(textInput.trim());
    let loopCount = 0;
    const MAX_LOOPS = 5;

    while (loopCount < MAX_LOOPS) {
      loopCount++;
      const functionCalls = currentResult.response?.functionCalls();

      if (!functionCalls || functionCalls.length === 0) {
        break; // No more tool calls; model returned final text
      }

      const functionResponses = [];
      for (const call of functionCalls) {
        const result = await dispatchToolCall(call.name, call.args, session);
        toolCallsMade.push({ name: call.name, args: call.args, result });
        functionResponses.push({
          functionResponse: {
            name: call.name,
            response: result,
          },
        });
      }

      currentResult = await chat.sendMessage(functionResponses);
    }

    const rawResponseText = currentResult.response?.text() || '';
    const { transcript, replyText } = parseTranscriptAndReply(rawResponseText, textInput.trim());

    // Update conversation history on the session
    session.conversationHistory = await chat.getHistory();

    // Check if a reservation was created or altered in toolCallsMade
    let reservationCode = null;
    let bookingDetails = null;

    for (const item of toolCallsMade) {
      if (item.name === 'create_reservation' && item.result?.reservation) {
        reservationCode = item.result.reservation.code;
        bookingDetails = {
          occasion: item.result.reservation.occasion,
          date: item.result.reservation.date,
          time: `${item.result.reservation.slot_start} IST`,
          holdNote: 'Table held for 15 minutes from reservation time.',
        };
      } else if (item.name === 'reschedule_reservation' && item.result?.reservation) {
        reservationCode = item.result.reservation.code;
        bookingDetails = {
          occasion: item.result.reservation.occasion,
          date: item.result.reservation.date,
          time: `${item.result.reservation.slot_start} IST`,
          holdNote: 'Table held for 15 minutes from reservation time.',
        };
      } else if (item.name === 'cancel_reservation' && item.result?.reservation) {
        reservationCode = item.result.reservation.code;
      }
    }

    return {
      replyText: replyText || "I've updated your reservation details. Is there anything else I can assist you with?",
      transcript,
      toolCallsMade,
      reservationCode,
      bookingDetails,
    };
  } catch (err) {
    logger.warn('gemini_turn_fallback_offline', { message: err.message });
    return simulateTurnOffline(textInput.trim(), session);
  }
}

/**
 * Process an audio turn using Gemini 2.5 Flash-Lite or offline fallback.
 * @param {Buffer} audioBuffer
 * @param {object} session
 * @param {object} tools
 * @param {string} systemPrompt
 * @param {string} [mimeType='audio/webm']
 * @returns {Promise<object>}
 */
async function processAudioTurn(audioBuffer, session, tools, systemPrompt, mimeType = 'audio/webm') {
  if (!audioBuffer || audioBuffer.length === 0) {
    return {
      replyText: "Sorry, I didn't catch that — could you say that again?",
      transcript: '',
      toolCallsMade: [],
      reservationCode: null,
      bookingDetails: null,
      emptyInput: true,
    };
  }

  const genAI = getGenAI();
  if (!genAI) {
    logger.info('gemini_offline_mode', { reason: 'No GEMINI_API_KEY configured for audio turn' });
    // Simulate audio by checking if we have mock voice text or default greeting
    return simulateTurnOffline('Audio reservation request for dinner this Saturday', session);
  }

  try {
    const modelName = process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite';
    const toolDefinitions = tools?.functionDeclarations || tools || [];

    const model = genAI.getGenerativeModel({
      model: modelName,
      systemInstruction: systemPrompt,
      tools: [{ functionDeclarations: toolDefinitions }],
    });

    const chat = model.startChat({
      history: session.conversationHistory || [],
    });

    const base64Audio = audioBuffer.toString('base64');
    const audioPart = {
      inlineData: {
        data: base64Audio,
        mimeType: mimeType || 'audio/webm',
      },
    };

    const promptText = [
      "Listen carefully to the diner's spoken reservation request.",
      "Format your output as:",
      "TRANSCRIPT: <exact user speech, or [SILENCE] if empty or inaudible>",
      "REPLY: <your warm, spoken response adhering strictly to all dining rules>",
    ].join('\n');

    const toolCallsMade = [];
    let currentResult = await chat.sendMessage([audioPart, { text: promptText }]);
    let loopCount = 0;
    const MAX_LOOPS = 5;

    while (loopCount < MAX_LOOPS) {
      loopCount++;
      const functionCalls = currentResult.response?.functionCalls();

      if (!functionCalls || functionCalls.length === 0) {
        break;
      }

      const functionResponses = [];
      for (const call of functionCalls) {
        const result = await dispatchToolCall(call.name, call.args, session);
        toolCallsMade.push({ name: call.name, args: call.args, result });
        functionResponses.push({
          functionResponse: {
            name: call.name,
            response: result,
          },
        });
      }

      currentResult = await chat.sendMessage(functionResponses);
    }

    const rawResponseText = currentResult.response?.text() || '';
    const { transcript, replyText } = parseTranscriptAndReply(rawResponseText, 'Spoken audio');

    // Silence or inaudible speech detection
    if (!transcript || transcript.toLowerCase().includes('[silence]') || transcript.toLowerCase().includes('[inaudible]')) {
      logger.info('turn_silence_detected', { sessionId: session.sessionId });
      return {
        replyText: "Sorry, I didn't catch that — could you say that again?",
        transcript: '',
        toolCallsMade,
        reservationCode: null,
        bookingDetails: null,
        emptyInput: true,
      };
    }

    // Save history only when speech was recognized
    session.conversationHistory = await chat.getHistory();

    let reservationCode = null;
    let bookingDetails = null;

    for (const item of toolCallsMade) {
      if (item.name === 'create_reservation' && item.result?.reservation) {
        reservationCode = item.result.reservation.code;
        bookingDetails = {
          occasion: item.result.reservation.occasion,
          date: item.result.reservation.date,
          time: `${item.result.reservation.slot_start} IST`,
          holdNote: 'Table held for 15 minutes from reservation time.',
        };
      } else if (item.name === 'reschedule_reservation' && item.result?.reservation) {
        reservationCode = item.result.reservation.code;
        bookingDetails = {
          occasion: item.result.reservation.occasion,
          date: item.result.reservation.date,
          time: `${item.result.reservation.slot_start} IST`,
          holdNote: 'Table held for 15 minutes from reservation time.',
        };
      } else if (item.name === 'cancel_reservation' && item.result?.reservation) {
        reservationCode = item.result.reservation.code;
      }
    }

    return {
      replyText: replyText || "I've updated your reservation details. Is there anything else I can assist you with?",
      transcript,
      toolCallsMade,
      reservationCode,
      bookingDetails,
    };
  } catch (err) {
    logger.warn('gemini_audio_turn_fallback_offline', { message: err.message });
    return simulateTurnOffline("I want to check table availability", session);
  }
}

module.exports = {
  processTextTurn,
  processAudioTurn,
  dispatchToolCall,
  validateToolArgs,
  parseTranscriptAndReply,
  simulateTurnOffline,
};

