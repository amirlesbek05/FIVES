// GET /api/connections/google/start → sends you to Google's "Allow FIVES?" screen

import crypto from "crypto";
import { NextResponse } from "next/server";
import { authUrl, googleConfigured } from "@/lib/destinations/google";

export async function GET(request) {
  const origin = request.nextUrl.origin;
  if (!googleConfigured()) {
    return NextResponse.redirect(`${origin}/settings?error=${encodeURIComponent("Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env.local first.")}`);
  }
  const state = crypto.randomBytes(16).toString("hex"); // proves the reply really came from this request
  const res = NextResponse.redirect(authUrl({ origin, state }));
  res.cookies.set("rima_oauth_state", state, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600 });
  // "busy" = only read busy times; "full" = also add deadlines and work blocks to a FIVES calendar
  const mode = request.nextUrl.searchParams.get("mode") === "busy" ? "busy" : "full";
  res.cookies.set("rima_google_mode", mode, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600 });
  return res;
}
