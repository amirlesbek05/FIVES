// GET /api/briefing?added=0&updated=0 → {text}: FIVES's short spoken briefing, built from your real data.

import { connection } from "next/server";
import { buildBriefing } from "@/lib/briefing";

export async function GET(request) {
  await connection();
  const q = request.nextUrl.searchParams;
  try {
    const text = await buildBriefing({ added: Number(q.get("added")) || 0, updated: Number(q.get("updated")) || 0 });
    return Response.json({ ok: true, text });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}
