// GET /api/connections/google/callback → Google sends you back here after you click "Allow"

import { NextResponse } from "next/server";
import { exchangeCode } from "@/lib/destinations/google";
import { getConnection, saveConnection } from "@/lib/connections";
import { syncAll } from "@/lib/sync";

export async function GET(request) {
  const origin = request.nextUrl.origin;
  const params = request.nextUrl.searchParams;
  const back = (q) => {
    const res = NextResponse.redirect(`${origin}/settings?${q}`);
    res.cookies.delete("rima_oauth_state");
    res.cookies.delete("rima_google_mode");
    return res;
  };

  if (params.get("error")) return back(`error=${encodeURIComponent("Google connection was cancelled.")}`);
  if (!params.get("state") || params.get("state") !== request.cookies.get("rima_oauth_state")?.value) {
    return back(`error=${encodeURIComponent("Google connection expired. Try Connect again.")}`);
  }

  try {
    const tokens = await exchangeCode({ code: params.get("code"), origin });
    const existing = await getConnection("google");
    await saveConnection("google", {
      account: tokens.account,
      access_token: tokens.access_token,
      // Google only sends a refresh token the first time; keep the old one if this reply has none
      refresh_token: tokens.refresh_token || existing?.refresh_token || null,
      expires_at: tokens.expires_at,
      data: {
        include_work_blocks: true,
        ...(existing?.data || {}),
        mode: request.cookies.get("rima_google_mode")?.value === "busy" ? "busy" : "full",
        scopes: tokens.scope,
      },
    });
    await syncAll().catch(() => null); // first sync; errors show up on the Settings page later
    return back(request.cookies.get("rima_google_mode")?.value === "busy" ? "connected=google-busy" : "connected=google");
  } catch (err) {
    return back(`error=${encodeURIComponent(err.message)}`);
  }
}
