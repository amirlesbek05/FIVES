// lib/settings.js
// Your preferences (study hours, timezone...). One row per user in user_settings.
// SERVER ONLY.

import "server-only";
import { getDB, currentUserId } from "./db.js";

export const DEFAULT_SETTINGS = {
  full_name: null,
  school: null,
  grad_date: null,
  timezone: "America/New_York",
  study_start: "10:00",
  study_end: "22:00",
  max_hours_per_day: 4,
  block_minutes: 90,
  days_off: [],
  buffer_days: 1,
  target_roles: [],
  target_locations: [],
};

const EDITABLE = Object.keys(DEFAULT_SETTINGS);

export async function getSettings(userId = currentUserId()) {
  const { data, error } = await getDB().from("user_settings").select("*").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  const merged = { ...DEFAULT_SETTINGS, ...(data || {}) };
  // Postgres returns times as "10:00:00"; keep "10:00".
  merged.study_start = String(merged.study_start || "10:00").slice(0, 5);
  merged.study_end = String(merged.study_end || "22:00").slice(0, 5);
  merged.max_hours_per_day = Number(merged.max_hours_per_day) || 4;
  merged.block_minutes = Number(merged.block_minutes) || 90;
  merged.buffer_days = Number(merged.buffer_days ?? 1);
  merged.days_off = Array.isArray(merged.days_off) ? merged.days_off.map(Number) : [];
  merged.target_roles = Array.isArray(merged.target_roles) ? merged.target_roles : [];
  merged.target_locations = Array.isArray(merged.target_locations) ? merged.target_locations : [];
  merged.watch_companies = Array.isArray(merged.watch_companies) ? merged.watch_companies : [];
  merged.has_resume = Boolean(merged.resume_text);
  delete merged.resume_text; // big; read it directly where needed
  delete merged.ignored_events;
  return merged;
}

export async function saveSettings(patch, userId = currentUserId()) {
  const clean = { user_id: userId };
  for (const key of EDITABLE) if (key in patch) clean[key] = patch[key] === "" ? null : patch[key];
  const { error } = await getDB().from("user_settings").upsert(clean, { onConflict: "user_id" });
  if (error) throw new Error(error.message);
  return getSettings(userId);
}
