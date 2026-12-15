// lib/destinations/google.js
// Google Calendar: "Connect" (OAuth), a separate "Rima" calendar, events with reminders, and free/busy times.
// SERVER ONLY.

import "server-only";

// Narrow permissions: Rima can manage only calendars it creates, see when you're busy,
// and read (never change) events on your own calendars, so it can import exams you already added.
export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/calendar.app.created",
  "https://www.googleapis.com/auth/calendar.freebusy",
  "https://www.googleapis.com/auth/calendar.events.owned.readonly",
];

export const EVENTS_READ_SCOPE = "https://www.googleapis.com/auth/calendar.events.owned.readonly";

const API = "https://www.googleapis.com/calendar/v3";

export function googleConfigured() {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export function redirectUri(origin) {
  return process.env.GOOGLE_REDIRECT_URI || `${origin}/api/connections/google/callback`;
}

export function authUrl({ origin, state }) {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(origin),
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline", // gives a refresh token so Rima stays connected
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

/** Trade the one-time code from Google for tokens. */
export async function exchangeCode({ code, origin }) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri(origin),
      grant_type: "authorization_code",
    }),
  });
  const out = await res.json();
  if (!res.ok) throw new Error(`Google sign-in failed: ${out.error_description || out.error || res.status}`);
  return {
    access_token: out.access_token,
    refresh_token: out.refresh_token || null,
    expires_at: new Date(Date.now() + (out.expires_in || 3600) * 1000).toISOString(),
    account: emailFromIdToken(out.id_token),
    scope: out.scope || "",
  };
}

/**
 * Returns a working access token, refreshing it if it's about to expire.
 * `save` is called with new token fields so they can be stored.
 */
export async function accessToken(conn, save) {
  const exp = conn.expires_at ? new Date(conn.expires_at).getTime() : 0;
  if (conn.access_token && exp - Date.now() > 60_000) return conn.access_token;
  if (!conn.refresh_token) throw new Error("Google sign-in expired. Click Reconnect next to Google Calendar in Settings → Connections.");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      refresh_token: conn.refresh_token,
      grant_type: "refresh_token",
    }),
  });
  const out = await res.json();
  if (!res.ok) throw new Error("Google sign-in expired. Click Reconnect next to Google Calendar in Settings → Connections.");
  const fresh = {
    access_token: out.access_token,
    expires_at: new Date(Date.now() + (out.expires_in || 3600) * 1000).toISOString(),
  };
  Object.assign(conn, fresh);
  if (save) await save(fresh);
  return fresh.access_token;
}

async function gfetch(token, path, { method = "GET", body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Google Calendar: ${out?.error?.message || res.status}`);
    err.status = res.status;
    throw err;
  }
  return out;
}

/** Make sure the "Rima" calendar exists. Returns its id. */
export async function ensureCalendar(token, conn, timezone) {
  const existing = conn.data?.calendar_id;
  if (existing) {
    try {
      await gfetch(token, `/calendars/${encodeURIComponent(existing)}`);
      return { calendarId: existing, recreated: false };
    } catch (e) {
      if (e.status !== 404 && e.status !== 410) throw e; // only recreate if you deleted it
    }
  }
  const cal = await gfetch(token, "/calendars", {
    method: "POST",
    body: { summary: "Rima", description: "Deadlines and work blocks planned by Rima.", timeZone: timezone },
  });
  return { calendarId: cal.id, recreated: Boolean(existing) };
}

export async function upsertEvent(token, calendarId, externalId, event) {
  const base = `/calendars/${encodeURIComponent(calendarId)}/events`;
  if (externalId) {
    try {
      const out = await gfetch(token, `${base}/${encodeURIComponent(externalId)}`, { method: "PUT", body: event });
      return out.id;
    } catch (e) {
      if (e.status !== 404 && e.status !== 410) throw e; // event was deleted in Google, so create it again
    }
  }
  const out = await gfetch(token, base, { method: "POST", body: event });
  return out.id;
}

export async function deleteEvent(token, calendarId, externalId) {
  try {
    await gfetch(token, `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(externalId)}`, {
      method: "DELETE",
    });
  } catch (e) {
    if (e.status !== 404 && e.status !== 410) throw e; // already gone is fine
  }
}

/** Times you're busy on your main calendar (no event details). */
export async function freeBusy(token, { timeMin, timeMax, timezone }) {
  const out = await gfetch(token, "/freeBusy", {
    method: "POST",
    body: { timeMin, timeMax, timeZone: timezone, items: [{ id: "primary" }] },
  });
  return out?.calendars?.primary?.busy || [];
}

/** Your events (read-only) between two times, recurring events expanded. */
export async function listEvents(token, { timeMin, timeMax, timezone }) {
  const params = new URLSearchParams({
    timeMin,
    timeMax,
    timeZone: timezone,
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: "250",
  });
  try {
    const out = await gfetch(token, `/calendars/primary/events?${params}`);
    return out.items || [];
  } catch (e) {
    if (e.status === 403) {
      throw new Error("Rima needs permission to read your calendar events. In Settings, disconnect Google and connect it again.");
    }
    throw e;
  }
}

function emailFromIdToken(idToken) {
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8"));
    return payload.email || null;
  } catch {
    return null;
  }
}
