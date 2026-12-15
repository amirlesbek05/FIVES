// POST /api/chat {messages:[{role:"user"|"assistant", text}]} → FIVES's answer (and what it changed)

import { askRima } from "@/lib/agent/agent";

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const messages = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.text === "string" && m.text.trim())
    .slice(-20) // keep the conversation short for the free tier
    .map((m) => ({
      role: m.role,
      text: m.text.slice(0, 4000),
      attachments: m.role === "user" && Array.isArray(m.attachments)
        ? m.attachments.slice(0, 5).map((a) => ({
            name: String(a.name || "file").slice(0, 200),
            kind: a.kind,
            text: typeof a.text === "string" ? a.text.slice(0, 60_000) : "",
            mime: a.mime,
            data: typeof a.data === "string" && a.data.length < 9_000_000 ? a.data : undefined,
          }))
        : [],
    }));
  if (!messages.length || messages[messages.length - 1].role !== "user") {
    return Response.json({ ok: false, error: "Say something first." }, { status: 400 });
  }
  try {
    return Response.json({ ok: true, ...(await askRima(messages)) });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 502 });
  }
}
