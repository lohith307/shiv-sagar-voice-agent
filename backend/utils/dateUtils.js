/**
 * dateUtils.js — IST date/time helpers
 *
 * All operations are in IST (UTC+05:30). India does not observe DST.
 *
 * Key functions:
 *   getNowIST()                      → current Date in IST
 *   resolveRelativeDate(phrase, now) → 'YYYY-MM-DD'
 *   formatDateForDisplay(date, time) → 'Saturday, 21 November, 8:30 PM IST'
 *   formatForSpeech(date, time)      → 'Saturday, twenty-first November, eight thirty PM IST'
 *   isWithinBookingWindow(date)      → boolean (max BOOKING_WINDOW_DAYS ahead)
 *   isInPast(date, time)             → boolean
 *   parseISTDate(isoDate)            → Date object at midnight IST
 */

'use strict';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000; // UTC+05:30 in ms
const BOOKING_WINDOW_DAYS = parseInt(process.env.BOOKING_WINDOW_DAYS ?? '30', 10);

// ─── Core IST helpers ────────────────────────────────────────────────────────

/** Get current moment as a Date whose UTC value represents IST midnight for today */
function getNowIST() {
  return new Date(Date.now());
}

/** Convert a Date to IST by adding the offset */
function toIST(date) {
  return new Date(date.getTime() + IST_OFFSET_MS);
}

/**
 * Get today's date string in YYYY-MM-DD (IST).
 * @param {Date} [now] - Optional override for testing
 */
function getTodayIST(now = new Date()) {
  const ist = toIST(now);
  return _dateToISO(ist);
}

function _dateToISO(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Day-of-week index (0=Sun, 1=Mon … 6=Sat) for a YYYY-MM-DD date string */
function _getDOW(isoDate) {
  // Parse as UTC midnight so no timezone shift issues
  const [y, mo, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
}

/** Add N calendar days to a YYYY-MM-DD string */
function _addDays(isoDate, n) {
  const [y, mo, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return _dateToISO(dt);
}

// ─── Relative date resolver ──────────────────────────────────────────────────

const DOW_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/**
 * Resolve a relative date phrase to 'YYYY-MM-DD'.
 *
 * Supported phrases (case-insensitive):
 *   today, tomorrow, day after tomorrow
 *   this <weekday>, next <weekday>
 *   <weekday> (interpreted as "this or coming <weekday>")
 *
 * Returns null if the phrase cannot be resolved.
 *
 * @param {string} phrase
 * @param {Date}   [now]  - Optional override for testing (UTC Date representing now)
 */
function resolveRelativeDate(phrase, now = new Date()) {
  if (!phrase) return null;
  const p = phrase.trim().toLowerCase();
  const today = getTodayIST(now);
  const todayDOW = _getDOW(today);

  if (p === 'today') return today;
  if (p === 'tomorrow') return _addDays(today, 1);
  if (p === 'day after tomorrow' || p === 'day after tom') return _addDays(today, 2);

  // "this saturday", "next friday", "saturday", "on friday" etc.
  for (let i = 0; i < DOW_NAMES.length; i++) {
    const name = DOW_NAMES[i];
    if (!p.includes(name)) continue;

    const isNext = p.startsWith('next');
    let daysAhead = (i - todayDOW + 7) % 7;

    if (isNext) {
      // "next saturday" = the saturday of NEXT week (at least 7 days away if today is saturday)
      daysAhead = daysAhead === 0 ? 7 : daysAhead + 7;
    } else {
      // "this saturday" or just "saturday" = the coming saturday (if today is saturday → today)
      if (daysAhead === 0 && p.startsWith('this')) daysAhead = 0;
      if (daysAhead === 0 && !p.startsWith('this')) daysAhead = 7; // "saturday" with no qualifier = next occurrence
    }

    return _addDays(today, daysAhead);
  }

  // Try to parse an explicit date like "21 November" or "November 21"
  const explicitDate = _parseExplicitDate(phrase, now);
  if (explicitDate) return explicitDate;

  return null;
}

/** Try to parse "21 November 2026", "21 Nov", "November 21" etc. */
function _parseExplicitDate(phrase, now) {
  const months = ['january','february','march','april','may','june','july','august','september','october','november','december'];
  const p = phrase.toLowerCase();
  for (let mi = 0; mi < months.length; mi++) {
    const abbr = months[mi].slice(0, 3);
    if (!p.includes(months[mi]) && !p.includes(abbr)) continue;

    // Extract day number
    const dayMatch = p.match(/\b(\d{1,2})\b/);
    if (!dayMatch) continue;
    const day = parseInt(dayMatch[1], 10);
    if (day < 1 || day > 31) continue;

    // Year — use current or next if month has passed
    const nowIST = toIST(now);
    let year = nowIST.getUTCFullYear();
    const currentMonth = nowIST.getUTCMonth(); // 0-indexed
    if (mi < currentMonth) year++; // month already passed this year

    // Extract year override if present (e.g. "21 Nov 2027")
    const yearMatch = p.match(/\b(20\d{2})\b/);
    if (yearMatch) year = parseInt(yearMatch[1], 10);

    const candidate = `${year}-${String(mi + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    // Validate the date actually exists
    const dt = new Date(Date.UTC(year, mi, day));
    if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== mi) return null;
    return candidate;
  }
  return null;
}

// ─── Validation helpers ──────────────────────────────────────────────────────

/**
 * Check whether a YYYY-MM-DD date is within the allowed booking window.
 * @param {string} isoDate
 * @param {Date}   [now]
 */
function isWithinBookingWindow(isoDate, now = new Date()) {
  const today = getTodayIST(now);
  if (isoDate < today) return false; // past date
  const maxDate = _addDays(today, BOOKING_WINDOW_DAYS);
  return isoDate <= maxDate;
}

/**
 * Check whether a date+time slot has already passed (in IST).
 * @param {string} isoDate - 'YYYY-MM-DD'
 * @param {string} hhmm    - 'HH:mm'
 * @param {Date}   [now]
 */
function isInPast(isoDate, hhmm, now = new Date()) {
  const [y, mo, d] = isoDate.split('-').map(Number);
  const [h, m]     = hhmm.split(':').map(Number);

  // Build the slot's UTC timestamp (slot is in IST = UTC+5:30)
  const slotUTC = Date.UTC(y, mo - 1, d, h, m) - IST_OFFSET_MS;
  return now.getTime() >= slotUTC;
}

// ─── Display / speech formatters ─────────────────────────────────────────────

const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const DOW_DISPLAY = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];

/**
 * Format a date and time for display (not speech).
 * @param {string} isoDate - 'YYYY-MM-DD'
 * @param {string} hhmm    - 'HH:mm'
 * @returns {string}  e.g. 'Saturday, 21 November 2026, 8:30 PM IST'
 */
function formatDateForDisplay(isoDate, hhmm) {
  const [y, mo, d] = isoDate.split('-').map(Number);
  const dow = DOW_DISPLAY[_getDOW(isoDate)];
  const month = MONTH_NAMES[mo - 1];
  const timeStr = _formatTime12h(hhmm);
  return `${dow}, ${d} ${month} ${y}, ${timeStr} IST`;
}

/**
 * Format date+time for Text-to-Speech — numbers are words, letters are spaced.
 * @param {string} isoDate - 'YYYY-MM-DD'
 * @param {string} hhmm    - 'HH:mm'
 * @returns {string}  e.g. 'Saturday, twenty-first November, eight thirty PM IST'
 */
function formatForSpeech(isoDate, hhmm) {
  const [, mo, d] = isoDate.split('-').map(Number);
  const dow = DOW_DISPLAY[_getDOW(isoDate)];
  const month = MONTH_NAMES[mo - 1];
  const ordinal = _ordinalWord(d);
  const timeWords = _timeToWords(hhmm);
  return `${dow}, ${ordinal} ${month}, ${timeWords} IST`;
}

/** Format a reservation code for speech: 'TABLE-B9K' → 'T-A-B-L-E, B, nine, K' */
function formatCodeForSpeech(code) {
  if (!code) return '';
  const [prefix, suffix] = code.split('-');
  const prefixSpelled = prefix.split('').join('-');
  const suffixSpelled = suffix.split('').map(_charToWord).join(', ');
  return `${prefixSpelled}, ${suffixSpelled}`;
}

// ─── Internal speech helpers ─────────────────────────────────────────────────

function _formatTime12h(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return m === 0 ? `${h12}:00 ${period}` : `${h12}:${String(m).padStart(2,'0')} ${period}`;
}

const ONES = ['','one','two','three','four','five','six','seven','eight','nine',
              'ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen',
              'seventeen','eighteen','nineteen'];
const TENS = ['','','twenty','thirty','forty','fifty'];

function _numberToWords(n) {
  if (n === 0) return 'zero';
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return o ? `${TENS[t]}-${ONES[o]}` : TENS[t];
}

const ORDINALS = {
  1:'first',2:'second',3:'third',4:'fourth',5:'fifth',6:'sixth',7:'seventh',
  8:'eighth',9:'ninth',10:'tenth',11:'eleventh',12:'twelfth',13:'thirteenth',
  14:'fourteenth',15:'fifteenth',16:'sixteenth',17:'seventeenth',18:'eighteenth',
  19:'nineteenth',20:'twentieth',21:'twenty-first',22:'twenty-second',
  23:'twenty-third',24:'twenty-fourth',25:'twenty-fifth',26:'twenty-sixth',
  27:'twenty-seventh',28:'twenty-eighth',29:'twenty-ninth',30:'thirtieth',31:'thirty-first',
};

function _ordinalWord(n) { return ORDINALS[n] ?? String(n); }

function _timeToWords(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  const hourWord = _numberToWords(h12);
  if (m === 0) return `${hourWord} ${period}`;
  const minWord = _numberToWords(m);
  return `${hourWord} ${minWord} ${period}`;
}

function _charToWord(c) {
  const DIGIT_WORDS = {'2':'two','3':'three','4':'four','5':'five','6':'six',
                       '7':'seven','8':'eight','9':'nine'};
  if (DIGIT_WORDS[c]) return DIGIT_WORDS[c];
  return c; // letters read aloud as-is
}

// ─── Exports ─────────────────────────────────────────────────────────────────

module.exports = {
  getNowIST,
  getTodayIST,
  resolveRelativeDate,
  isWithinBookingWindow,
  isInPast,
  formatDateForDisplay,
  formatForSpeech,
  formatCodeForSpeech,
  // Exposed for testing
  _addDays,
  _getDOW,
  _numberToWords,
  _ordinalWord,
  BOOKING_WINDOW_DAYS,
};

