// lib/agent/tools.js
// The actions Ask FIVES can take. Each tool = a description the AI reads + a function FIVES runs.
// SERVER ONLY.

import "server-only";
import { getDB, currentUserId } from "../db.js";
import { getSettings } from "../settings.js";
import { getConnection, updateConnection } from "../connections.js";
import { zonedToISO } from "../dates.js";
import { localDate, localTime, addDays } from "../planner.js";
import { replan } from "../replan.js";
import * as google from "../destinations/google.js";
import * as notion from "../destinations/notion.js";
import { extractSyllabus } from "../syllabus.js";

const TYPES = ["assignment", "exam", "quiz", "project", "presentation", "paper", "reading", "participation", "other"];

// JSON-schema style; converted for each AI provider in agent.js.
export const TOOL_DEFS = [
  {
    name: "get_schedule",
    description:
      "Get the student's deadlines (with ids), FIVES's study to-dos, and their calendar events (classes, meetings) between two dates. Use this to answer questions about what's coming up or to find an item's id before changing it.",
    parameters: {
      type: "object",
      properties: {
        from_date: { type: "string", description: "YYYY-MM-DD. Defaults to today." },
        to_date: { type: "string", description: "YYYY-MM-DD. Defaults to 14 days from today." },
      },
    },
  },
  {
    name: "get_course",
    description:
      "Get everything FIVES knows about one course: grading breakdown, all its items, and the syllabus text. Use this for study help, explaining what an exam covers, or making a study plan.",
    parameters: {
      type: "object",
      properties: { course: { type: "string", description: "Course code or name, e.g. 'ISTM 4205' or 'Consumer Behavior'." } },
      required: ["course"],
    },
  },
  {
    name: "add_item",
    description: "Add a deadline (assignment, exam, quiz, project, etc.) to a course. Creates the course if it doesn't exist yet.",
    parameters: {
      type: "object",
      properties: {
        course: { type: "string", description: "Course code or name." },
        title: { type: "string" },
        type: { type: "string", enum: TYPES },
        date: { type: "string", description: "YYYY-MM-DD" },
        time: { type: "string", description: "HH:MM 24-hour, local time. Omit for end of day." },
        weight: { type: "number", description: "% of final grade, if known." },
        notes: { type: "string", description: "Instructions or details, if any." },
      },
      required: ["course", "title", "type", "date"],
    },
  },
  {
    name: "update_item",
    description: "Change an existing deadline: title, type, date, time, weight or notes. Only send the fields that change.",
    parameters: {
      type: "object",
      properties: {
        item_id: { type: "string" },
        title: { type: "string" },
        type: { type: "string", enum: TYPES },
        date: { type: "string", description: "YYYY-MM-DD (send with time if the time also changes)" },
        time: { type: "string", description: "HH:MM 24-hour local time, or 'end of day'" },
        weight: { type: "number" },
        notes: { type: "string" },
      },
      required: ["item_id"],
    },
  },
  {
    name: "set_done",
    description: "Mark a deadline as done (or not done).",
    parameters: {
      type: "object",
      properties: { item_id: { type: "string" }, done: { type: "boolean" } },
      required: ["item_id", "done"],
    },
  },
  {
    name: "delete_item",
    description: "Permanently remove a deadline. Only use after the student clearly asked to delete it or confirmed.",
    parameters: { type: "object", properties: { item_id: { type: "string" } }, required: ["item_id"] },
  },
  {
    name: "update_course",
    description: "Rename a course or change its code / professor (e.g. 'Java' is really 'Mobile App Development').",
    parameters: {
      type: "object",
      properties: {
        course: { type: "string", description: "Current course code or name." },
        new_name: { type: "string" },
        new_code: { type: "string", description: "e.g. 'ISTM 4215'" },
        professor: { type: "string" },
      },
      required: ["course"],
    },
  },
  {
    name: "notion_find",
    description:
      "Search the student's own Notion databases (their deadlines database and their to-do list) for items, including ones they made themselves. Returns page_ids. Use for anything about items in Notion that aren't FIVES deadlines.",
    parameters: {
      type: "object",
      properties: {
        where: { type: "string", enum: ["deadlines", "todos", "both"], description: "Which Notion database. Default both." },
        text: { type: "string", description: "Words in the title, e.g. 'MKTG reading'." },
        from_date: { type: "string", description: "YYYY-MM-DD" },
        to_date: { type: "string", description: "YYYY-MM-DD" },
      },
    },
  },
  {
    name: "notion_update",
    description:
      "Change an item in the student's Notion (title, date/time, done). Use page_id from notion_find. For items FIVES made (rima_made=true), prefer update_item / set_done with the FIVES id so FIVES stays in sync.",
    parameters: {
      type: "object",
      properties: {
        page_id: { type: "string" },
        where: { type: "string", enum: ["deadlines", "todos"] },
        title: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
        time: { type: "string", description: "HH:MM 24-hour local time; omit for an all-day item" },
        done: { type: "boolean" },
      },
      required: ["page_id", "where"],
    },
  },
  {
    name: "notion_add",
    description: "Add a new item to the student's Notion to-do list (or deadlines database), e.g. a personal task like 'Print notes'.",
    parameters: {
      type: "object",
      properties: {
        where: { type: "string", enum: ["todos", "deadlines"], description: "Default todos." },
        title: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
        time: { type: "string", description: "HH:MM 24-hour local time; omit for all-day" },
      },
      required: ["title", "date"],
    },
  },
  {
    name: "notion_delete",
    description: "Delete (move to trash) an item in the student's Notion. Only when they clearly asked.",
    parameters: {
      type: "object",
      properties: { page_id: { type: "string" } },
      required: ["page_id"],
    },
  },
  {
    name: "import_syllabus",
    description:
      "Add a whole class from an attached syllabus: reads it, creates the course and all its deadlines, then re-plans study to-dos. Skips items with no date.",
    parameters: {
      type: "object",
      properties: { attachment: { type: "string", description: "The attached file's name." } },
      required: ["attachment"],
    },
  },
  {
    name: "save_material",
    description:
      "Save an attached file (slides, notes, review guide, assignment prompt, rubric) to a course so study help can use it later.",
    parameters: {
      type: "object",
      properties: {
        attachment: { type: "string", description: "The attached file's name." },
        course: { type: "string", description: "Course code or name." },
      },
      required: ["attachment", "course"],
    },
  },
  {
    name: "update_study_todo",
    description:
      "Change one study to-do (ids come from get_schedule: study_todos / missed_study_todos): tick it off, push it later by some minutes, or move it to a date and time. Re-planning may move study to-dos again later.",
    parameters: {
      type: "object",
      properties: {
        todo_id: { type: "string" },
        done: { type: "boolean", description: "true = finished" },
        push_minutes: { type: "number", description: "Move it later by this many minutes (e.g. 60)" },
        date: { type: "string", description: "YYYY-MM-DD new day (with time)" },
        time: { type: "string", description: "HH:MM 24-hour local start time" },
      },
      required: ["todo_id"],
    },
  },
  {
    name: "replan_study_todos",
    description: "Re-plan the student's study to-dos around their schedule. Call after adding or moving deadlines, or when asked to re-plan.",
    parameters: { type: "object", properties: {} },
  },
];

// Tools that change data (so FIVES syncs afterwards).
export const WRITE_TOOLS = new Set([
  "update_study_todo",
  "add_item",
  "update_item",
  "set_done",
  "delete_item",
  "update_course",
  "replan_study_todos",
  "notion_update",
  "notion_add",
  "notion_delete",
  "import_syllabus",
  "save_material",
]);

export async function runTool(name, args = {}, ctx) {
  const fn = EXECUTORS[name];
  if (!fn) return { error: `Unknown tool ${name}` };
  try {
    return await fn(args, ctx);
  } catch (e) {
    return { error: e.message };
  }
}

/** Shared info for one chat turn. */
export async function makeContext(userId = currentUserId()) {
  const settings = await getSettings(userId);
  return { userId, tz: settings.timezone, settings, db: getDB() };
}

const fmtDay = (ms, tz) =>
  new Date(ms).toLocaleDateString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" });
const fmtTime = (ms, tz) => new Date(ms).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });

function describeDue(iso, tz) {
  if (!iso) return "no date";
  const ms = new Date(iso).getTime();
  return localTime(ms, tz) === "23:59" ? `${fmtDay(ms, tz)} (end of day)` : `${fmtDay(ms, tz)} ${fmtTime(ms, tz)}`;
}

async function findCourse(db, userId, query) {
  const { data } = await db.from("courses").select("id, code, name, professor, term, grading, syllabus_text").eq("user_id", userId);
  const q = (query || "").toLowerCase().trim();
  if (!q || !data) return null;
  return (
    data.find((c) => c.id === query) ||
    data.find((c) => (c.code || "").toLowerCase() === q || (c.name || "").toLowerCase() === q) ||
    data.find((c) => (c.code || "").toLowerCase().includes(q) || (c.name || "").toLowerCase().includes(q)) ||
    data.find((c) => q.includes((c.name || "").toLowerCase()) && c.name) ||
    null
  );
}

function pickAttachment(ctx, name) {
  const all = ctx.attachments || {};
  if (all[name]) return all[name];
  const list = Object.values(all);
  return list.find((a) => a.name.toLowerCase().includes(String(name || "").toLowerCase())) || (list.length === 1 ? list[0] : null);
}

// Notion connection + the deadlines / to-dos databases, looked up once per chat turn.
async function notionCtx(ctx) {
  if (ctx._notion) return ctx._notion;
  const conn = await getConnection("notion", ctx.userId);
  if (!conn) return (ctx._notion = { error: "Notion isn't connected. Connect it in Settings." });
  const ids = { deadlines: conn.data?.deadlines_db || conn.data?.database_id, todos: conn.data?.todos_db };
  const dbs = {};
  for (const [k, id] of Object.entries(ids)) if (id) dbs[k] = await notion.describeDatabase(conn.access_token, id);
  if (dbs.todos && dbs.deadlines && dbs.todos.id === dbs.deadlines.id) delete dbs.todos;
  return (ctx._notion = { token: conn.access_token, dbs });
}

const EXECUTORS = {
  async get_schedule({ from_date, to_date }, { db, userId, tz }) {
    const today = localDate(Date.now(), tz);
    const from = from_date || today;
    const to = to_date || addDays(today, 14);
    const fromIso = zonedToISO(from, "00:00", tz);
    const toIso = zonedToISO(addDays(to, 1), "00:00", tz);

    const [{ data: items }, { data: sessions }] = await Promise.all([
      db
        .from("assignments")
        .select("id, title, type, due_at, weight, status, courses(code, name)")
        .eq("user_id", userId)
        .gte("due_at", fromIso)
        .lt("due_at", toIso)
        .order("due_at"),
      db
        .from("work_sessions")
        .select("id, starts_at, ends_at, done, assignments(title)")
        .eq("user_id", userId)
        .gte("starts_at", fromIso)
        .lt("starts_at", toIso)
        .order("starts_at"),
    ]);
    // study to-dos from the last 3 days that were never ticked off
    const { data: missed } = await db
      .from("work_sessions")
      .select("id, starts_at, ends_at, assignments(title)")
      .eq("user_id", userId)
      .eq("done", false)
      .gte("starts_at", new Date(Date.now() - 3 * 86_400_000).toISOString())
      .lt("ends_at", new Date().toISOString())
      .order("starts_at");
    const todo = (s) => ({
      id: s.id,
      when: `${fmtDay(new Date(s.starts_at).getTime(), tz)} ${fmtTime(new Date(s.starts_at).getTime(), tz)}–${fmtTime(new Date(s.ends_at).getTime(), tz)}`,
      for: s.assignments?.title || "study",
      ...(s.done ? { done: true } : {}),
    });

    let calendar = "not connected";
    const g = await getConnection("google", userId);
    if (g && (g.data?.scopes || "").includes("calendar.events.owned.readonly")) {
      try {
        const token = await google.accessToken(g, (fresh) => updateConnection("google", fresh, userId));
        const events = await google.listEvents(token, { timeMin: fromIso, timeMax: toIso, timezone: tz });
        calendar = events
          .filter((e) => e.status !== "cancelled" && e.eventType !== "birthday")
          .map((e) => {
            const allDay = !e.start?.dateTime;
            const s = new Date(e.start?.dateTime || `${e.start?.date}T12:00:00`).getTime();
            return allDay
              ? `${fmtDay(s, tz)} all day: ${e.summary}`
              : `${fmtDay(s, tz)} ${fmtTime(s, tz)}–${fmtTime(new Date(e.end.dateTime).getTime(), tz)}: ${e.summary}`;
          });
      } catch (e) {
        calendar = `couldn't read calendar (${e.message})`;
      }
    }

    return {
      range: `${from} to ${to}`,
      deadlines: (items || []).map((a) => ({
        id: a.id,
        course: a.courses?.code || a.courses?.name,
        title: a.title,
        type: a.type,
        due: describeDue(a.due_at, tz),
        weight: a.weight,
        done: a.status === "done",
      })),
      study_todos: (sessions || []).map(todo),
      missed_study_todos: (missed || []).map(todo),
      // events they made themselves: read-only, and already on their calendar
      their_own_calendar_events_read_only: calendar,
    };
  },

  async get_course({ course }, { db, userId, tz }) {
    const c = await findCourse(db, userId, course);
    if (!c) return { error: `No course matching "${course}". Known courses can be found with get_schedule.` };
    const { data: items } = await db
      .from("assignments")
      .select("id, title, type, due_at, weight, status, instructions")
      .eq("course_id", c.id)
      .eq("user_id", userId)
      .order("due_at");
    return {
      course: { id: c.id, code: c.code, name: c.name, professor: c.professor, term: c.term },
      grading: c.grading,
      items: (items || []).map((a) => ({
        id: a.id,
        title: a.title,
        type: a.type,
        due: describeDue(a.due_at, tz),
        weight: a.weight,
        done: a.status === "done",
        instructions: a.instructions,
      })),
      syllabus_and_materials: c.syllabus_text ? c.syllabus_text.slice(0, 60000) : "No syllabus or materials saved for this course yet.",
    };
  },

  async add_item({ course, title, type, date, time, weight, notes }, { db, userId, tz }) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return { error: "date must be YYYY-MM-DD" };
    let c = await findCourse(db, userId, course);
    let createdCourse = false;
    if (!c) {
      const { data, error } = await db.from("courses").insert({ user_id: userId, name: course }).select("id, code, name").single();
      if (error) throw new Error(error.message);
      c = data;
      createdCourse = true;
    }
    const due_at = zonedToISO(date, /^\d{2}:\d{2}$/.test(time || "") ? time : null, tz);
    const { data, error } = await db
      .from("assignments")
      .insert({
        user_id: userId,
        course_id: c.id,
        title,
        type: TYPES.includes(type) ? type : "other",
        due_at,
        weight: typeof weight === "number" ? weight : null,
        instructions: notes || null,
        confirmed: true,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return {
      ok: true,
      id: data.id,
      summary: `Added ${title} (${c.code || c.name}) — due ${describeDue(due_at, tz)}${createdCourse ? ", new course created" : ""}`,
      dates_changed: true,
    };
  },

  async update_item({ item_id, title, type, date, time, weight, notes }, { db, userId, tz }) {
    const { data: a, error } = await db.from("assignments").select("id, title, due_at").eq("id", item_id).eq("user_id", userId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!a) return { error: "No item with that id. Use get_schedule to find it." };
    const patch = {};
    if (title) patch.title = title;
    if (type && TYPES.includes(type)) patch.type = type;
    if (typeof weight === "number") patch.weight = weight;
    if (notes) patch.instructions = notes;
    if (date || time) {
      const cur = a.due_at ? new Date(a.due_at).getTime() : Date.now();
      const d = date || localDate(cur, tz);
      const t = time === "end of day" ? null : time || (a.due_at ? localTime(cur, tz) : null);
      patch.due_at = zonedToISO(d, t && /^\d{2}:\d{2}$/.test(t) ? t : null, tz);
    }
    if (!Object.keys(patch).length) return { error: "Nothing to change." };
    const { error: upErr } = await db.from("assignments").update(patch).eq("id", item_id).eq("user_id", userId);
    if (upErr) throw new Error(upErr.message);
    return {
      ok: true,
      summary: `Updated ${patch.title || a.title}${patch.due_at ? ` — now due ${describeDue(patch.due_at, tz)}` : ""}`,
      dates_changed: Boolean(patch.due_at),
    };
  },

  async set_done({ item_id, done = true }, { db, userId }) {
    const { data: a } = await db.from("assignments").select("title").eq("id", item_id).eq("user_id", userId).maybeSingle();
    if (!a) return { error: "No item with that id." };
    await db.from("assignments").update({ status: done ? "done" : "todo" }).eq("id", item_id).eq("user_id", userId);
    if (done) {
      await db
        .from("work_sessions")
        .delete()
        .eq("user_id", userId)
        .eq("assignment_id", item_id)
        .eq("done", false)
        .gt("starts_at", new Date().toISOString());
    }
    return { ok: true, summary: `${done ? "Marked done" : "Marked not done"}: ${a.title}` };
  },

  async update_study_todo({ todo_id, done, push_minutes, date, time }, { db, userId, tz }) {
    const { data: s } = await db
      .from("work_sessions")
      .select("id, starts_at, ends_at, assignments(title)")
      .eq("id", todo_id)
      .eq("user_id", userId)
      .maybeSingle();
    if (!s) return { error: "No study to-do with that id. Call get_schedule for the ids." };
    const name = s.assignments?.title || "study to-do";
    const patch = {};
    if (typeof done === "boolean") patch.done = done;
    const start = new Date(s.starts_at).getTime();
    const length = new Date(s.ends_at).getTime() - start;
    let newStart = null;
    if (push_minutes) newStart = start + Number(push_minutes) * 60_000;
    if (date || time) newStart = new Date(zonedToISO(date || localDate(start, tz), time || localTime(start, tz), tz)).getTime();
    if (newStart !== null) {
      patch.starts_at = new Date(newStart).toISOString();
      patch.ends_at = new Date(newStart + length).toISOString();
    }
    if (!Object.keys(patch).length) return { error: "Nothing to change: send done, push_minutes, or date/time." };
    const { error } = await db.from("work_sessions").update(patch).eq("id", todo_id).eq("user_id", userId);
    if (error) return { error: error.message };
    const moved = newStart !== null ? `moved to ${fmtDay(newStart, tz)} ${fmtTime(newStart, tz)}` : "";
    const ticked = typeof done === "boolean" ? (done ? "marked done" : "marked not done") : "";
    return { ok: true, summary: `${name}: ${[ticked, moved].filter(Boolean).join(", ")}` };
  },

  async delete_item({ item_id }, { db, userId }) {
    const { data: a } = await db.from("assignments").select("title, source_ref").eq("id", item_id).eq("user_id", userId).maybeSingle();
    if (!a) return { error: "No item with that id." };
    await db.from("assignments").delete().eq("id", item_id).eq("user_id", userId);
    if (a.source_ref) {
      const { data } = await db.from("user_settings").select("ignored_events").eq("user_id", userId).maybeSingle();
      const list = new Set(data?.ignored_events || []);
      list.add(a.source_ref);
      await db.from("user_settings").update({ ignored_events: [...list] }).eq("user_id", userId);
    }
    return { ok: true, summary: `Deleted ${a.title}` };
  },

  async update_course({ course, new_name, new_code, professor }, { db, userId }) {
    const c = await findCourse(db, userId, course);
    if (!c) return { error: `No course matching "${course}".` };
    const patch = {};
    if (new_name) patch.name = new_name;
    if (new_code) patch.code = new_code;
    if (professor) patch.professor = professor;
    if (!Object.keys(patch).length) return { error: "Nothing to change." };
    const { error } = await db.from("courses").update(patch).eq("id", c.id).eq("user_id", userId);
    if (error) throw new Error(error.message);
    return { ok: true, summary: `Course “${c.code || c.name}” is now “${[patch.code || c.code, patch.name || c.name].filter(Boolean).join(" · ")}”` };
  },

  async notion_find({ where = "both", text, from_date, to_date }, ctx) {
    const n = await notionCtx(ctx);
    if (n.error) return n;
    const { data: links } = await ctx.db.from("sync_links").select("external_id").eq("user_id", ctx.userId).eq("provider", "notion");
    const rimaMade = new Set((links || []).map((l) => l.external_id.replace(/-/g, "")));
    const results = {};
    for (const [name, db] of Object.entries(n.dbs)) {
      if (!db || (where !== "both" && where !== name)) continue;
      const pages = await notion.findPages(n.token, db, { text, from: from_date, to: to_date });
      results[`${name} (${db.name})`] = pages.map((p) => ({
        page_id: p.page_id,
        title: p.title,
        date: p.date?.start || null,
        done: p.done,
        rima_made: rimaMade.has(p.page_id.replace(/-/g, "")),
      }));
    }
    return results;
  },

  async notion_update({ page_id, where, title, date, time, done }, ctx) {
    const n = await notionCtx(ctx);
    if (n.error) return n;
    const db = n.dbs[where] || n.dbs.deadlines;
    const due = date ? { start: /^\d{2}:\d{2}$/.test(time || "") ? zonedToISO(date, time, ctx.tz) : date } : null;
    await notion.patchPage(n.token, db, page_id, { title, due, done });
    const parts = [title && `renamed to “${title}”`, date && `moved to ${date}${time ? ` ${time}` : ""}`, typeof done === "boolean" && (done ? "checked off" : "unchecked")].filter(Boolean);
    return { ok: true, summary: `Notion: ${parts.join(", ") || "updated"}` };
  },

  async notion_add({ where = "todos", title, date, time }, ctx) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return { error: "date must be YYYY-MM-DD" };
    const n = await notionCtx(ctx);
    if (n.error) return n;
    const db = n.dbs[where] || n.dbs.deadlines;
    const due = { start: /^\d{2}:\d{2}$/.test(time || "") ? zonedToISO(date, time, ctx.tz) : date };
    await notion.upsertMapped(n.token, db, null, { name: title, due, done: false, typeName: null, course: null, details: null });
    return { ok: true, summary: `Added to Notion (${db.name}): ${title} on ${date}${time ? ` ${time}` : ""}` };
  },

  async notion_delete({ page_id }, ctx) {
    const n = await notionCtx(ctx);
    if (n.error) return n;
    await notion.archivePage(n.token, page_id);
    return { ok: true, summary: "Deleted from Notion (it's in Notion's trash if you need it back)" };
  },

  async import_syllabus({ attachment }, ctx) {
    const { db, userId, tz } = ctx;
    const a = pickAttachment(ctx, attachment);
    if (!a) return { error: "I can't find that attachment. Ask the student to attach the syllabus." };
    const found = await extractSyllabus({ text: a.text || "", pdfBase64: !a.text && a.mime === "application/pdf" ? a.data : undefined, timezone: tz });
    const dated = found.items.filter((it) => it.due_date);
    if (!found.course.name && !found.course.code) return { error: "That doesn't look like a syllabus (no course found)." };

    // Same course already in FIVES? Add to it instead of creating a duplicate.
    let course = await findCourse(db, userId, found.course.code || found.course.name);
    if (!course) {
      const { data, error } = await db
        .from("courses")
        .insert({
          user_id: userId,
          code: found.course.code,
          name: found.course.name || found.course.code,
          professor: found.course.professor,
          term: found.course.term,
          grading: found.grading,
          syllabus_text: (a.text || "").slice(0, 200_000) || null,
        })
        .select("id, code, name")
        .single();
      if (error) throw new Error(error.message);
      course = data;
    } else if (a.text) {
      await db.from("courses").update({ syllabus_text: a.text.slice(0, 200_000), grading: found.grading }).eq("id", course.id);
    }

    const { data: existing } = await db.from("assignments").select("title, due_at").eq("course_id", course.id).eq("user_id", userId);
    const seen = new Set((existing || []).map((x) => `${x.title.toLowerCase()}|${(x.due_at || "").slice(0, 10)}`));
    const rows = dated
      .map((it) => ({
        user_id: userId,
        course_id: course.id,
        title: it.title,
        type: it.type,
        due_at: zonedToISO(it.due_date, it.due_time, tz),
        weight: it.weight,
        instructions: it.instructions,
        confirmed: !it.needs_check,
      }))
      .filter((r) => !seen.has(`${r.title.toLowerCase()}|${r.due_at.slice(0, 10)}`));
    if (rows.length) {
      const { error } = await db.from("assignments").insert(rows);
      if (error) throw new Error(error.message);
    }
    const unsure = found.items.filter((it) => it.needs_check).map((it) => `${it.title}${it.note ? ` (${it.note})` : it.due_date ? "" : " (no date)"}`);
    return {
      ok: true,
      summary: `Added ${course.code || course.name}: ${rows.length} deadline${rows.length === 1 ? "" : "s"}`,
      dates_changed: rows.length > 0,
      items_needing_a_check: unsure,
      skipped_without_date: found.items.length - dated.length,
    };
  },

  async save_material({ attachment, course }, ctx) {
    const { db, userId } = ctx;
    const a = pickAttachment(ctx, attachment);
    if (!a) return { error: "I can't find that attachment." };
    if (!a.text) return { error: "That file has no readable text (image or scan). Describe what's in it, or attach a text PDF." };
    const c = await findCourse(db, userId, course);
    if (!c) return { error: `No course matching "${course}".` };
    const merged = `${c.syllabus_text || ""}\n\n===== Material: ${a.name} =====\n${a.text}`.slice(-400_000);
    const { error } = await db.from("courses").update({ syllabus_text: merged }).eq("id", c.id).eq("user_id", userId);
    if (error) throw new Error(error.message);
    return { ok: true, summary: `Saved “${a.name}” to ${c.code || c.name} for study help` };
  },

  async replan_study_todos(_args, { userId }) {
    const r = await replan(userId);
    return {
      ok: true,
      summary: `Re-planned ${r.planned} study to-dos`,
      not_fully_planned: r.unplaced?.map((u) => `${u.title}: ${u.reason}`) || [],
      replanned: true,
    };
  },
};
