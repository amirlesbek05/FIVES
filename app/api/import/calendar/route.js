// POST /api/import/calendar → finds exams/deadlines on your Google Calendar (next ~6 weeks) for you to review.

import { getDB, currentUserId } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { getConnection, updateConnection } from "@/lib/connections";
import * as google from "@/lib/destinations/google";
import { candidates, matchEvents } from "@/lib/calendarImport";

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const days = Math.min(120, Math.max(7, Number(body.days) || 45));
  const userId = currentUserId();
  try {
    const conn = await getConnection("google", userId);
    if (!conn) throw new Error("Connect Google Calendar in Settings first (busy-times-only is fine).");
    const settings = await getSettings(userId);
    const token = await google.accessToken(conn, (fresh) => updateConnection("google", fresh, userId));

    const now = new Date();
    const events = await google.listEvents(token, {
      timeMin: now.toISOString(),
      timeMax: new Date(now.getTime() + days * 86_400_000).toISOString(),
      timezone: settings.timezone,
    });

    const db = getDB();
    const [{ data: courses }, { data: assignments }] = await Promise.all([
      db.from("courses").select("id, code, name").eq("user_id", userId),
      db.from("assignments").select("id, title, type, due_at, course_id, source_ref").eq("user_id", userId),
    ]);

    const rows = await matchEvents({
      events: candidates(events),
      courses: courses || [],
      assignments: assignments || [],
      timezone: settings.timezone,
    });
    return Response.json({ ok: true, rows, courses: courses || [], scanned: events.length });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 400 });
  }
}
