// lib/planner.js
// Plans work blocks before each deadline, inside your study hours, around things already on your calendar.
// Pure logic (no database, no AI), so it's easy to test and change.

import { zonedToISO } from "./dates.js";

// Rough hours each type of work takes, before adjusting for how much it's worth.
const BASE_HOURS = {
  exam: 6,
  project: 6,
  paper: 6,
  presentation: 4,
  quiz: 1.5,
  assignment: 2,
  reading: 1,
  participation: 0, // discussion posts etc. don't get blocks
  other: 1.5,
};

// How many days before the deadline Rima starts spreading the work.
const LEAD_DAYS = { exam: 10, project: 21, paper: 14, presentation: 10, quiz: 4, assignment: 7, reading: 3, other: 5 };

const STEP_MIN = 30; // check for free slots every 30 minutes
const GAP_MIN = 15; // keep 15 minutes between blocks and calendar events

/** How long an item will probably take, in hours. */
export function estimateHours(item) {
  if (typeof item.est_hours === "number" && item.est_hours > 0) return item.est_hours;
  const base = BASE_HOURS[item.type] ?? BASE_HOURS.other;
  if (!base) return 0;
  const w = typeof item.weight === "number" ? item.weight : null;
  const factor = w == null ? 1 : Math.min(1.6, Math.max(0.6, 0.6 + w / 30)); // 12% → 1x, 30% → 1.6x
  return Math.round(base * factor * 2) / 2;
}

/**
 * @param {object} opts
 * @param {Array}  opts.assignments  [{id, title, type, weight, due_at, est_hours}]
 * @param {object} opts.settings     {timezone, study_start, study_end, max_hours_per_day, block_minutes, days_off, buffer_days}
 * @param {Array}  [opts.busy]       [{start, end}] ISO times already taken (calendar events, kept blocks)
 * @param {Date}   [opts.now]
 * @returns {{ sessions: Array, unplaced: Array }}
 */
export function planWork({ assignments, settings, busy = [], now = new Date() }) {
  const tz = settings.timezone || "America/New_York";
  const blockMin = Math.max(30, Number(settings.block_minutes) || 90);
  const maxDayMin = Math.max(blockMin, (Number(settings.max_hours_per_day) || 4) * 60);
  const daysOff = new Set((settings.days_off || []).map(Number));
  const bufferDays = Math.max(0, Number(settings.buffer_days ?? 1));

  const taken = busy.map((b) => ({ start: new Date(b.start).getTime(), end: new Date(b.end).getTime() }));
  const minutesByDay = {}; // "YYYY-MM-DD" -> minutes planned that day
  const sessions = [];
  const unplaced = [];

  const startFloor = roundUp(now.getTime(), STEP_MIN);

  const todo = assignments
    .filter((a) => a.due_at && new Date(a.due_at).getTime() > now.getTime() && a.status !== "done")
    .sort((a, b) => a.due_at.localeCompare(b.due_at)); // most urgent first

  for (const a of todo) {
    const hours = estimateHours(a);
    if (hours < 0.5) continue; // tiny tasks (e.g. a follow-up email) stay as deadlines only
    const blocks = Math.max(1, Math.round((hours * 60) / blockMin));
    const due = new Date(a.due_at).getTime();

    // Finish `bufferDays` early when possible; if that's already past, just finish before the deadline.
    let windowEnd = due - bufferDays * 86_400_000;
    if (windowEnd <= startFloor + blockMin * 60_000) windowEnd = due - 60 * 60_000;
    const lead = (LEAD_DAYS[a.type] ?? 5) * 86_400_000;
    const windowStart = Math.max(startFloor, windowEnd - lead);
    if (windowEnd - windowStart < blockMin * 60_000) {
      unplaced.push({ id: a.id, title: a.title, reason: "Not enough time left before the deadline" });
      continue;
    }

    const days = localDays(windowStart, windowEnd, tz).filter((d) => !daysOff.has(weekday(d)));
    if (days.length === 0) {
      unplaced.push({ id: a.id, title: a.title, reason: "All days before the deadline are days off" });
      continue;
    }

    // Spread blocks evenly across the window, leaning toward the end (fresh before the deadline).
    const targets = [];
    for (let i = 0; i < blocks; i++) {
      const idx = Math.min(days.length - 1, Math.floor(((i + 1) * days.length) / (blocks + 0.5)));
      targets.push(idx);
    }

    let placed = 0;
    for (let i = 0; i < blocks; i++) {
      const slot = findSlot({ days, preferred: targets[i], settings, tz, blockMin, maxDayMin, taken, minutesByDay, windowStart, windowEnd });
      if (!slot) continue;
      taken.push({ start: slot.start, end: slot.end });
      minutesByDay[slot.day] = (minutesByDay[slot.day] || 0) + blockMin;
      placed++;
      sessions.push({
        assignment_id: a.id,
        starts_at: new Date(slot.start).toISOString(),
        ends_at: new Date(slot.end).toISOString(),
        goal: "",
        _title: a.title,
        _type: a.type,
      });
    }

    if (placed < blocks) {
      unplaced.push({
        id: a.id,
        title: a.title,
        reason: placed === 0 ? "No free time found in your study hours" : `Only found time for ${placed} of ${blocks} blocks`,
      });
    }
  }

  // Number the blocks per assignment in time order: "Study for Midterm (2/4)".
  sessions.sort((x, y) => x.starts_at.localeCompare(y.starts_at));
  const counts = {};
  for (const s of sessions) counts[s.assignment_id] = (counts[s.assignment_id] || 0) + 1;
  const seen = {};
  for (const s of sessions) {
    seen[s.assignment_id] = (seen[s.assignment_id] || 0) + 1;
    const verb = s._type === "exam" || s._type === "quiz" ? "Study for" : "Work on";
    s.goal = `${verb} ${s._title} (${seen[s.assignment_id]}/${counts[s.assignment_id]})`;
    delete s._title;
    delete s._type;
  }

  return { sessions, unplaced };
}

// Try the preferred day first, then the nearest days around it (later first, then earlier).
function findSlot({ days, preferred, settings, tz, blockMin, maxDayMin, taken, minutesByDay, windowStart, windowEnd }) {
  const order = [preferred];
  for (let d = 1; d < days.length; d++) {
    if (preferred + d < days.length) order.push(preferred + d);
    if (preferred - d >= 0) order.push(preferred - d);
  }
  for (const idx of order) {
    const day = days[idx];
    if ((minutesByDay[day] || 0) + blockMin > maxDayMin) continue;
    const dayStart = new Date(zonedToISO(day, settings.study_start || "10:00", tz)).getTime();
    const dayEnd = new Date(zonedToISO(day, settings.study_end || "22:00", tz)).getTime();
    for (let t = dayStart; t + blockMin * 60_000 <= dayEnd; t += STEP_MIN * 60_000) {
      const start = t;
      const end = t + blockMin * 60_000;
      if (start < windowStart || end > windowEnd) continue;
      const clash = taken.some((b) => start < b.end + GAP_MIN * 60_000 && end > b.start - GAP_MIN * 60_000);
      if (!clash) return { start, end, day };
    }
  }
  return null;
}

// Every local calendar date (YYYY-MM-DD) between two moments, in a timezone.
function localDays(fromMs, toMs, tz) {
  const out = [];
  let d = localDate(fromMs, tz);
  const last = localDate(toMs, tz);
  while (d <= last) {
    out.push(d);
    d = addDays(d, 1);
  }
  return out;
}

export function localDate(ms, tz) {
  return new Date(ms).toLocaleDateString("en-CA", { timeZone: tz });
}

export function localTime(ms, tz) {
  return new Date(ms).toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

export function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function weekday(dateStr) {
  return new Date(`${dateStr}T12:00:00Z`).getUTCDay();
}

function roundUp(ms, minutes) {
  const step = minutes * 60_000;
  return Math.ceil(ms / step) * step;
}
