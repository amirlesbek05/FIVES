// POST /api/ai-test
// Sends one small test question to the AI and checks it can return clean JSON.
// This is the same kind of call FIVES will use to read syllabi.

import { askAI } from "@/lib/ai";

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const question = (body.question || "").trim().slice(0, 2000) ||
    "A syllabus says: 'Midterm exam on March 12, worth 25%. Final project due May 1, worth 30%.' Extract the items.";

  try {
    const result = await askAI({
      system:
        "You are FIVES, a calm and concise study assistant. " +
        'Return JSON shaped like {"reply": string, "items": [{"title": string, "type": string, "date": string|null, "weight": number|null}]}. ' +
        "Use an empty items array if there is nothing to extract. Never invent dates or weights.",
      prompt: question,
      json: true,
    });
    return Response.json({ ok: true, provider: result.provider, model: result.model, data: result.data });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 502 });
  }
}
