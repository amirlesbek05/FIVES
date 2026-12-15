// lib/destinations/notion.js
// Notion: Rima creates a "Rima — Assignments" database inside a page you choose, and keeps it updated.
// v1 connects with an integration secret you paste in Settings. (A "Sign in with Notion" button comes with the public release.)
// SERVER ONLY.

import "server-only";

const API = "https://api.notion.com/v1";
const VERSION = "2022-06-28"; // stable version; Notion still supports it

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function nfetch(token, path, { method = "GET", body } = {}) {
  await sleep(350); // Notion allows ~3 requests per second
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Notion-Version": VERSION,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Notion: ${out?.message || res.status}`);
    err.status = res.status;
    err.code = out?.code;
    throw err;
  }
  return out;
}

/** Pull the page ID out of a Notion link (or accept a bare ID). */
export function pageIdFromLink(link) {
  const path = (link || "").split(/[?#]/)[0]; // drop ?pvs=4 and similar
  const hex = path.replace(/-/g, "").match(/[0-9a-f]{32}(?=[^0-9a-f]*$)/i);
  if (!hex) return null;
  const h = hex[0].toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Check the secret works and the page is shared with the integration. Returns a display name. */
export async function verify(token, pageId) {
  try {
    const page = await nfetch(token, `/pages/${pageId}`);
    const titleProp = Object.values(page.properties || {}).find((p) => p.type === "title");
    return titleProp?.title?.map((t) => t.plain_text).join("") || "Notion page";
  } catch (e) {
    if (e.status === 401) throw new Error("That Notion secret didn't work. Copy the Internal Integration Secret again.");
    if (e.status === 404)
      throw new Error("Rima can't see that page yet. In Notion, open the page → ••• → Connections → add your Rima integration.");
    throw e;
  }
}

/** Create the Rima database in the chosen page (or reuse it). Returns its id. */
export async function ensureDatabase(token, conn) {
  if (conn.data?.database_id) {
    try {
      const db = await nfetch(token, `/databases/${conn.data.database_id}`);
      if (!db.archived) return { databaseId: db.id, recreated: false };
    } catch (e) {
      if (e.status !== 404) throw e;
    }
  }
  const body = (statusProp) => ({
    parent: { type: "page_id", page_id: conn.data.page_id },
    icon: { type: "emoji", emoji: "📚" },
    title: [{ type: "text", text: { content: "Rima — Assignments" } }],
    properties: {
      Name: { title: {} },
      Course: { select: {} },
      Type: { select: {} },
      Due: { date: {} },
      Weight: { number: { format: "number" } },
      Details: { rich_text: {} },
      Status: statusProp,
    },
  });
  let db;
  try {
    // A real Status column gives check-off circles in Notion Calendar.
    db = await nfetch(token, "/databases", { method: "POST", body: body({ status: {} }) });
  } catch (e) {
    if (e.status !== 400) throw e;
    // Some API versions can't create Status columns; fall back to a checkbox.
    db = await nfetch(token, "/databases", { method: "POST", body: body({ checkbox: {} }) });
  }
  return { databaseId: db.id, recreated: Boolean(conn.data?.database_id) };
}

// The page we made earlier was deleted (404) or is in Notion's trash ("archived") → make a fresh one.
function gone(e) {
  return e.status === 404 || (e.status === 400 && /archived|in trash/i.test(e.message || ""));
}

export async function upsertPage(token, databaseId, externalId, props) {
  const properties = {
    Name: { title: [{ type: "text", text: { content: props.name.slice(0, 1900) } }] },
    Course: props.course ? { select: { name: selectSafe(props.course) } } : { select: null },
    Type: props.type ? { select: { name: selectSafe(props.type) } } : { select: null },
    Kind: { select: { name: props.kind } },
    Due: props.due ? { date: props.due } : { date: null },
    Weight: { number: typeof props.weight === "number" ? props.weight : null },
    Status: { select: { name: props.done ? "Done" : "To do" } },
  };
  if (externalId) {
    try {
      const out = await nfetch(token, `/pages/${externalId}`, { method: "PATCH", body: { properties, archived: false } });
      return out.id;
    } catch (e) {
      if (!gone(e)) throw e;
    }
  }
  const out = await nfetch(token, "/pages", { method: "POST", body: { parent: { database_id: databaseId }, properties } });
  return out.id;
}

export async function archivePage(token, externalId) {
  try {
    await nfetch(token, `/pages/${externalId}`, { method: "PATCH", body: { archived: true } });
  } catch (e) {
    if (!gone(e)) throw e; // already deleted: nothing to do
  }
}

// ---------- Using your own databases (e.g. an "Assignments" or "To-do" database you already have) ----------

/** Is this link a database or a page? Returns { kind: "database"|"page", id, name }. */
export async function identify(token, link) {
  const id = pageIdFromLink(link);
  if (!id) throw new Error("That doesn't look like a Notion link. Use Share → Copy link.");
  try {
    const db = await nfetch(token, `/databases/${id}`);
    return { kind: "database", id: db.id, name: plain(db.title) || "Untitled database" };
  } catch (e) {
    if (e.status !== 404 && e.code !== "validation_error") throw e;
  }
  const name = await verify(token, id); // throws a helpful error if Rima can't see it
  return { kind: "page", id, name };
}

/**
 * Work out which columns to use in a database, whatever they're called:
 * the title, the first date column, and a Status (or checkbox) column for done / not done.
 */
export async function describeDatabase(token, databaseId) {
  const db = await nfetch(token, `/databases/${databaseId}`);
  const props = Object.entries(db.properties || {}).map(([name, p]) => ({ name, ...p }));
  const title = props.find((p) => p.type === "title");
  const date = props.find((p) => p.type === "date" && /due|date|deadline/i.test(p.name)) || props.find((p) => p.type === "date");
  const status =
    props.find((p) => p.type === "status" && /^status$/i.test(p.name)) ||
    props.find((p) => p.type === "status") ||
    props.find((p) => p.type === "checkbox") ||
    props.find((p) => p.type === "select" && /^status$/i.test(p.name));
  const typeProp = props.find((p) => p.type === "select" && /^(type|kind|category)$/i.test(p.name));
  const text = props.find((p) => p.type === "rich_text" && /detail|note|text|description/i.test(p.name));
  const course = props.find((p) => p.type === "select" && /^(course|class|subject)$/i.test(p.name));
  if (!title || !date) throw new Error(`“${plain(db.title)}” needs a title column and a date column for Rima to use it.`);

  let done = null;
  let todo = null;
  if (status?.type === "status") {
    const opts = status.status.options || [];
    const groups = status.status.groups || [];
    const byGroup = (n) => {
      const g = groups.find((x) => x.name.toLowerCase() === n);
      return opts.filter((o) => g?.option_ids?.includes(o.id)).map((o) => o.name);
    };
    done = byGroup("complete")[0] || opts.find((o) => /done|complete/i.test(o.name))?.name;
    todo = byGroup("to-do")[0] || byGroup("to do")[0] || opts[0]?.name;
  } else if (status?.type === "select") {
    done = "Done";
    todo = "To do";
  }

  return {
    id: db.id,
    name: plain(db.title),
    title: title.name,
    date: date.name,
    status: status ? { name: status.name, type: status.type, done, todo } : null,
    type: typeProp ? { name: typeProp.name, options: (typeProp.select.options || []).map((o) => o.name) } : null,
    text: text?.name || null,
    course: course?.name || null,
  };
}

/** Create or update a page in one of your databases, using the columns found by describeDatabase. */
export async function upsertMapped(token, db, externalId, item) {
  const properties = {
    [db.title]: { title: [{ type: "text", text: { content: item.name.slice(0, 1900) } }] },
    [db.date]: { date: item.due || null },
  };
  if (db.status) {
    if (db.status.type === "checkbox") properties[db.status.name] = { checkbox: item.done };
    else if (db.status.type === "status") properties[db.status.name] = { status: { name: item.done ? db.status.done : db.status.todo } };
    else properties[db.status.name] = { select: { name: item.done ? db.status.done : db.status.todo } };
  }
  if (db.type && item.typeName) {
    // use one of your existing options when it fits (e.g. "exam" / "assignment")
    const match = db.type.options.find((o) => o.toLowerCase() === item.typeName.toLowerCase());
    if (match) properties[db.type.name] = { select: { name: match } };
  }
  if (db.course && item.course) properties[db.course] = { select: { name: selectSafe(item.course) } };
  if (db.text && item.details) properties[db.text] = { rich_text: [{ type: "text", text: { content: item.details.slice(0, 1900) } }] };

  if (externalId) {
    try {
      const out = await nfetch(token, `/pages/${externalId}`, { method: "PATCH", body: { properties, archived: false } });
      return out.id;
    } catch (e) {
      if (!gone(e)) throw e;
    }
  }
  const out = await nfetch(token, "/pages", { method: "POST", body: { parent: { database_id: db.id }, properties } });
  return out.id;
}

/** Pages in a database edited since a time (to notice what you checked off in Notion). */
export async function editedSince(token, databaseId, sinceIso) {
  const pages = [];
  let cursor;
  do {
    const out = await nfetch(token, `/databases/${databaseId}/query`, {
      method: "POST",
      body: {
        filter: { timestamp: "last_edited_time", last_edited_time: { on_or_after: sinceIso } },
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {}),
      },
    });
    pages.push(...out.results);
    cursor = out.has_more ? out.next_cursor : null;
  } while (cursor && pages.length < 500);
  return pages;
}

/** Find pages in a database by title text and/or date range (newest dates first). */
export async function findPages(token, db, { text, from, to, limit = 30 } = {}) {
  const and = [];
  if (text) and.push({ property: db.title, title: { contains: text } });
  if (from) and.push({ property: db.date, date: { on_or_after: from } });
  if (to) and.push({ property: db.date, date: { on_or_before: to } });
  const out = await nfetch(token, `/databases/${db.id}/query`, {
    method: "POST",
    body: {
      ...(and.length ? { filter: and.length === 1 ? and[0] : { and } } : {}),
      sorts: [{ property: db.date, direction: "ascending" }],
      page_size: Math.min(100, limit),
    },
  });
  return out.results.map((p) => ({
    page_id: p.id,
    title: (p.properties?.[db.title]?.title || []).map((t) => t.plain_text).join(""),
    date: p.properties?.[db.date]?.date || null,
    done: isDone(p, db),
    details: db.text ? (p.properties?.[db.text]?.rich_text || []).map((t) => t.plain_text).join("") : "",
  }));
}

/** Change a page's title, date or done status (only the fields given). */
export async function patchPage(token, db, pageId, { title, due, done }) {
  const properties = {};
  if (title) properties[db.title] = { title: [{ type: "text", text: { content: title.slice(0, 1900) } }] };
  if (due) properties[db.date] = { date: due };
  if (typeof done === "boolean" && db.status) {
    if (db.status.type === "checkbox") properties[db.status.name] = { checkbox: done };
    else if (db.status.type === "status") properties[db.status.name] = { status: { name: done ? db.status.done : db.status.todo } };
    else properties[db.status.name] = { select: { name: done ? db.status.done : db.status.todo } };
  }
  await nfetch(token, `/pages/${pageId}`, { method: "PATCH", body: { properties } });
}

export function isDone(page, db) {
  if (!db.status) return false;
  const p = page.properties?.[db.status.name];
  if (!p) return false;
  if (p.type === "checkbox") return Boolean(p.checkbox);
  if (p.type === "status") return p.status?.name === db.status.done;
  if (p.type === "select") return p.select?.name === db.status.done;
  return false;
}

function plain(rich) {
  return (rich || []).map((t) => t.plain_text).join("");
}

// Notion select options can't contain commas.
function selectSafe(s) {
  return String(s).replace(/,/g, " ").slice(0, 100);
}
