// /api/connections
// GET    → what's connected (no secrets)
// PATCH  → change an option, e.g. {provider:"notion", include_work_blocks:true}
// DELETE → ?provider=google|notion disconnects it

import { connection } from "next/server";
import { getConnections, getConnection, updateConnection, removeConnection, publicView } from "@/lib/connections";
import { googleConfigured } from "@/lib/destinations/google";
import { syncAll } from "@/lib/sync";

export async function GET() {
  await connection();
  try {
    const conns = await getConnections();
    return Response.json({ ok: true, connections: conns.map(publicView), google_ready: googleConfigured() });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}

export async function PATCH(request) {
  const body = await request.json().catch(() => ({}));
  try {
    const conn = await getConnection(body.provider);
    if (!conn) throw new Error("Not connected.");
    const data = { ...(conn.data || {}) };
    if ("include_work_blocks" in body) data.include_work_blocks = Boolean(body.include_work_blocks);
    if ("mode" in body) data.mode = body.mode === "busy" ? "busy" : "full";
    await updateConnection(body.provider, { data });
    // switching modes adds or removes FIVES's events right away
    const sync = await syncAll().catch((e) => ({ results: [{ provider: "sync", error: e.message }] }));
    return Response.json({ ok: true, sync });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 400 });
  }
}

export async function DELETE(request) {
  const provider = request.nextUrl.searchParams.get("provider");
  try {
    await removeConnection(provider);
    return Response.json({ ok: true });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 400 });
  }
}
