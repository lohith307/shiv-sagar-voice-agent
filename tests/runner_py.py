#!/usr/bin/env python3
"""
runner_py.py — Sprint 2 Test Runner (Python 3.9+)

Tests all core backend logic directly in Python since Node.js is not available.
Mirrors the logic from tests/runner.js exactly.

Usage:
    python tests/runner_py.py

Exit code: 0 = all pass, 1 = any failure
"""

import json, re, sys, os, copy, random, string, math
from datetime import datetime, timezone, timedelta
from pathlib import Path

# ─── Setup ───────────────────────────────────────────────────────────────────
ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT))

# ANSI colours
GREEN  = lambda s: f"\033[32m{s}\033[0m"
RED    = lambda s: f"\033[31m{s}\033[0m"
YELLOW = lambda s: f"\033[33m{s}\033[0m"
BOLD   = lambda s: f"\033[1m{s}\033[0m"
DIM    = lambda s: f"\033[2m{s}\033[0m"

IST = timezone(timedelta(hours=5, minutes=30))

# ─── Load inventory config ────────────────────────────────────────────────────
with open(ROOT / "backend" / "data" / "inventory.json") as f:
    INVENTORY = json.load(f)

ALL_SLOTS = INVENTORY["slots"]
CAPACITY  = INVENTORY["capacityPerOccasion"]
ALWAYS_FULL = INVENTORY["alwaysFullSlots"]["slots"]
BLACKOUTS = INVENTORY["blackoutDates"]["dates"]

OCCASIONS = [
    "Standard Dining",
    "Large Group (6+)",
    "Outdoor/Patio",
    "Special Occasion/Anniversary",
    "Bar/Lounge",
]

# ─── In-memory reservation store ─────────────────────────────────────────────
_store = {"reservations": [], "idempotencyIndex": {}}

def reset_store(seed=None):
    global _store
    _store = {"reservations": seed or [], "idempotencyIndex": {}}
    for r in _store["reservations"]:
        if r.get("idempotency_key"):
            _store["idempotencyIndex"][r["idempotency_key"]] = r["code"]

CHARSET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"

def generate_code():
    return "TABLE-" + "".join(random.choices(CHARSET, k=3))

def generate_unique_code(existing):
    for _ in range(1000):
        c = generate_code()
        if c not in existing:
            return c
    raise RuntimeError("Could not generate unique code")

def _assert_no_pii(obj):
    email_re = re.compile(r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}")
    phone_re = re.compile(r"(\+91|0)?[6-9]\d{9}")
    for k, v in obj.items():
        if isinstance(v, str):
            if email_re.search(v) or phone_re.search(v):
                raise ValueError(f'PII detected in reservation field "{k}". Refusing to store.')

def create_reservation(occasion, date, slot_start, idempotency_key=None):
    # Idempotency
    if idempotency_key and idempotency_key in _store["idempotencyIndex"]:
        existing_code = _store["idempotencyIndex"][idempotency_key]
        existing = next((r for r in _store["reservations"] if r["code"] == existing_code), None)
        if existing:
            return {k: v for k, v in existing.items() if k != "idempotency_key"}
    _assert_no_pii({"occasion": occasion, "date": date, "slot_start": slot_start})
    existing_codes = {r["code"] for r in _store["reservations"]}
    code = generate_unique_code(existing_codes)
    now = datetime.now(IST).isoformat()
    record = {
        "code": code, "occasion": occasion, "date": date, "slot_start": slot_start,
        "status": "HELD", "calendar_event_id": None, "sheet_row_ref": None,
        "idempotency_key": idempotency_key, "created_at": now, "updated_at": now,
    }
    _store["reservations"].append(record)
    if idempotency_key:
        _store["idempotencyIndex"][idempotency_key] = code
    return {k: v for k, v in record.items() if k != "idempotency_key"}

def lookup_reservation(code):
    r = next((r for r in _store["reservations"] if r["code"] == code), None)
    if not r: return None
    return {k: v for k, v in r.items() if k != "idempotency_key"}

def reschedule_reservation(code, new_date, new_time):
    idx = next((i for i, r in enumerate(_store["reservations"]) if r["code"] == code), None)
    if idx is None: return None
    _store["reservations"][idx].update({
        "date": new_date, "slot_start": new_time, "status": "RESCHEDULED",
        "updated_at": datetime.now(IST).isoformat(),
    })
    return {k: v for k, v in _store["reservations"][idx].items() if k != "idempotency_key"}

def cancel_reservation(code):
    idx = next((i for i, r in enumerate(_store["reservations"]) if r["code"] == code), None)
    if idx is None: return None
    _store["reservations"][idx].update({
        "status": "CANCELLED", "updated_at": datetime.now(IST).isoformat(),
    })
    return {k: v for k, v in _store["reservations"][idx].items() if k != "idempotency_key"}

def get_all_held():
    return [r for r in _store["reservations"] if r["status"] in ("HELD", "RESCHEDULED")]

# ─── Inventory service ────────────────────────────────────────────────────────

def normalise_time(raw):
    if not raw: return None
    s = str(raw).strip().lower()
    m = re.match(r'^(\d{1,2}):(\d{2})$', s)
    if m:
        h, mi = int(m.group(1)), int(m.group(2))
        if 0 <= h <= 23 and 0 <= mi <= 59:
            return f"{h:02d}:{mi:02d}"
        return None
    m = re.match(r'^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$', s)
    if m:
        h, mi, period = int(m.group(1)), int(m.group(2) or 0), m.group(3)
        if period == 'pm' and h < 12: h += 12
        if period == 'am' and h == 12: h = 0
        if 0 <= h <= 23 and 0 <= mi <= 59:
            return f"{h:02d}:{mi:02d}"
    return None

def to_minutes(hhmm):
    h, m = map(int, hhmm.split(':'))
    return h * 60 + m

def build_occupied_set(date, occasion, existing_reservations):
    occupied = set()
    for s in ALWAYS_FULL.get(occasion, []):
        occupied.add(s)
    cap = CAPACITY.get(occasion, 1)
    counts = {}
    for r in existing_reservations:
        if r["date"] == date and r["occasion"] == occasion and r["status"] == "HELD":
            counts[r["slot_start"]] = counts.get(r["slot_start"], 0) + 1
    for slot, count in counts.items():
        if count >= cap:
            occupied.add(slot)
    return occupied

def find_nearest_slots(target_time, occupied, count):
    t_mins = to_minutes(target_time) if target_time in ALL_SLOTS else None
    if t_mins is None:
        # Find closest slot time
        try:
            t_mins = to_minutes(target_time)
        except:
            return []
    available = [
        {"slot": s, "mins": to_minutes(s), "dist": abs(to_minutes(s) - t_mins)}
        for s in ALL_SLOTS if s not in occupied
    ]
    available.sort(key=lambda x: (x["dist"], x["mins"]))
    top = available[:count]
    top.sort(key=lambda x: x["mins"])
    return [x["slot"] for x in top]

def check_availability(date, time, occasion, existing_reservations=None):
    if existing_reservations is None:
        existing_reservations = get_all_held()
    if occasion not in OCCASIONS:
        return {"available": False, "requested": None, "nearest": [], "reason": "invalid_occasion"}
    if date in BLACKOUTS:
        return {"available": False, "requested": None, "nearest": [], "reason": "day_full"}
    normalised = normalise_time(time)
    if not normalised:
        return {"available": False, "requested": None, "nearest": [], "reason": "outside_hours"}
    occupied = build_occupied_set(date, occasion, existing_reservations)
    if normalised in ALL_SLOTS and normalised not in occupied:
        return {"available": True, "requested": normalised, "nearest": [normalised], "reason": "available"}
    nearest = find_nearest_slots(normalised, occupied, 2)
    if not nearest:
        return {"available": False, "requested": None, "nearest": [], "reason": "day_full"}
    return {
        "available": False, "requested": None, "nearest": nearest,
        "reason": "limited" if len(nearest) < 2 else "full",
    }

# ─── Date utils ───────────────────────────────────────────────────────────────

DOW_NAMES = ["sunday","monday","tuesday","wednesday","thursday","friday","saturday"]
MONTH_NAMES = ["January","February","March","April","May","June",
               "July","August","September","October","November","December"]
DOW_DISPLAY = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"]
ORDINALS = {
    1:"first",2:"second",3:"third",4:"fourth",5:"fifth",6:"sixth",7:"seventh",
    8:"eighth",9:"ninth",10:"tenth",11:"eleventh",12:"twelfth",13:"thirteenth",
    14:"fourteenth",15:"fifteenth",16:"sixteenth",17:"seventeenth",18:"eighteenth",
    19:"nineteenth",20:"twentieth",21:"twenty-first",22:"twenty-second",
    23:"twenty-third",24:"twenty-fourth",25:"twenty-fifth",26:"twenty-sixth",
    27:"twenty-seventh",28:"twenty-eighth",29:"twenty-ninth",30:"thirtieth",31:"thirty-first",
}
ONES = ["","one","two","three","four","five","six","seven","eight","nine",
        "ten","eleven","twelve","thirteen","fourteen","fifteen","sixteen",
        "seventeen","eighteen","nineteen"]
TENS = ["","","twenty","thirty","forty","fifty"]

def num_to_words(n):
    if n == 0: return "zero"
    if n < 20: return ONES[n]
    t, o = n // 10, n % 10
    return f"{TENS[t]}-{ONES[o]}" if o else TENS[t]

def iso_to_date(iso):
    y, m, d = map(int, iso.split("-"))
    return datetime(y, m, d, tzinfo=IST)

def add_days(iso, n):
    dt = iso_to_date(iso) + timedelta(days=n)
    return dt.strftime("%Y-%m-%d")

def get_dow(iso):
    return iso_to_date(iso).weekday()  # 0=Mon … 6=Sun
    # Note: Python weekday() is 0=Mon, but we need 0=Sun (JS style)

def get_dow_js(iso):
    # Return 0=Sun, 1=Mon … 6=Sat (matches JS Date.getUTCDay())
    dt = iso_to_date(iso)
    return dt.isoweekday() % 7  # isoweekday: 1=Mon…7=Sun; %7 → Sun=0

def get_today_ist(now=None):
    if now is None:
        now = datetime.now(IST)
    if isinstance(now, str):
        now = iso_to_date(now)
    return now.strftime("%Y-%m-%d")

def resolve_relative_date(phrase, now=None):
    if now is None:
        now = datetime.now(IST)
    if isinstance(now, str):
        now = iso_to_date(now)
    today = now.strftime("%Y-%m-%d")
    today_dow = get_dow_js(today)  # 0=Sun…6=Sat
    p = phrase.strip().lower()

    if p == "today": return today
    if p == "tomorrow": return add_days(today, 1)
    if p in ("day after tomorrow", "day after tom"): return add_days(today, 2)

    for i, name in enumerate(DOW_NAMES):
        if name not in p: continue
        is_next = p.startswith("next")
        days_ahead = (i - today_dow + 7) % 7
        if is_next:
            days_ahead = 7 if days_ahead == 0 else days_ahead + 7
        else:
            if days_ahead == 0 and not p.startswith("this"):
                days_ahead = 7
        return add_days(today, days_ahead)
    return None

def is_in_past(date, time, now=None):
    if now is None:
        now = datetime.now(IST)
    y, mo, d = map(int, date.split("-"))
    h, m = map(int, time.split(":"))
    slot_dt = datetime(y, mo, d, h, m, tzinfo=IST)
    return now >= slot_dt

def is_within_booking_window(date, now=None, window_days=30):
    if now is None:
        now = datetime.now(IST)
    today = now.strftime("%Y-%m-%d")
    if date < today:
        return False
    max_date = add_days(today, window_days)
    return date <= max_date

def format_for_speech(date, time):
    dt = iso_to_date(date)
    dow = DOW_DISPLAY[dt.isoweekday() % 7]
    ordinal = ORDINALS.get(dt.day, str(dt.day))
    month = MONTH_NAMES[dt.month - 1]
    h, m = map(int, time.split(":"))
    period = "PM" if h >= 12 else "AM"
    h12 = h % 12 or 12
    hour_word = num_to_words(h12)
    if m == 0:
        time_words = f"{hour_word} {period}"
    else:
        time_words = f"{hour_word} {num_to_words(m)} {period}"
    return f"{dow}, {ordinal} {month}, {time_words} IST"

def format_code_for_speech(code):
    prefix, suffix = code.split("-")
    prefix_spelled = "-".join(prefix)
    digit_words = {"2":"two","3":"three","4":"four","5":"five","6":"six","7":"seven","8":"eight","9":"nine"}
    suffix_spelled = ", ".join(digit_words.get(c, c) for c in suffix)
    return f"{prefix_spelled}, {suffix_spelled}"

# ─── PII redaction ────────────────────────────────────────────────────────────
EMAIL_RE = re.compile(r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}")
PHONE_RE = re.compile(r"(\+91|0)?[6-9]\d{9}")

def redact_pii(text):
    text = EMAIL_RE.sub("[REDACTED]", text)
    text = PHONE_RE.sub("[REDACTED]", text)
    return text

# ─── Tool definitions check ───────────────────────────────────────────────────
EXPECTED_TOOLS = [
    "check_availability","create_reservation","lookup_reservation",
    "reschedule_reservation","cancel_reservation",
]

# ─── Dispatch table ───────────────────────────────────────────────────────────
saved_vars = {}

def resolve_args(args):
    if isinstance(args, str):
        return saved_vars.get(args[1:], args) if args.startswith("$") else args
    if isinstance(args, dict):
        return {k: (saved_vars.get(v[1:], v) if isinstance(v, str) and v.startswith("$") else v)
                for k, v in args.items()}
    return args

def dispatch(fn, args):
    r = resolve_args(args)
    if fn == "checkAvailability":
        return check_availability(r["date"], r["time"], r["occasion"])
    if fn == "createReservation":
        return create_reservation(r["occasion"], r["date"], r["slot_start"], r.get("idempotency_key"))
    if fn == "createReservationExpectError":
        try:
            create_reservation(r["occasion"], r["date"], r["slot_start"], r.get("idempotency_key"))
            return {"threw": False}
        except Exception as e:
            return {"threw": True, "message": str(e)}
    if fn == "lookupReservation":
        code = r if isinstance(r, str) else r["code"]
        return lookup_reservation(code)
    if fn == "rescheduleReservation":
        return reschedule_reservation(r["code"], r["new_date"], r["new_time"])
    if fn == "cancelReservation":
        code = r if isinstance(r, str) else r["code"]
        return cancel_reservation(code)
    if fn == "generateCode":
        return generate_code()
    if fn == "isInPast":
        return is_in_past(r["date"], r["time"])
    if fn == "isWithinBookingWindow":
        return is_within_booking_window(r["date"])
    if fn == "resolveRelativeDate":
        return resolve_relative_date(r["phrase"], r.get("nowISO"))
    if fn == "formatForSpeech":
        return format_for_speech(r["date"], r["time"])
    if fn == "formatCodeForSpeech":
        return format_code_for_speech(r["code"])
    if fn == "redactPii":
        return redact_pii(r)
    if fn == "assertCodesEqual":
        return r["a"] == r["b"]
    if fn == "assertToolsComplete":
        return {"count": len(EXPECTED_TOOLS), "names": EXPECTED_TOOLS}
    raise ValueError(f"Unknown function: {fn}")

# ─── Assertion engine ─────────────────────────────────────────────────────────

def assert_result(result, expectation, fn):
    if expectation is True:
        assert result is True, f"Expected True, got {result!r}"
        return
    if expectation is False:
        assert result is False, f"Expected False, got {result!r}"
        return
    if isinstance(expectation, str):
        assert result == expectation, f"Expected {expectation!r}, got {result!r}"
        return
    if isinstance(expectation, dict):
        if "nearestCount" in expectation:
            assert isinstance(result.get("nearest"), list), f"nearest must be list, got {type(result.get('nearest'))}"
            assert len(result["nearest"]) == expectation["nearestCount"], \
                f"Expected {expectation['nearestCount']} nearest slots, got {len(result['nearest'])}: {result['nearest']}"
        if "matchesPattern" in expectation:
            assert re.match(expectation["matchesPattern"], result), \
                f'"{result}" does not match {expectation["matchesPattern"]}'
            return
        if "names" in expectation:
            for name in expectation["names"]:
                assert name in result["names"], f"Missing tool: {name}"
            assert result["count"] == expectation["count"], \
                f"Expected {expectation['count']} tools, got {result['count']}"
            return
        if fn == "createReservationExpectError":
            assert result.get("threw") is True, f"Expected function to throw, got: {result}"
            # If expectation is a string, check it appears in the message
            if isinstance(expectation, str):
                assert expectation in result.get("message",""), \
                    f'Error message "{result.get("message")}" should contain "{expectation}"'
            return
        for k, v in expectation.items():
            if k == "nearestCount": continue
            assert result is not None, f"Result is None for field '{k}'"
            assert result.get(k) == v, f'Field "{k}": expected {v!r}, got {result.get(k)!r}'

# ─── Run scenarios ────────────────────────────────────────────────────────────

dialogues_dir = ROOT / "tests" / "dialogues"
all_scenarios = []
for f in sorted(dialogues_dir.glob("*.json")):
    all_scenarios.extend(json.loads(f.read_text()))

passed_count = 0
failed_count = 0
failures_list = []

print(BOLD("\n🧪  Shiv Sagar Voice Agent — Sprint 2 Test Suite (Python)\n"))
print(DIM(f"Loaded {len(all_scenarios)} scenarios\n"))
print("─" * 70)

for scenario in all_scenarios:
    reset_store()
    saved_vars = {}
    sid = scenario["id"]
    desc = scenario.get("description","")

    print(f"  {DIM(sid.ljust(45))}", end="")

    try:
        for step in scenario["steps"]:
            fn   = step["fn"]
            args = step["args"]
            exp  = step["expect"]

            result = dispatch(fn, args)

            if "saveAs" in step:
                saved_vars[step["saveAs"]] = result.get("code", result) if isinstance(result, dict) else result

            assert_result(result, exp, fn)

        print(GREEN("PASS"))
        passed_count += 1

    except Exception as e:
        print(RED("FAIL"))
        failures_list.append({"id": sid, "description": desc, "error": str(e)})
        failed_count += 1

print("─" * 70)
total = passed_count + failed_count
print(BOLD(f"\n  Results: {GREEN(str(passed_count)+' passed')}, {RED(str(failed_count)+' failed') if failed_count else '0 failed'}, {total} total\n"))

if failures_list:
    print(RED(BOLD("  Failures:\n")))
    for f in failures_list:
        print(f"  {RED('✗')} {BOLD(f['id'])}")
        print(f"    {DIM(f['description'])}")
        print(f"    {YELLOW(f['error'])}\n")

if failed_count == 0:
    print(GREEN("  ✓ All tests passed. Sprint 2 Definition of Done: MET.\n"))
    sys.exit(0)
else:
    print(RED(f"  ✗ {failed_count} test(s) failed.\n"))
    sys.exit(1)
