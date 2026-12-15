// POST /api/plan → (re)plans study to-dos for everything upcoming, then syncs.

import { replan } from "@/lib/replan";

export async function POST() {
  try {
    return Response.json({ ok: true, ...(await replan()) });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}
