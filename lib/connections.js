// lib/connections.js
// Stores your Google / Notion connections. Tokens never leave the server.
// SERVER ONLY.

import "server-only";
import { getDB, currentUserId } from "./db.js";

export async function getConnections(userId = currentUserId()) {
  const { data, error } = await getDB().from("connections").select("*").eq("user_id", userId);
  if (error) throw new Error(error.message);
  return data || [];
}

export async function getConnection(provider, userId = currentUserId()) {
  const { data, error } = await getDB()
    .from("connections")
    .select("*")
    .eq("user_id", userId)
    .eq("provider", provider)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

export async function saveConnection(provider, fields, userId = currentUserId()) {
  const { error } = await getDB()
    .from("connections")
    .upsert({ user_id: userId, provider, ...fields }, { onConflict: "user_id,provider" });
  if (error) throw new Error(error.message);
}

export async function updateConnection(provider, fields, userId = currentUserId()) {
  const { error } = await getDB().from("connections").update(fields).eq("user_id", userId).eq("provider", provider);
  if (error) throw new Error(error.message);
}

export async function removeConnection(provider, userId = currentUserId()) {
  const db = getDB();
  await db.from("sync_links").delete().eq("user_id", userId).eq("provider", provider);
  const { error } = await db.from("connections").delete().eq("user_id", userId).eq("provider", provider);
  if (error) throw new Error(error.message);
}

/** Safe to send to the browser: no tokens. */
export function publicView(conn) {
  return {
    provider: conn.provider,
    account: conn.account,
    connected_at: conn.created_at,
    include_work_blocks: conn.data?.include_work_blocks ?? conn.provider === "google",
    page_id: conn.data?.page_id || null,
    mode: conn.provider === "google" ? conn.data?.mode || "full" : undefined,
    can_read_events: conn.provider === "google" ? (conn.data?.scopes || "").includes("calendar.events.owned.readonly") : undefined,
    deadlines_name: conn.data?.deadlines_name || null,
    todos_name: conn.data?.todos_name || null,
  };
}
