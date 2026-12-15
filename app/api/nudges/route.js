// GET /api/nudges → things FIVES wants to bring up right now (see lib/nudges.js)

import { connection } from "next/server";
import { buildNudges } from "@/lib/nudges";

export async function GET() {
  await connection();
  try {
    return Response.json({ ok: true, nudges: await buildNudges() });
  } catch (err) {
    return Response.json({ ok: false, error: err.message, nudges: [] });
  }
}
