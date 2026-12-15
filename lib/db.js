// lib/db.js
// Rima's connection to the Supabase database.
//
// SERVER ONLY. This uses your Supabase *secret* key, which can read and write everything.
// It must never reach the browser, so only import this from route handlers (app/api/...).

import "server-only";
import { createClient } from "@supabase/supabase-js";

// Until Rima has real sign-in, everything belongs to this one local user.
// Every table already has a user_id column, so adding accounts later is easy.
export const LOCAL_USER_ID = "00000000-0000-0000-0000-000000000001";

let client = null;

export function getDB() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    throw new Error("Supabase is not set up yet. Add SUPABASE_URL and SUPABASE_SECRET_KEY to .env.local.");
  }
  if (!client) {
    client = createClient(url, key, { auth: { persistSession: false } });
  }
  return client;
}

// The current user. Later this will come from Google sign-in.
export function currentUserId() {
  return LOCAL_USER_ID;
}
