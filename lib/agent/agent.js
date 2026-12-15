// lib/agent/agent.js
// Ask FIVES: the AI reads your question, uses FIVES's tools (look up schedule, add/move/finish items, re-plan),
// and answers. Gemini first; Groq as backup if Gemini is unavailable before anything was changed.
// SERVER ONLY.

import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";
import { TOOL_DEFS as ALL_TOOLS, WRITE_TOOLS, runTool, makeContext } from "./tools.js";
import { localDate, addDays } from "../planner.js";
import { zonedToISO } from "../dates.js";
import { replan } from "../replan.js";
import { syncAll } from "../sync.js";
import { getConnections } from "../connections.js";
import { aiFetch, hasKey, GEMINI_BASE, GROQ_BASE } from "../ai.js";

const TOOL_DEFS = ALL_TOOLS;

// FIVES's instructions live in a plain text file so the Test lab can improve them.
export const INSTRUCTIONS_FILE = path.join(process.cwd(), "lib", "agent", "instructions.md");
export function loadInstructions() {
  try {
    return readFileSync(INSTRUCTIONS_FILE, "utf8").trim();
  } catch {
    return "Rules:\n- Use tools for anything about the student's data. Never invent dates or items.\n- Keep answers short and plain.";
  }
}

const MAX_STEPS = 8;

/**
 * @param {Array<{role: "user"|"assistant", text: string}>} history  the conversation so far, ending with the user's message
 * @param {object} [opts]
 * @param {string} [opts.instructions]  use these instructions instead of instructions.md (Test lab)
 * @param {boolean} [opts.dryRun]        tools that change data are recorded but NOT run (Test lab)
 * @returns {Promise<{reply: string, actions: string[], provider: string, trace: object[]}>}
 */
export async function askRima(history, opts = {}) {
  const ctx = await makeContext();
  // Files attached anywhere in the conversation, by name, so tools can use them.
  ctx.attachments = {};
  for (const m of history) for (const a of m.attachments || []) ctx.attachments[a.name] = a;
  const system = await systemPrompt(ctx, opts.instructions ?? loadInstructions());
  const state = { actions: [], wrote: false, datesChanged: false, replanned: false, trace: [], dryRun: Boolean(opts.dryRun) };

  let out;
  try {
    out = await runGemini({ system, history, ctx, state });
  } catch (e) {
    // Only fall back if nothing was changed yet (so no action runs twice).
    if (state.wrote || !hasKey(process.env.GROQ_API_KEY)) throw e;
    out = await runGroq({ system, history, ctx, state });
  }

  if (state.dryRun) return { ...out, actions: state.actions, trace: state.trace };

  // Keep the plan and Notion in step with whatever changed.
  if (state.datesChanged && !state.replanned) {
    await replan(ctx.userId).catch(() => null);
  } else if (state.wrote && !state.replanned) {
    await syncAll(ctx.userId).catch(() => null);
  }

  return { ...out, actions: state.actions, trace: state.trace };
}

/** The facts FIVES is given up front (also shown to the Test lab grader as the truth to check against). */
export async function knownFacts(ctx) {
  const { db, userId, tz } = ctx;
  const today = localDate(Date.now(), tz);
  const [{ data: courses }, { data: upcoming }] = await Promise.all([
    db.from("courses").select("id, code, name").eq("user_id", userId),
    db
      .from("assignments")
      .select("id, title, type, due_at, status, courses(code, name)")
      .eq("user_id", userId)
      .gte("due_at", zonedToISO(today, "00:00", tz))
      .lt("due_at", zonedToISO(addDays(today, 21), "00:00", tz))
      .order("due_at"),
  ]);
  const fmt = (iso) =>
    new Date(iso).toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return {
    courses: (courses || []).map((c) => ({ id: c.id, code: c.code, name: c.name })),
    upcoming: (upcoming || []).map((a) => ({
      id: a.id,
      course: a.courses?.code || a.courses?.name,
      title: a.title,
      type: a.type,
      due: fmt(a.due_at),
      done: a.status === "done",
    })),
  };
}

// Where FIVES deadlines get copied automatically (so the AI knows "add to my calendar" already works).
async function syncTargets(userId) {
  const conns = await getConnections(userId).catch(() => []);
  return conns
    .map((c) =>
      c.provider === "notion"
        ? "Notion (their deadlines database, which they see in Notion Calendar)"
        : c.provider === "google"
          ? "Google Calendar (on a separate FIVES calendar)"
          : null
    )
    .filter(Boolean);
}

async function systemPrompt(ctx, instructions) {
  const { tz, settings } = ctx;
  const now = new Date();
  const today = localDate(now.getTime(), tz);
  const nowText = now.toLocaleString("en-US", { timeZone: tz, weekday: "long", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  const facts = await knownFacts(ctx);
  const where = await syncTargets(ctx.userId);

  return `You are FIVES (Fully Integrated Virtual Executive System), a calm, concise study assistant built into the FIVES app. Your name is FIVES; say "FIVES" when you refer to yourself${settings.full_name ? ` for ${settings.full_name}` : ""}.
Now: ${nowText} (timezone ${tz}). Today is ${today}.

${instructions}

Courses: ${JSON.stringify(facts.courses)}
Upcoming deadlines (next 3 weeks): ${JSON.stringify(facts.upcoming)}
Deadlines show up in: ${where.length ? where.join("; ") : "nothing yet (no calendar or Notion connected in Settings)"}`;
}

async function execute(name, args, ctx, state) {
  let result;
  if (state.dryRun && WRITE_TOOLS.has(name)) {
    // Test lab: pretend it worked, change nothing.
    result = { ok: true, test_mode: true, summary: `(test) ${name}` };
  } else {
    result = await runTool(name, args || {}, ctx);
  }
  state.trace.push({ tool: name, args: args || {}, result: JSON.stringify(result).slice(0, 1500) });
  if (!result.error && WRITE_TOOLS.has(name)) {
    state.wrote = true;
    if (result.summary) state.actions.push(result.summary);
    if (result.dates_changed) state.datesChanged = true;
    if (result.replanned) state.replanned = true;
  }
  return result;
}

// ---------- Gemini (function calling) ----------
export function toGeminiSchema(schema) {
  if (Array.isArray(schema)) return schema.map(toGeminiSchema);
  if (!schema || typeof schema !== "object") return schema;
  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === "type" && typeof v === "string") out.type = v.toUpperCase();
    else if (k === "properties") out.properties = Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, toGeminiSchema(pv)]));
    else out[k] = toGeminiSchema(v);
  }
  if (out.type === "OBJECT" && out.properties && Object.keys(out.properties).length === 0) delete out.properties;
  return out;
}

export async function runGemini({ system, history, ctx, state }) {
  const key = process.env.GEMINI_API_KEY;
  if (!hasKey(key)) throw new Error("No Gemini key");
  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash";
  const url = `${GEMINI_BASE()}/v1beta/models/${model}:generateContent`;
  const tools = [
    {
      functionDeclarations: TOOL_DEFS.map((t) => ({
        name: t.name,
        description: t.description,
        ...(Object.keys(t.parameters.properties || {}).length ? { parameters: toGeminiSchema(t.parameters) } : {}),
      })),
    },
  ];
  const contents = history.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [
      ...(m.attachments || []).flatMap((a) =>
        a.data
          ? [{ text: `📎 Attached file: ${a.name}` }, { inline_data: { mime_type: a.mime, data: a.data } }]
          : [{ text: `📎 Attached file: ${a.name}\n"""\n${a.text}\n"""` }]
      ),
      { text: m.text },
    ],
  }));

  for (let step = 0; step < MAX_STEPS; step++) {
    const res = await aiFetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, tools }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(res.status === 429 ? "Rate limit hit (free tier). Wait a minute and try again." : `Gemini: ${data?.error?.message || res.status}`);
    }
    const content = data?.candidates?.[0]?.content;
    if (!content?.parts?.length) throw new Error("Gemini returned an empty answer.");
    contents.push(content); // keep the model's turn exactly as sent (includes its thought signatures)

    const calls = content.parts.filter((p) => p.functionCall);
    if (!calls.length) {
      return { reply: content.parts.filter((p) => !p.thought).map((p) => p.text || "").join("").trim(), provider: `gemini · ${model}` };
    }
    const responses = [];
    for (const p of calls) {
      const result = await execute(p.functionCall.name, p.functionCall.args, ctx, state);
      responses.push({ functionResponse: { name: p.functionCall.name, response: { result } } });
    }
    contents.push({ role: "user", parts: responses });
  }
  return { reply: "That took too many steps. Could you ask in a simpler way?", provider: `gemini · ${model}` };
}

// ---------- Groq (OpenAI-style tool calls) ----------
async function runGroq({ system, history, ctx, state }) {
  const model = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
  const tools = TOOL_DEFS.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
  const messages = [
    { role: "system", content: system },
    ...history.map((m) => ({
      role: m.role,
      content:
        (m.attachments || [])
          .map((a) => (a.data ? `📎 ${a.name} (an image/scan this model can't read)` : `📎 Attached file: ${a.name}\n"""\n${a.text}\n"""`))
          .join("\n\n") + (m.attachments?.length ? "\n\n" : "") + m.text,
    })),
  ];

  for (let step = 0; step < MAX_STEPS; step++) {
    const res = await aiFetch(`${GROQ_BASE()}/openai/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: JSON.stringify({ model, messages, tools }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Groq: ${data?.error?.message || res.status}`);
    const msg = data.choices?.[0]?.message;
    if (!msg) throw new Error("Groq returned an empty answer.");
    messages.push(msg);
    if (!msg.tool_calls?.length) return { reply: (msg.content || "").trim(), provider: `groq · ${model}` };
    for (const call of msg.tool_calls) {
      let args = {};
      try {
        args = JSON.parse(call.function.arguments || "{}");
      } catch {
        args = {};
      }
      const result = await execute(call.function.name, args, ctx, state);
      messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
    }
  }
  return { reply: "That took too many steps. Could you ask in a simpler way?", provider: `groq · ${model}` };
}
