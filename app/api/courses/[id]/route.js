// DELETE /api/courses/:id → removes a course and all its assignments

import { getDB, currentUserId } from "@/lib/db";

export async function DELETE(_request, { params }) {
  const { id } = await params;
  try {
    const { error } = await getDB().from("courses").delete().eq("id", id).eq("user_id", currentUserId());
    if (error) throw new Error(error.message);
    return Response.json({ ok: true });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}
