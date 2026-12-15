// PATCH /api/assignments/:id → mark done / undo, or edit title, date, weight
// Marking something done removes its future work blocks and updates your calendar / Notion.

import { getDB, currentUserId } from "@/lib/db";
import { syncAll } from "@/lib/sync";
import { ignoreEvent } from "@/lib/autoImport";

const EDITABLE = ["title", "type", "due_at", "weight", "instructions", "status", "est_hours"];

export async function PATCH(request, { params }) {
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const patch = {};
  for (const k of EDITABLE) if (k in body) patch[k] = body[k];
  if (patch.status && !["todo", "in_progress", "done"].includes(patch.status)) {
    return Response.json({ ok: false, error: "Unknown status." }, { status: 400 });
  }

  const db = getDB();
  const userId = currentUserId();
  try {
    const { error } = await db.from("assignments").update(patch).eq("id", id).eq("user_id", userId);
    if (error) throw new Error(error.message);

    if (patch.status === "done") {
      await db
        .from("work_sessions")
        .delete()
        .eq("user_id", userId)
        .eq("assignment_id", id)
        .eq("done", false)
        .gt("starts_at", new Date().toISOString());
    }

    const sync = await syncAll(userId).catch((e) => ({ results: [{ provider: "sync", error: e.message }] }));
    return Response.json({ ok: true, sync });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}

// DELETE /api/assignments/:id → remove one item. If it came from your calendar, it won't be auto-added again.
export async function DELETE(_request, { params }) {
  const { id } = await params;
  const db = getDB();
  const userId = currentUserId();
  try {
    const { data: a } = await db.from("assignments").select("source_ref").eq("id", id).eq("user_id", userId).maybeSingle();
    const { error } = await db.from("assignments").delete().eq("id", id).eq("user_id", userId);
    if (error) throw new Error(error.message);
    if (a?.source_ref) await ignoreEvent(a.source_ref, userId);
    const sync = await syncAll(userId).catch((e) => ({ results: [{ provider: "sync", error: e.message }] }));
    return Response.json({ ok: true, sync });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}
