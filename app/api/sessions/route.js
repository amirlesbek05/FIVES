// GET /api/sessions?days=7 → your upcoming work blocks

import { connection } from "next/server";
import { getDB, currentUserId } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { syncAll } from "@/lib/sync";
import { localDate, addDays } from "@/lib/planner";
import { zonedToISO } from "@/lib/dates";

export async function GET(request) {
  await connection();
  const days = Math.min(60, Number(request.nextUrl.searchParams.get("days")) || 7);
  const from = new Date(Date.now() - 3 * 3_600_000).toISOString(); // include blocks that started recently
  const to = new Date(Date.now() + days * 86_400_000).toISOString();
  try {
    const { data, error } = await getDB()
      .from("work_sessions")
      .select("id, starts_at, ends_at, goal, done, assignment_id, assignments(title, type, courses(code, name))")
      .eq("user_id", currentUserId())
      .gte("starts_at", from)
      .lte("starts_at", to)
      .order("starts_at");
    if (error) throw new Error(error.message);
    return Response.json({ ok: true, sessions: data });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}

// PATCH /api/sessions {id, done} → tick off a to-do
// Ticks every block for the same assignment on the same day (Notion shows them as one to-do), then syncs.
export async function PATCH(request) {
  const body = await request.json().catch(() => ({}));
  const db = getDB();
  const userId = currentUserId();
  try {
    const { data: s, error } = await db
      .from("work_sessions")
      .select("id, assignment_id, starts_at")
      .eq("id", body.id)
      .eq("user_id", userId)
      .single();
    if (error) throw new Error(error.message);

    const settings = await getSettings(userId);
    const day = localDate(new Date(s.starts_at).getTime(), settings.timezone);
    const from = zonedToISO(day, "00:00", settings.timezone);
    const to = zonedToISO(addDays(day, 1), "00:00", settings.timezone);

    const { error: upErr } = await db
      .from("work_sessions")
      .update({ done: Boolean(body.done) })
      .eq("user_id", userId)
      .eq("assignment_id", s.assignment_id)
      .gte("starts_at", from)
      .lt("starts_at", to);
    if (upErr) throw new Error(upErr.message);

    const sync = await syncAll(userId).catch((e) => ({ results: [{ provider: "sync", error: e.message }] }));
    return Response.json({ ok: true, sync });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 400 });
  }
}
