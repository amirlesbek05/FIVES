// POST /api/import/calendar/save {rows} → saves the exams/deadlines you kept, then re-plans study to-dos.

import { getDB, currentUserId } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { zonedToISO } from "@/lib/dates";
import { replan } from "@/lib/replan";

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const rows = (body.rows || []).filter((r) => r.keep && r.title && r.date);
  if (!rows.length) return Response.json({ ok: false, error: "Nothing selected." }, { status: 400 });

  const db = getDB();
  const userId = currentUserId();
  try {
    const { timezone } = await getSettings(userId);
    const newCourses = new Map(); // name → id, so two exams for one new course share it
    let created = 0;
    let updated = 0;

    for (const r of rows) {
      let courseId = r.course_id;
      if (!courseId) {
        const name = (r.new_course_name || "Other").trim();
        if (!newCourses.has(name.toLowerCase())) {
          const { data, error } = await db.from("courses").insert({ user_id: userId, name }).select("id").single();
          if (error) throw new Error(error.message);
          newCourses.set(name.toLowerCase(), data.id);
        }
        courseId = newCourses.get(name.toLowerCase());
      }

      const due_at = zonedToISO(r.date, r.time || null, timezone);
      if (r.existing_id) {
        const { error } = await db
          .from("assignments")
          .update({ due_at, source_ref: r.event_id, confirmed: true })
          .eq("id", r.existing_id)
          .eq("user_id", userId);
        if (error) throw new Error(error.message);
        updated++;
      } else {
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
        created++;
      }
    }

    const plan = await replan(userId);
    return Response.json({ ok: true, created, updated, new_courses: newCourses.size, plan });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}
