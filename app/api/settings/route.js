// /api/settings  GET → your settings · PUT → save changes

import { connection } from "next/server";
import { getSettings, saveSettings } from "@/lib/settings";

export async function GET() {
  await connection();
  try {
    return Response.json({ ok: true, settings: await getSettings() });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}

export async function PUT(request) {
  const body = await request.json().catch(() => ({}));
  try {
    const s = body.settings || {};
    // basic checks so the planner never gets nonsense
    if (s.study_start && s.study_end && s.study_start >= s.study_end)
      throw new Error("Study hours must end after they start.");
    if (s.max_hours_per_day != null && (s.max_hours_per_day < 0.5 || s.max_hours_per_day > 16))
      throw new Error("Max hours per day should be between 0.5 and 16.");
    if (s.block_minutes != null && (s.block_minutes < 30 || s.block_minutes > 240))
      throw new Error("Block length should be between 30 and 240 minutes.");
    return Response.json({ ok: true, settings: await saveSettings(s) });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 400 });
  }
}
