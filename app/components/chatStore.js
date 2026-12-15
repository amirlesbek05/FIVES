"use client";

// Saved Ask FIVES chats, used by the sidebar list and the Ask page.
// Chats live in your Supabase database (table "chats"). If that table doesn't exist yet, they're kept in
// this browser instead, and moved into the database automatically once it exists.

const LOCAL_KEY = "fives-chats-v1"; // [{id, title, updated_at, messages}]
const OLD_KEY = "rima-chat-v1"; // the single chat FIVES used to keep before chat history existed
const EVENT = "fives-chats-changed";

let modePromise = null; // resolves to "db" or "local"

// ---------- helpers ----------
export function newChatId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (Math.random() * 16) >> (c / 4)).toString(16));
}

/** A short title from the first message, e.g. "Can you add all exams on file to my calendar" → "Add all exams on file to my calendar". */
export function makeTitle(text, attachments = []) {
  let t = String(text || "")
    .split("\n")[0]
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(hey|hi|hello)\b[,!.\s]*/i, "")
    .replace(/^(can|could|would) you (please )?/i, "")
    .replace(/^please\s+/i, "")
    .replace(/[?.!]+$/, "");
  if (!t && attachments.length) t = attachments[0].name || "File";
  if (!t) return "New chat";
  if (t.length > 48) t = t.slice(0, 48).replace(/\s+\S*$/, "") + "…";
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function slim(messages) {
  return (messages || []).slice(-300).map((m) => ({
    role: m.role,
    text: m.text,
    ...(m.actions?.length ? { actions: m.actions } : {}),
    ...(m.attachments?.length
      ? { attachments: m.attachments.map((a) => ({ name: a.name, kind: a.kind, mime: a.mime, ...(a.text ? { text: String(a.text).slice(0, 20_000) } : {}) })) }
      : {}),
  }));
}

function readLocal() {
  try {
    const list = JSON.parse(localStorage.getItem(LOCAL_KEY) || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
function writeLocal(list) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(list.slice(0, 100)));
  } catch {
    // storage full: drop the oldest chats and try again
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify(list.slice(0, 20)));
    } catch {
      /* give up quietly */
    }
  }
}

function announce() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
}

/** Call cb whenever chats are added, renamed or deleted (in this tab). Returns an unsubscribe function. */
export function onChatsChanged(cb) {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: opts.body ? { "Content-Type": "application/json" } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
}

// ---------- where chats are kept ----------
function mode() {
  if (!modePromise) modePromise = detect();
  return modePromise;
}

async function detect() {
  // 1) the old single chat becomes the first saved chat
  try {
    const old = JSON.parse(localStorage.getItem(OLD_KEY) || "[]");
    if (Array.isArray(old) && old.length) {
      const first = old.find((m) => m.role === "user");
      const list = readLocal();
      list.unshift({ id: newChatId(), title: makeTitle(first?.text, first?.attachments), updated_at: new Date().toISOString(), messages: slim(old) });
      writeLocal(list);
    }
    localStorage.removeItem(OLD_KEY);
  } catch {
    /* storage unavailable */
  }

  // 2) is the database ready?
  const d = await api("/api/chats").catch(() => ({ ok: false }));
  if (!d.ok) return "local";

  // 3) move any chats kept in this browser into the database
  const local = readLocal();
  if (local.length) {
    const left = [];
    for (const c of local.slice().reverse()) {
      const r = await api("/api/chats", { method: "POST", body: { id: c.id, title: c.title, messages: c.messages } }).catch(() => ({ ok: false }));
      if (!r.ok) left.push(c);
    }
    writeLocal(left.reverse());
  }
  return "db";
}

// ---------- the API the app uses ----------
/** { mode: "db"|"local", chats: [{id, title, updated_at}] } newest first */
export async function listChats() {
  const m = await mode();
  if (m === "db") {
    const d = await api("/api/chats").catch(() => ({ ok: false }));
    if (d.ok) return { mode: m, chats: d.chats };
    return { mode: m, chats: [], error: d.error || "Couldn't load chats." };
  }
  return { mode: m, chats: readLocal().map(({ id, title, updated_at }) => ({ id, title, updated_at })) };
}

/** {id, title, messages} or null */
export async function loadChat(id) {
  const m = await mode();
  if (m === "db") {
    const d = await api(`/api/chats/${id}`).catch(() => ({ ok: false }));
    return d.ok ? d.chat : null;
  }
  return readLocal().find((c) => c.id === id) || null;
}

/** Save the whole conversation. Pass title only when creating (or to change it). */
export async function saveChat({ id, title, messages }) {
  const m = await mode();
  const msgs = slim(messages);
  if (m === "db") {
    await api("/api/chats", { method: "POST", body: { id, title, messages: msgs } }).catch(() => null);
  } else {
    const list = readLocal();
    const i = list.findIndex((c) => c.id === id);
    const prev = i >= 0 ? list.splice(i, 1)[0] : null;
    list.unshift({ id, title: title || prev?.title || "New chat", updated_at: new Date().toISOString(), messages: msgs });
    writeLocal(list);
  }
  announce();
}

export async function renameChat(id, title) {
  const clean = String(title || "").trim().slice(0, 120);
  if (!clean) return;
  const m = await mode();
  if (m === "db") await api(`/api/chats/${id}`, { method: "PATCH", body: { title: clean } }).catch(() => null);
  else writeLocal(readLocal().map((c) => (c.id === id ? { ...c, title: clean } : c)));
  announce();
}

export async function deleteChat(id) {
  const m = await mode();
  if (m === "db") await api(`/api/chats/${id}`, { method: "DELETE" }).catch(() => null);
  else writeLocal(readLocal().filter((c) => c.id !== id));
  announce();
}
