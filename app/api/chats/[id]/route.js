// /api/chats/:id  GET → one chat with its messages · PATCH {title} → rename · DELETE → remove

import { connection } from "next/server";
import { getChat, renameChat, deleteChat, isMissingTable } from "@/lib/chats";

function fail(err) {
  if (isMissingTable(err)) return Response.json({ ok: false, missing: true, error: "Saved chats need one setup step: run supabase/chats.sql in Supabase." });
  return Response.json({ ok: false, error: err.message }, { status: 500 });
}

export async function GET(_request, { params }) {
  await connection();
  const { id } = await params;
  try {
    const chat = await getChat(id);
    return chat ? Response.json({ ok: true, chat }) : Response.json({ ok: false, error: "Chat not found." }, { status: 404 });
  } catch (err) {
    return fail(err);
  }
}

export async function PATCH(request, { params }) {
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  try {
    await renameChat(id, body.title);
    return Response.json({ ok: true });
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(_request, { params }) {
  const { id } = await params;
  try {
    await deleteChat(id);
    return Response.json({ ok: true });
  } catch (err) {
    return fail(err);
  }
}
