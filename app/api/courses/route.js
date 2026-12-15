// /api/courses
// GET  → all your courses with their assignments
// POST → save a reviewed syllabus (course + the assignments you kept)

import { connection } from "next/server";
import { getDB, currentUserId } from "@/lib/db";
import { zonedToISO } from "@/lib/dates";
import { getSettings } from "@/lib/settings";

export async function GET() {
  await connection();
  try {
    const db = getDB();
    const { data, error } = await db
      .from("courses")
      .select("id, code, name, professor, term, color, created_at, assignments(id, title, type, due_at, weight, status, instructions)")
      .eq("user_id", currentUserId())
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    for (const c of data) c.assignments.sort((a, b) => (a.due_at || "9").localeCompare(b.due_at || "9"));
    return Response.json({ ok: true, courses: data });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}

export async function POST(request) {
  const body = await request.json().catch(() => null);
  const course = body?.course || {};
  const items = Array.isArray(body?.items) ? body.items : [];
  if (!course.name && !course.code) {
    return Response.json({ ok: false, error: "Give the course a name or code first." }, { status: 400 });
  }
  if (items.length === 0) {
    return Response.json({ ok: false, error: "Keep at least one item to save." }, { status: 400 });
  }

  try {
    const db = getDB();
    const TIMEZONE = (await getSettings().catch(() => null))?.timezone || "America/New_York";
    const userId = currentUserId();

    const { data: saved, error: courseErr } = await db
      .from("courses")
      .insert({
        user_id: userId,
        code: course.code || null,
        name: course.name || course.code,
        professor: course.professor || null,
        term: course.term || null,
        grading: body.grading || null,
        syllabus_text: (body.syllabus_text || "").slice(0, 200_000) || null,
        color: body.color || null,
      })
      .select("id")
      .single();
    if (courseErr) throw new Error(courseErr.message);

    const rows = items.map((it) => ({
      user_id: userId,
      course_id: saved.id,
      title: (it.title || "Untitled item").slice(0, 300),
      type: it.type || "other",
      due_at: it.due_date ? zonedToISO(it.due_date, it.due_time, TIMEZONE) : null,
      weight: typeof it.weight === "number" ? it.weight : null,
      instructions: it.instructions || null,
      confirmed: true, // you reviewed these on the review screen
    }));
    const { error: itemsErr } = await db.from("assignments").insert(rows);
    if (itemsErr) {
      await db.from("courses").delete().eq("id", saved.id); // don't leave a half-saved course behind
      throw new Error(itemsErr.message);
    }

    return Response.json({ ok: true, course_id: saved.id, saved: rows.length });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}
