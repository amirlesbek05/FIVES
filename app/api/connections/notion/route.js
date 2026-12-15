// POST /api/connections/notion  {token, deadlines_link, todos_link}
// deadlines_link: one of your databases (e.g. "Assignments"), or a page where FIVES creates its own database
// todos_link (optional): a database for FIVES's daily to-dos (e.g. "TO-DO LIST")

import { getDB, currentUserId } from "@/lib/db";
import { saveConnection } from "@/lib/connections";
import { identify, describeDatabase } from "@/lib/destinations/notion";
import { syncAll } from "@/lib/sync";

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const token = (body.token || "").trim();
  try {
    if (!token) throw new Error("Paste your Notion integration secret.");
    if (!body.deadlines_link) throw new Error("Paste a link for where deadlines should go (a database or a page).");

    const target = await identify(token, body.deadlines_link);
    const data = { include_work_blocks: false };
    let deadlinesName;
    if (target.kind === "database") {
      const d = await describeDatabase(token, target.id); // checks it has a title + date column
      data.deadlines_db = d.id;
      deadlinesName = d.name;
    } else {
      data.page_id = target.id; // FIVES creates "FIVES — Assignments" here on first sync
      deadlinesName = `FIVES — Assignments (in “${target.name}”)`;
    }

    let todosName = null;
    if (body.todos_link) {
      const t = await identify(token, body.todos_link);
      if (t.kind !== "database") throw new Error("For to-dos, paste a link to a database (like your TO-DO LIST), not a page.");
      const d = await describeDatabase(token, t.id);
      data.todos_db = d.id;
      data.include_work_blocks = true;
      todosName = d.name;
    }
    data.deadlines_name = deadlinesName;
    data.todos_name = todosName;

    // New destinations: forget anything sent to old ones.
    await getDB().from("sync_links").delete().eq("user_id", currentUserId()).eq("provider", "notion");
    await saveConnection("notion", { account: deadlinesName, access_token: token, data });
    const sync = await syncAll();
    return Response.json({ ok: true, deadlines: deadlinesName, todos: todosName, sync });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 400 });
  }
}
