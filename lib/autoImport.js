// lib/autoImport.js
// Runs quietly when Rima opens: finds exams/deadlines on your calendar that Rima doesn't know yet,
// adds them to the right course, and keeps their times up to date. No review step.
// SERVER ONLY.

import "server-only";
import { getDB, currentUserId } from "./db.js";
import { getSettings } from "./settings.js";
import { getConnection, updateConnection } from "./connections.js";
import { zonedToISO } from "./dates.js";
import * as google from "./destinations/google.js";
import { candidates, matchEvents } from "./calendarImport.js";

const LOOKAHEAD_DAYS = 45;

// Only one calendar check at a time. (Opening Today can fire two checks at once in development,
// and both used to add the same new exam → duplicates.)
export function autoImportFromCalendar(userId = currentUserId()) {
  const g = globalThis;
  const run = (g.__rimaImportChain || Promise.resolve()).then(() => runImport(userId));
  g.__rimaImportChain = run.catch(() => null);
  return run;
}

async function runImport(userId) {
  const conn = await getConnection("google", userId);
  if (!conn || !google.googleConfigured()) return { skipped: "no_google" };
  if (!(conn.data?.scopes || "").includes("calendar.events.owned.readonly")) return { skipped: "no_permission" };

  const db = getDB();
  const settings = await getSettings(userId);
  const tz = settings.timezone;
  const token = await google.accessToken(conn, (fresh) => updateConnection("google", fresh, userId));
  const now = new Date();
  const events = await google.listEvents(token, {
    timeMin: now.toISOString(),
    timeMax: new Date(now.getTime() + LOOKAHEAD_DAYS * 86_400_000).toISOString(),
    timezone: tz,
  });

  const [{ data: courses }, { data: assignments }, { data: s }] = await Promise.all([
    db.from("courses").select("id, code, name").eq("user_id", userId),
    db.from("assignments").select("id, title, type, due_at, course_id, source_ref, created_at").eq("user_id", userId),
    db.from("user_settings").select("ignored_events").eq("user_id", userId).maybeSingle(),
  ]);
  const ignored = new Set(s?.ignored_events || []);

  // Clean up: if the same calendar event was ever added twice, keep the oldest and remove the rest.
  let removedDupes = 0;
  const seenRef = new Map();
  for (const a of [...(assignments || [])].sort((x, y) => (x.created_at || "").localeCompare(y.created_at || ""))) {
    if (!a.source_ref) continue;
    if (!seenRef.has(a.source_ref)) {
      seenRef.set(a.source_ref, a.id);
      continue;
    }
    await db.from("assignments").delete().eq("id", a.id).eq("user_id", userId);
    removedDupes++;
  }
  if (removedDupes) {
    for (let i = assignments.length - 1; i >= 0; i--) {
      const a = assignments[i];
      if (a.source_ref && seenRef.get(a.source_ref) !== a.id) assignments.splice(i, 1);
    }
  }

  const byRef = new Map((assignments || []).filter((a) => a.source_ref).map((a) => [a.source_ref, a]));

  let updated = 0;
  let added = 0;

  // 1) Already imported: keep the time in step with the calendar.
  for (const ev of events) {
    const a = byRef.get(ev.id);
    if (!a) continue;
    const start = ev.start?.dateTime || (ev.start?.date ? zonedToISO(ev.start.date, null, tz) : null);
    if (!start) continue;
    const due = new Date(start).toISOString();
    if (a.due_at && Math.abs(new Date(a.due_at).getTime() - new Date(due).getTime()) < 60_000) continue;
    await db.from("assignments").update({ due_at: due }).eq("id", a.id).eq("user_id", userId);
    updated++;
  }

  // 2) New ones: only ask the AI when there's something new (keeps the free quota for real work).
  const fresh = candidates(events).filter((e) => !byRef.has(e.id) && !ignored.has(e.id));
  if (fresh.length) {
    const rows = await matchEvents({ events: fresh, courses: courses || [], assignments: assignments || [], timezone: tz });
    const newCourses = new Map();
    for (const r of rows) {
      let courseId = r.course_id;
      if (!courseId) {
        const name = (r.new_course_name || "Other").trim();
        const key = name.toLowerCase();
        if (!newCourses.has(key)) {
          const { data, error } = await db.from("courses").insert({ user_id: userId, name }).select("id").single();
          if (error) throw new Error(error.message);
          newCourses.set(key, data.id);
        }
        courseId = newCourses.get(key);
      }
      const due_at = zonedToISO(r.date, r.time || null, tz);
      if (r.existing_id) {
        // Same exam you already have from a syllabus: use the calendar's exact time.
        await db.from("assignments").update({ due_at, source_ref: r.event_id }).eq("id", r.existing_id).eq("user_id", userId);
        updated++;
      } else {
        // double-check right before adding (belt and braces against duplicates)
        const { data: already } = await db.from("assignments").select("id").eq("user_id", userId).eq("source_ref", r.event_id).limit(1);
        if (already?.length) continue;
        const { error } = await db.from("assignments").insert({
          user_id: userId,
          course_id: courseId,
          title: r.title.slice(0, 300),
          type: r.type || "other",
          due_at,
          confirmed: true,
          source_ref: r.event_id,
        });
        if (error) throw new Error(error.message);
        added++;
      }
    }
  }

  return { added, updated: updated + removedDupes };
}

/** Remember a calendar event you removed from Rima, so it isn't added again. */
export async function ignoreEvent(eventId, userId = currentUserId()) {
  if (!eventId) return;
  const db = getDB();
  const { data } = await db.from("user_settings").select("ignored_events").eq("user_id", userId).maybeSingle();
  const list = new Set(data?.ignored_events || []);
  list.add(eventId);
  await db.from("user_settings").update({ ignored_events: [...list] }).eq("user_id", userId);
}
