// POST /api/sync          → push changed deadlines and work blocks to Google Calendar / Notion
// POST /api/sync?force=1  → forget what was sent before and send everything again
//                           (use if events are missing, e.g. after switching Google accounts)

import { getDB, currentUserId } from "@/lib/db";
import { syncAll } from "@/lib/sync";

export async function POST(request) {
  try {
    if (request.nextUrl.searchParams.get("force") === "1") {
      await getDB().from("sync_links").delete().eq("user_id", currentUserId());
    }
    return Response.json({ ok: true, ...(await syncAll()) });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}
