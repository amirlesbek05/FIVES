// GET /api/health
// FIVES's "system check": is everything set up? (Does NOT call the AI, so it doesn't use your free quota.)

import { connection } from "next/server";
import { getDB, currentUserId } from "@/lib/db";
import { hasKey } from "@/lib/ai";

export async function GET() {
  await connection(); // always check live, never a cached answer
  const provider = process.env.AI_PROVIDER || "gemini";
  const ai = {
    provider,
    gemini: hasKey(process.env.GEMINI_API_KEY),
    groq: hasKey(process.env.GROQ_API_KEY),
    model:
      provider === "groq"
        ? process.env.GROQ_MODEL || "llama-3.3-70b-versatile"
        : process.env.GEMINI_MODEL || "gemini-3.5-flash",
  };

  let db = { ok: false, message: "" };
  try {
    const { data, error } = await getDB()
      .from("user_settings")
      .select("user_id, full_name")
      .eq("user_id", currentUserId())
      .maybeSingle();
    if (error) throw new Error(error.message);
    db = data
      ? { ok: true, message: "Connected. Your settings row exists." }
      : { ok: false, message: "Connected, but no settings row. Run supabase/schema.sql again." };
  } catch (err) {
    db = { ok: false, message: err.message };
  }

  return Response.json({ ai, db });
}
