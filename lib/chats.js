// lib/chats.js
// Saved Ask FIVES conversations (the chat list in the sidebar). One row per chat.
// SERVER ONLY.

import "server-only";
import { getDB, currentUserId } from "./db.js";

const MAX_MESSAGES = 300;
const MAX_ATTACHMENT_TEXT = 20_000;

/** True when the chats table hasn't been created yet (supabase/chats.sql not run). */
export function isMissingTable(err) {
  const m = `${err?.message || ""} ${err?.code || ""}`;
  return /42P01|PGRST205|does not exist|could not find the table/i.test(m);
}

function check(error) {
  if (error) {
    const e = new Error(error.message);
    e.code = error.code;
    throw e;
  }
}

/** Keep stored chats small: no file bytes, long file text trimmed, very old messages dropped. */
export function slimMessages(messages) {
  return (Array.isArray(messages) ? messages : []).slice(-MAX_MESSAGES).map((m) => ({
    role: m.role === "assistant" ? "assistant" : "user",
    text: String(m.text || ""),
    ...(m.actions?.length ? { actions: m.actions.map(String) } : {}),
    ...(m.attachments?.length
      ? {
          attachments: m.attachments.map((a) => ({
            name: a.name,
            kind: a.kind,
            mime: a.mime,
            ...(a.text ? { text: String(a.text).slice(0, MAX_ATTACHMENT_TEXT) } : {}),
          })),
        }
      : {}),
  }));
}

export async function listChats(userId = currentUserId()) {
  const { data, error } = await getDB()
    .from("chats")
    .select("id, title, updated_at")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(200);
  check(error);
  return data || [];
}

export async function getChat(id, userId = currentUserId()) {
  const { data, error } = await getDB().from("chats").select("id, title, messages, updated_at").eq("id", id).eq("user_id", userId).maybeSingle();
  check(error);
  return data;
}

/** Create the chat, or replace its messages (and title, if given). */
export async function saveChat({ id, title, messages }, userId = currentUserId()) {
  const db = getDB();
  const now = new Date().toISOString();
  const { data: existing, error: e1 } = await db.from("chats").select("id, user_id").eq("id", id).maybeSingle();
  check(e1);
  if (existing && existing.user_id !== userId) throw new Error("Not your chat.");
  const row = { messages: slimMessages(messages), updated_at: now, ...(title ? { title: String(title).slice(0, 120) } : {}) };
  if (existing) {
    const { error } = await db.from("chats").update(row).eq("id", id).eq("user_id", userId);
    check(error);
  } else {
    const { error } = await db.from("chats").insert({ id, user_id: userId, title: "New chat", ...row });
    check(error);
  }
  return { id, updated_at: now };
}

export async function renameChat(id, title, userId = currentUserId()) {
  const clean = String(title || "").trim().slice(0, 120);
  if (!clean) throw new Error("Title can't be empty.");
  const { error } = await getDB().from("chats").update({ title: clean }).eq("id", id).eq("user_id", userId);
  check(error);
}

export async function deleteChat(id, userId = currentUserId()) {
  const { error } = await getDB().from("chats").delete().eq("id", id).eq("user_id", userId);
  check(error);
}
