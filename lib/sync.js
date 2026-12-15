// lib/sync.js
// Sends your deadlines and work blocks to every connected destination (Google Calendar, Notion).
// Only changed items are sent, so syncing again is fast. Items you delete in Rima are removed there too.
// SERVER ONLY.

import "server-only";
import crypto from "crypto";
import { getDB, currentUserId } from "./db.js";
import { getSettings } from "./settings.js";
import { getConnections, updateConnection } from "./connections.js";
import { localDate, localTime, addDays } from "./planner.js";
import * as google from "./destinations/google.js";
import * as notion from "./destinations/notion.js";

const BIG = new Set(["exam", "project", "paper", "presentation"]);

// Google Calendar event colors: deadlines red ("Tomato"), Rima's to-dos teal ("Peacock").
export const COLORS = { deadline: "11", todo: "7" };
const TYPE_LABEL = { exam: "Exam", quiz: "Quiz", project: "Project due", paper: "Paper due", presentation: "Presentation" };

// Only one sync runs at a time. (Opening Today, ticking something and re-planning at once used to
// start parallel syncs, and each one created the same new Notion pages → duplicates.)
export function syncAll(userId = currentUserId()) {
  const g = globalThis;
  const run = (g.__rimaSyncChain || Promise.resolve()).then(() => runSync(userId));
  g.__rimaSyncChain = run.catch(() => null);
  return run;
}

async function runSync(userId) {
  const conns = await getConnections(userId);
  if (conns.length === 0) return { results: [] };

  const db = getDB();
  const settings = await getSettings(userId);
  const tz = settings.timezone;
  const since = new Date(Date.now() - 2 * 86_400_000).toISOString();

  const [{ data: assignments, error: aErr }, { data: sessions, error: sErr }] = await Promise.all([
    db
      .from("assignments")
      .select("id, title, type, due_at, weight, instructions, status, courses(code, name)")
      .eq("user_id", userId)
      .gte("due_at", since),
    db
      .from("work_sessions")
      .select("id, starts_at, ends_at, goal, done, assignment_id, assignments(title, type, courses(code, name))")
      .eq("user_id", userId)
      .gte("starts_at", since),
  ]);
  if (aErr) throw new Error(aErr.message);
  if (sErr) throw new Error(sErr.message);

  // Everything that still exists (to know which synced items were deleted in Rima).
  const [{ data: allA }, { data: allS }] = await Promise.all([
    db.from("assignments").select("id").eq("user_id", userId),
    db.from("work_sessions").select("id").eq("user_id", userId),
  ]);
  const exists = new Set([...(allA || []), ...(allS || [])].map((r) => r.id));

  const results = [];
  for (const conn of conns) {
    try {
      const r =
        conn.provider === "google"
          ? await syncGoogle({ conn, userId, tz, assignments, sessions, exists })
          : conn.provider === "notion"
            ? await syncNotion({ conn, userId, tz, assignments, sessions, exists })
            : null;
      if (r) results.push({ provider: conn.provider, ...r });
    } catch (e) {
      results.push({ provider: conn.provider, error: e.message });
    }
  }
  return { results };
}

// ---------- shared diffing ----------
async function runDiff({ userId, provider, items, exists, upsert, remove, dropTypes = [], staleIds = new Set() }) {
  const db = getDB();
  const { data: links } = await db.from("sync_links").select("*").eq("user_id", userId).eq("provider", provider);
  const byKey = new Map((links || []).map((l) => [`${l.item_type}:${l.item_id}`, l]));
  const counts = { sent: 0, unchanged: 0, removed: 0 };
  const failed = [];

  for (const it of items) {
    const key = `${it.item_type}:${it.item_id}`;
    const link = byKey.get(key);
    const hash = crypto.createHash("sha1").update(JSON.stringify(it.payload)).digest("hex");
    byKey.delete(key);
    if (link && link.synced_hash === hash) {
      counts.unchanged++;
      continue;
    }
    let externalId;
    try {
      externalId = await upsert(it, link?.external_id);
    } catch (e) {
      // one bad item shouldn't stop the rest; report it at the end
      failed.push(e.message);
      continue;
    }
    await db.from("sync_links").upsert(
      {
        user_id: userId,
        provider,
        item_type: it.item_type,
        item_id: it.item_id,
        external_id: externalId,
        synced_hash: hash,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,provider,item_type,item_id" }
    );
    counts.sent++;
  }

  // Links left over: remove if the item was deleted in Rima, or its type is switched off (old past items stay as history).
  const drop = new Set(dropTypes);
  for (const link of byKey.values()) {
    // staleIds: recent items that still exist but are no longer sent (e.g. a to-do merged into another day's group)
    if (exists.has(link.item_id) && !drop.has(link.item_type) && !staleIds.has(link.item_id)) continue;
    await remove(link.external_id);
    await db.from("sync_links").delete().eq("id", link.id);
    counts.removed++;
  }
  if (failed.length) {
    const msg = failed[0].replace(/^Notion: /, "");
    throw new Error(`${counts.sent} sent, but ${failed.length} item${failed.length > 1 ? "s" : ""} couldn't be updated (${msg}). Try "Resend everything".`);
  }
  return counts;
}

function courseLabel(c) {
  return c?.code || c?.name || "";
}

// ---------- Google Calendar ----------
async function syncGoogle({ conn, userId, tz, assignments, sessions, exists }) {
  if (!google.googleConfigured()) throw new Error("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET missing in .env.local");
  const token = await google.accessToken(conn, (fresh) => updateConnection("google", fresh, userId));

  // Busy-times-only mode: Rima adds nothing to Google. If it added events earlier, remove them.
  if (conn.data?.mode === "busy") {
    const { data: links } = await getDB().from("sync_links").select("id").eq("user_id", userId).eq("provider", "google");
    if (!links?.length || !conn.data?.calendar_id) return { sent: 0, unchanged: 0, removed: 0, mode: "busy" };
    const counts = await runDiff({
      userId,
      provider: "google",
      items: [],
      exists,
      dropTypes: ["assignment", "work_session"],
      upsert: async () => null,
      remove: (ext) => google.deleteEvent(token, conn.data.calendar_id, ext),
    });
    return { ...counts, mode: "busy" };
  }

  const { calendarId, recreated } = await google.ensureCalendar(token, conn, tz);
  if (calendarId !== conn.data?.calendar_id) {
    await updateConnection("google", { data: { ...(conn.data || {}), calendar_id: calendarId } }, userId);
  }
  if (recreated) await getDB().from("sync_links").delete().eq("user_id", userId).eq("provider", "google");

  const includeBlocks = conn.data?.include_work_blocks ?? true; // Rima's daily to-dos
  const items = [
    ...assignments.map((a) => ({ item_type: "assignment", item_id: a.id, payload: googleDeadline(a, tz) })),
    ...(includeBlocks
      ? dailyTodos(sessions.filter((s) => !s.done), tz).map((g) => ({ item_type: "work_session", item_id: g.id, payload: googleTodo(g, tz) }))
      : []),
  ];
  return runDiff({
    userId,
    provider: "google",
    items,
    exists,
    dropTypes: includeBlocks ? [] : ["work_session"],
    staleIds: new Set(sessions.map((x) => x.id)),
    upsert: (it, ext) => google.upsertEvent(token, calendarId, ext, it.payload),
    remove: (ext) => google.deleteEvent(token, calendarId, ext),
  });
}

export function googleDeadline(a, tz) {
  // Deadlines are all-day items (they sit at the top of the day like a task),
  // so the time grid stays free for real events: classes, meetings, dinner.
  const ms = new Date(a.due_at).getTime();
  const day = localDate(ms, tz);
  const time = localTime(ms, tz);
  const timeLabel =
    time === "23:59" ? "" : ` · ${new Date(ms).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" })}`;
  const big = BIG.has(a.type);
  const label = TYPE_LABEL[a.type] || "Due";
  const course = courseLabel(a.courses);
  const lines = [];
  if (a.weight != null) lines.push(`Worth ${a.weight}% of your grade.`);
  if (a.instructions) lines.push(a.instructions);
  if (lines.length) lines.push("");
  lines.push("Added by Rima.");

  return {
    summary: `${a.status === "done" ? "✓ " : ""}${label}: ${a.title}${timeLabel}${course ? ` (${course})` : ""}`,
    description: lines.join("\n"),
    transparency: "transparent", // a deadline doesn't make you "busy"
    colorId: COLORS.deadline,
    start: { date: day },
    end: { date: addDays(day, 1) },
    // all-day reminders count from midnight: 900 = 9am the day before, 9540 = 9am a week before
    reminders: {
      useDefault: false,
      overrides: big ? [{ method: "popup", minutes: 900 }, { method: "popup", minutes: 9540 }] : [{ method: "popup", minutes: 900 }],
    },
  };
}

/**
 * Group work blocks into one to-do per assignment per day:
 * two 90-minute blocks on Monday for the same project → "To do: Work on Project · 3 h (parts 1–2 of 4)".
 */
export function dailyTodos(sessions, tz) {
  const groups = new Map();
  for (const s of [...sessions].sort((a, b) => a.starts_at.localeCompare(b.starts_at))) {
    const day = localDate(new Date(s.starts_at).getTime(), tz);
    const key = `${s.assignment_id}|${day}`;
    if (!groups.has(key)) groups.set(key, { id: s.id, day, sessions: [] }); // first block's id keeps the item stable
    groups.get(key).sessions.push(s);
  }
  return [...groups.values()];
}

export function googleTodo(group, tz) {
  const first = group.sessions[0];
  const a = first.assignments || {};
  const verb = a.type === "exam" || a.type === "quiz" ? "Study for" : "Work on";
  const minutes = group.sessions.reduce((m, s) => m + (new Date(s.ends_at) - new Date(s.starts_at)) / 60_000, 0);
  const hours = Math.round((minutes / 60) * 2) / 2;
  const parts = group.sessions.map((s) => (s.goal || "").match(/\((\d+)\/(\d+)\)\s*$/)).filter(Boolean);
  const partLabel = parts.length
    ? parts.length === 1
      ? ` (part ${parts[0][1]} of ${parts[0][2]})`
      : ` (parts ${parts[0][1]}–${parts[parts.length - 1][1]} of ${parts[0][2]})`
    : "";
  const course = courseLabel(a.courses);
  const suggested = group.sessions
    .map((s) => {
      const f = (x) => new Date(x).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
      return `${f(s.starts_at)}–${f(s.ends_at)}`;
    })
    .join(", ");

  return {
    summary: `To do: ${verb} ${a.title || "assignment"} · ${hours} h${course ? ` (${course})` : ""}`,
    description: `Rima's plan for today${partLabel}.\nSuggested time (free in your calendar): ${suggested}.\n\nAdded by Rima.`,
    transparency: "transparent", // a to-do doesn't block your time
    colorId: COLORS.todo,
    start: { date: group.day },
    end: { date: addDays(group.day, 1) },
    reminders: { useDefault: false, overrides: [] }, // the deadline already has reminders
  };
}

// ---------- Notion ----------
// Deadlines go to one database (e.g. your "Assignments"), Rima's daily to-dos to another (e.g. your "TO-DO LIST").
// Both stay checkable in Notion and Notion Calendar. Ticking something off there is pulled back into Rima.
async function syncNotion({ conn, userId, tz, assignments, sessions, exists }) {
  const token = conn.access_token;
  const data = { ...(conn.data || {}) };

  // Where deadlines go: your database, or a "Rima — Assignments" database Rima creates in your page.
  if (!data.deadlines_db) {
    const { databaseId } = await notion.ensureDatabase(token, conn);
    data.deadlines_db = databaseId;
    data.database_id = databaseId;
    await updateConnection("notion", { data }, userId);
  }
  const deadlinesDb = await notion.describeDatabase(token, data.deadlines_db);
  const includeTodos = data.include_work_blocks ?? Boolean(data.todos_db);
  const todosDb = includeTodos
    ? data.todos_db && data.todos_db !== data.deadlines_db
      ? await notion.describeDatabase(token, data.todos_db)
      : deadlinesDb
    : null;

  let groups = dailyTodos(sessions, tz); // includes finished to-dos so they stay ticked
  const { changed: pulled, newlyDone } = await pullNotionStatus({ token, userId, deadlinesDb, todosDb, assignments, sessions, groups });
  if (newlyDone.size) {
    // you finished something in Notion: its upcoming to-dos are no longer needed
    const nowIso = new Date().toISOString();
    groups = dailyTodos(
      sessions.filter((x) => !(newlyDone.has(x.assignment_id) && !x.done && x.starts_at > nowIso)),
      tz
    );
  }

  const items = [
    ...assignments.map((a) => ({ item_type: "assignment", item_id: a.id, payload: notionDeadline(a, tz) })),
    ...(todosDb ? groups.map((g) => ({ item_type: "work_session", item_id: g.id, payload: notionTodo(g, tz) })) : []),
  ];
  const counts = await runDiff({
    userId,
    provider: "notion",
    items,
    exists,
    dropTypes: todosDb ? [] : ["work_session"],
    staleIds: new Set(sessions.map((x) => x.id)),
    upsert: (it, ext) => notion.upsertMapped(token, it.item_type === "assignment" ? deadlinesDb : todosDb, ext, it.payload),
    remove: (ext) => notion.archivePage(token, ext),
  });
  const cleaned = await cleanupStrays({ token, userId, dbs: [deadlinesDb, todosDb].filter(Boolean) });
  return { ...counts, pulled, cleaned, deadlines: deadlinesDb.name, todos: todosDb?.name || null };
}

// Archive pages Rima made earlier that it no longer tracks (e.g. duplicates). Never touches your own pages:
// only pages whose details say "Added by Rima." are considered.
async function cleanupStrays({ token, userId, dbs }) {
  const { data: links } = await getDB().from("sync_links").select("external_id").eq("user_id", userId).eq("provider", "notion");
  const tracked = new Set((links || []).map((l) => l.external_id.replace(/-/g, "")));
  const since = new Date(Date.now() - 45 * 86_400_000).toISOString();
  let n = 0;
  const seen = new Set();
  for (const d of dbs) {
    if (!d.text || seen.has(d.id)) continue;
    seen.add(d.id);
    const pages = await notion.editedSince(token, d.id, since);
    for (const page of pages) {
      if (page.archived || tracked.has(page.id.replace(/-/g, ""))) continue;
      const details = (page.properties?.[d.text]?.rich_text || []).map((t) => t.plain_text).join("");
      if (!details.includes("Added by Rima.")) continue;
      await notion.archivePage(token, page.id);
      n++;
    }
  }
  return n;
}

// Read back what you checked off (or un-checked) in Notion since Rima last wrote it.
async function pullNotionStatus({ token, userId, deadlinesDb, todosDb, assignments, sessions, groups }) {
  const db = getDB();
  const { data: links } = await db.from("sync_links").select("*").eq("user_id", userId).eq("provider", "notion");
  const newlyDone = new Set();
  if (!links?.length) return { changed: 0, newlyDone };
  const byExternal = new Map(links.map((l) => [l.external_id.replace(/-/g, ""), l]));
  const now = new Date().toISOString();
  let changed = 0;

  const dbs = [{ d: deadlinesDb, type: "assignment" }];
  if (todosDb && todosDb.id !== deadlinesDb.id) dbs.push({ d: todosDb, type: "work_session" });
  else if (todosDb) dbs[0].both = true;

  for (const { d, type, both } of dbs) {
    if (!d.status) continue;
    const mine = links.filter((l) => both || l.item_type === type);
    if (!mine.length) continue;
    const since = mine.reduce((m, l) => (l.updated_at < m ? l.updated_at : m), mine[0].updated_at);
    const pages = await notion.editedSince(token, d.id, new Date(new Date(since).getTime() - 60_000).toISOString());

    for (const page of pages) {
      const link = byExternal.get(page.id.replace(/-/g, ""));
      if (!link || page.archived) continue;
      // Only count edits made after Rima last wrote this page (Notion rounds edit times down to the minute).
      if (new Date(page.last_edited_time).getTime() <= new Date(link.updated_at).getTime()) continue;
      const doneInNotion = notion.isDone(page, d);

      if (link.item_type === "assignment") {
        const a = assignments.find((x) => x.id === link.item_id);
        if (!a || (a.status === "done") === doneInNotion) continue;
        a.status = doneInNotion ? "done" : "todo";
        await db.from("assignments").update({ status: a.status }).eq("id", a.id).eq("user_id", userId);
        if (doneInNotion) {
          newlyDone.add(a.id);
          await db
            .from("work_sessions")
            .delete()
            .eq("user_id", userId)
            .eq("assignment_id", a.id)
            .eq("done", false)
            .gt("starts_at", now);
        }
        changed++;
      } else {
        const g = groups.find((x) => x.id === link.item_id);
        if (!g) continue;
        const groupDone = g.sessions.every((s) => s.done);
        if (groupDone === doneInNotion) continue;
        const ids = g.sessions.map((s) => s.id);
        await db.from("work_sessions").update({ done: doneInNotion }).in("id", ids).eq("user_id", userId);
        for (const s of g.sessions) s.done = doneInNotion;
        changed++;
      }
    }
  }
  return { changed, newlyDone };
}

function shortCourse(c) {
  return (c?.code || c?.name || "").replace(/-\d+$/, ""); // "MKTG 3142W-11" → "MKTG 3142W"
}

export function notionDeadline(a, tz) {
  const ms = new Date(a.due_at).getTime();
  const allDay = localTime(ms, tz) === "23:59";
  const course = shortCourse(a.courses);
  const details = [a.weight != null ? `Worth ${a.weight}% of your grade.` : "", a.instructions || "", "Added by Rima."]
    .filter(Boolean)
    .join(" ");
  return {
    name: `${course ? `${course}: ` : ""}${a.title}`,
    due: allDay ? { start: localDate(ms, tz) } : { start: a.due_at },
    done: a.status === "done",
    typeName: a.type === "exam" || a.type === "quiz" ? "exam" : "assignment",
    course,
    details,
  };
}

export function notionTodo(group, tz) {
  const g = googleTodo(group, tz); // same wording as the calendar version
  return {
    name: g.summary,
    due: { start: group.day },
    done: group.sessions.every((s) => s.done),
    typeName: null,
    course: shortCourse(group.sessions[0].assignments?.courses),
    details: g.description.replace(/\n+/g, " "),
  };
}

function capitalize(s) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}
