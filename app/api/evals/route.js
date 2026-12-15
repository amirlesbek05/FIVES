// GET /api/evals → Test lab state: current instructions, versions, past runs, latest results.

import { connection } from "next/server";
import { labState } from "@/lib/evals/improve";

export async function GET() {
  await connection();
  try {
    return Response.json({ ok: true, ...labState(), running: Boolean(globalThis.__rimaLab?.running) });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}
