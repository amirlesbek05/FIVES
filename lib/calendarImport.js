// lib/calendarImport.js
// Finds exams and deadlines you already put on your calendar and matches them to your courses.
// Nothing is saved here; you review first.
// SERVER ONLY.

import "server-only";
import { askAI } from "./ai.js";
import { localDate, localTime } from "./planner.js";

const KEYWORDS = /\b(exam|exams|final|finals|midterm|quiz|test|due|deadline|presentation|project|paper|report|essay|assignment)\b/i;
const TYPES = ["exam", "quiz", "project", "presentation", "paper", "assignment", "other"];

/** Pick calendar events that look like academic deadlines. */
export function candidates(events) {
  return events.filter(
    (e) =>
      e.status !== "cancelled" &&
      e.summary &&
      e.eventType !== "birthday" &&
      e.eventType !== "fromGmail" && // movie tickets, flights, etc.
      KEYWORDS.test(e.summary)
  );
}

/**
 * @param {object} opts
 * @param {Array} opts.events       Google Calendar events (already filtered by candidates())
 * @param {Array} opts.courses      [{id, code, name}]
 * @param {Array} opts.assignments  [{id, title, type, due_at, course_id, source_ref}]
 * @param {string} opts.timezone
 */
export async function matchEvents({ events, courses, assignments, timezone }) {
  const list = events.map((e) => ({
    event_id: e.id,
    title: e.summary.trim(),
    start: e.start?.dateTime || e.start?.date,
    all_day: !e.start?.dateTime,
  }));
  if (!list.length) return [];

  // 1) Ask the AI to label each event and match it to a course (falls back to simple rules if the AI fails).
  let labels = {};
  try {
    const { data } = await askAI({
      json: true,
      system:
        "You match a student's calendar events to their courses. " +
        'Return JSON: {"items":[{"event_id":string,"keep":boolean,"title":string,"type":"' +
        TYPES.join('"|"') +
        '","course_id":string|null,"new_course_name":string|null}]}. ' +
        "keep=false for things that are not academic deadlines or exams (e.g. club meetings, movies). " +
        "title: a clean title like \"Final Exam\" or \"Group Project Report\" (no course name in it). " +
        "course_id: the id of the matching course from the list, or null. " +
        "new_course_name: if no course matches, the course name in normal capitalization (e.g. \"Java Programming\"), else null. " +
        "Never invent courses that aren't implied by the event.",
      prompt: `Courses:\n${JSON.stringify(courses.map((c) => ({ id: c.id, code: c.code, name: c.name })))}\n\nEvents:\n${JSON.stringify(
        list.map(({ event_id, title }) => ({ event_id, title }))
      )}`,
    });
    for (const it of data?.items || []) labels[it.event_id] = it;
  } catch {
    labels = {};
  }

  // 2) Build review rows.
  const rows = [];
  const usedExisting = new Set(); // one calendar event per existing syllabus item
  for (const ev of list) {
    const ai = labels[ev.event_id] || ruleLabel(ev.title, courses);
    if (ai.keep === false) continue;
    if (assignments.some((a) => a.source_ref === ev.event_id)) continue; // already imported

    const ms = new Date(ev.start).getTime();
    const date = ev.all_day ? ev.start.slice(0, 10) : localDate(ms, timezone);
    const time = ev.all_day ? null : localTime(ms, timezone);
    const type = TYPES.includes(ai.type) ? ai.type : "other";
    const courseId = courses.some((c) => c.id === ai.course_id) ? ai.course_id : null;

    // Same course, same kind, within ~10 days → probably the same thing from your syllabus: update it instead.
    const existing = courseId
      ? assignments.find(
          (a) =>
            a.course_id === courseId &&
            !usedExisting.has(a.id) &&
            a.type === type &&
            a.due_at &&
            Math.abs(new Date(a.due_at).getTime() - ms) < 10 * 86_400_000
        )
      : null;

    if (existing) usedExisting.add(existing.id);
    rows.push({
      event_id: ev.event_id,
      calendar_title: ev.title,
      title: existing?.title || ai.title || ev.title,
      type,
      date,
      time,
      course_id: courseId,
      new_course_name: courseId ? null : ai.new_course_name || guessCourse(ev.title),
      existing_id: existing?.id || null,
      existing_due: existing?.due_at || null,
      keep: true,
    });
  }
  return rows;
}

// Simple fallback: "CONSUMER BEHAVIOR EXAM" → exam, course "Consumer Behavior".
function ruleLabel(title, courses) {
  const t = title.toLowerCase();
  const type = /exam|final|midterm|test/.test(t)
    ? "exam"
    : /quiz/.test(t)
      ? "quiz"
      : /presentation/.test(t)
        ? "presentation"
        : /project/.test(t)
          ? "project"
          : /paper|essay|report/.test(t)
            ? "paper"
            : "assignment";
  // Match only on the full course name or full code ("MKTG" alone is too loose: several classes share it).
  const course = courses.find((c) => {
    const name = (c.name || "").toLowerCase();
    const code = (c.code || "").toLowerCase().replace(/-\d+$/, "");
    return (name && t.includes(name)) || (code && t.includes(code));
  });
  return { keep: true, title: capitalize(type === "exam" ? "Final exam" : title), type, course_id: course?.id || null, new_course_name: null };
}

function guessCourse(title) {
  const cleaned = title.replace(new RegExp(KEYWORDS.source, "gi"), "").replace(/[^a-z0-9 ]/gi, " ").replace(/\s+/g, " ").trim();
  return cleaned ? cleaned.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : null;
}

function capitalize(s) {
  return s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s;
}
