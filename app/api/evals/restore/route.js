// POST /api/evals/restore {version} → put an older version of FIVES's instructions back.
// GET  /api/evals/restore?version=N → read that version's text.

import { connection } from "next/server";
import { restoreVersion, readVersion } from "@/lib/evals/improve";

export async function GET(request) {
  await connection();
  const v = new URL(request.url).searchParams.get("version");
  const text = readVersion(v);
  return text ? Response.json({ ok: true, text }) : Response.json({ ok: false, error: "Not found" }, { status: 404 });
}

export async function POST(request) {
  const { version } = await request.json().catch(() => ({}));
  try {
    return Response.json({ ok: true, versions: restoreVersion(version) });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 400 });
  }
}
