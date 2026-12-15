// /api/chats  GET → your saved chats (newest first) · POST {id, title?, messages} → save one
// If the chats table doesn't exist yet, answers { ok:false, missing:true } and the app keeps chats in the browser.

import { connection } from "next/server";
import { listChats, saveChat, isMissingTable } from "@/lib/chats";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(err) {
  if (isMissingTable(err)) return Response.json({ ok: false, missing: true, error: "Saved chats need one setup step: run supabase/chats.sql in Supabase." });
  return Response.json({ ok: false, error: err.message }, { status: 500 });
}

export async function GET() {
  await connection();
  try {
    return Response.json({ ok: true, chats: await listChats() });
  } catch (err) {
    return fail(err);
  }
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  if (!UUID.test(body.id || "")) return Response.json({ ok: false, error: "Bad chat id." }, { status: 400 });
  try {
    return Response.json({ ok: true, ...(await saveChat(body)) });
  } catch (err) {
    return fail(err);
  }
}
