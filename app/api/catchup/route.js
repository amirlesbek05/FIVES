// POST /api/catchup → runs when FIVES opens:
// 1) adds/updates exams and deadlines from your calendar, 2) re-plans study to-dos if anything changed,
// 3) syncs with Notion / Google (and picks up what you ticked off there).

import { autoImportFromCalendar } from "@/lib/autoImport";
import { replan } from "@/lib/replan";
import { syncAll } from "@/lib/sync";

export async function POST() {
  let calendar = { added: 0, updated: 0 };
  let calendarError = null;
  try {
    calendar = await autoImportFromCalendar();
  } catch (e) {
    calendarError = e.message;
  }

  try {
    const changed = (calendar.added || 0) + (calendar.updated || 0) > 0;
    const result = changed ? await replan() : { sync: await syncAll() };
    const pulled = (result.sync?.results || []).reduce((n, r) => n + (r.pulled || 0), 0);
    return Response.json({ ok: true, calendar, calendarError, replanned: changed, pulled });
  } catch (err) {
    return Response.json({ ok: false, error: err.message, calendar }, { status: 500 });
  }
}
