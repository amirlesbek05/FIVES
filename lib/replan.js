// lib/replan.js
// (Re)plans study to-dos for everything upcoming, then syncs. Used by "Plan" and after imports.
// SERVER ONLY.

import "server-only";
import { getDB, currentUserId } from "./db.js";
import { getSettings } from "./settings.js";
import { getConnection, updateConnection } from "./connections.js";
import { planWork } from "./planner.js";
import { syncAll } from "./sync.js";
import * as google from "./destinations/google.js";

export async function replan(userId = currentUserId()) {
  const db = getDB();
  const settings = await getSettings(userId);
  const now = new Date();

  const { data: assignments, error } = await db
    .from("assignments")
    .select("id, title, type, weight, due_at, est_hours, status")
    .eq("user_id", userId)
    .gt("due_at", now.toISOString())
    .neq("status", "done");
  if (error) throw new Error(error.message);

  // Replace future, unfinished blocks.
  const { error: delErr } = await db
    .from("work_sessions")
    .delete()
    .eq("user_id", userId)
    .eq("done", false)
    .gt("starts_at", now.toISOString());
  if (delErr) throw new Error(delErr.message);

  // Avoid times you're busy on your main Google Calendar (if connected).
  let busy = [];
  let busyNote = null;
  const g = await getConnection("google", userId);
  if (g && google.googleConfigured() && assignments.length) {
    try {
      const token = await google.accessToken(g, (fresh) => updateConnection("google", fresh, userId));
      const maxDue = assignments.reduce((m, a) => (a.due_at > m ? a.due_at : m), now.toISOString());
      const cap = new Date(now.getTime() + 60 * 86_400_000).toISOString();
      busy = await google.freeBusy(token, {
        timeMin: now.toISOString(),
        timeMax: maxDue < cap ? maxDue : cap,
        timezone: settings.timezone,
      });
    } catch (e) {
      busyNote = `Couldn't read your Google busy times (${e.message}). Planned without them.`;
    }
  }

  const { sessions, unplaced } = planWork({ assignments, settings, busy, now });
  if (sessions.length) {
    const { error: insErr } = await db.from("work_sessions").insert(sessions.map((s) => ({ ...s, user_id: userId })));
    if (insErr) throw new Error(insErr.message);
  }

  const sync = await syncAll(userId).catch((e) => ({ results: [{ provider: "sync", error: e.message }] }));
  return { planned: sessions.length, unplaced, busyNote, used_calendar: busy.length > 0, sync };
}
