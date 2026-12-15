// lib/ai.js
// Every AI call in Rima goes through askAI().
// That way, switching providers (Gemini -> Groq -> a paid model) is a settings change, not a rewrite.
//
// SERVER ONLY. Never import this file from a "use client" component,
// because it reads your secret API keys.

import "server-only";

const DEFAULT_PROVIDER = process.env.AI_PROVIDER || "gemini";

// Base URLs (overridable only for offline testing).
export const GEMINI_BASE = () => process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com";
export const GROQ_BASE = () => process.env.GROQ_BASE_URL || "https://api.groq.com";

/** A key counts only if it looks real (a stray character in .env.local shouldn't count). */
export function hasKey(k) {
  return typeof k === "string" && k.trim().length >= 10;
}

/**
 * fetch() that waits and retries when the AI service is busy or rate-limited (429 / 500 / 503),
 * instead of failing right away. Free tiers hit per-minute limits often.
 */
export async function aiFetch(url, init, { tries = 3 } = {}) {
  let res;
  for (let i = 0; i < tries; i++) {
    res = await fetch(url, init);
    if (![429, 500, 503].includes(res.status) || i === tries - 1) return res;
    const header = Number(res.headers.get("retry-after"));
    const wait = header > 0 ? Math.min(header, 60) * 1000 : (i + 1) * 10_000;
    await new Promise((r) => setTimeout(r, wait));
  }
  return res;
}

const PROVIDERS = {
  gemini: {
    key: () => process.env.GEMINI_API_KEY,
    model: () => process.env.GEMINI_MODEL || "gemini-3.5-flash",
    call: callGemini,
    readsPDF: true,
  },
  groq: {
    key: () => process.env.GROQ_API_KEY,
    model: () => process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
    call: callGroq,
  },
};

/**
 * Ask the AI something.
 *
 * @param {object} opts
 * @param {string} opts.prompt      What you want (the user's message).
 * @param {string} [opts.system]    Instructions for how the AI should behave.
 * @param {boolean} [opts.json]     true = force the answer to be valid JSON and parse it for you.
 * @param {string} [opts.provider]  "gemini" or "groq". Defaults to AI_PROVIDER in .env.local.
 * @param {string} [opts.apiKey]    Optional key that overrides .env.local (used later for "bring your own key").
 * @param {boolean} [opts.fallback] true (default) = if the main provider fails, try the other one.
 * @param {string} [opts.pdfBase64] Optional PDF (base64) for the AI to read directly. Only Gemini supports this.
 * @returns {Promise<{ text: string, data: any, provider: string, model: string }>}
 */
export async function askAI({ prompt, system = "", json = false, provider, apiKey, fallback = true, pdfBase64 }) {
  const first = provider || DEFAULT_PROVIDER;
  const order = fallback ? [first, ...Object.keys(PROVIDERS).filter((p) => p !== first)] : [first];

  const errors = [];
  for (const name of order) {
    const p = PROVIDERS[name];
    if (!p) {
      errors.push(`Unknown AI provider "${name}".`);
      continue;
    }
    if (pdfBase64 && !p.readsPDF) {
      errors.push(`${name}: can't read PDF files directly.`);
      continue;
    }
    const key = (name === first && apiKey) || p.key();
    if (!hasKey(key)) {
      errors.push(`${name}: no API key set (add it to .env.local).`);
      continue;
    }
    try {
      const model = p.model();
      const text = await p.call({ key, model, prompt, system, json, pdfBase64 });
      const data = json ? parseJSON(text) : null;
      return { text, data, provider: name, model };
    } catch (err) {
      const msg = err.message === "fetch failed" ? "couldn't reach the AI service (check your internet)" : err.message;
      errors.push(`${name}: ${msg}`);
    }
  }
  throw new Error(errors.join(" | "));
}

// ---------- Gemini (Google AI Studio key) ----------
async function callGemini({ key, model, prompt, system, json, pdfBase64 }) {
  const url = `${GEMINI_BASE()}/v1beta/models/${model}:generateContent`;
  const parts = [{ text: prompt }];
  if (pdfBase64) parts.unshift({ inline_data: { mime_type: "application/pdf", data: pdfBase64 } });
  const body = {
    contents: [{ role: "user", parts }],
    generationConfig: json ? { responseMimeType: "application/json" } : {},
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };

  const res = await aiFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify(body),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(friendlyError(res.status, out?.error?.message, "GEMINI_MODEL"));

  const text = out?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") ?? "";
  if (!text) throw new Error("Gemini returned an empty answer (it may have been blocked or cut off).");
  return text;
}

// ---------- Groq (OpenAI-compatible API) ----------
async function callGroq({ key, model, prompt, system, json }) {
  const messages = [];
  if (system) messages.push({ role: "system", content: system });
  messages.push({ role: "user", content: json ? `${prompt}\n\nRespond with valid JSON only.` : prompt });

  const res = await aiFetch(`${GROQ_BASE()}/openai/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      messages,
      ...(json ? { response_format: { type: "json_object" } } : {}),
    }),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(friendlyError(res.status, out?.error?.message, "GROQ_MODEL"));

  const text = out?.choices?.[0]?.message?.content ?? "";
  if (!text) throw new Error("Groq returned an empty answer.");
  return text;
}

// ---------- helpers ----------
function friendlyError(status, message = "", modelVar) {
  if (status === 429) return "Rate limit hit (free tier). Wait a bit and try again.";
  if (status === 401 || status === 403)
    return `API key was rejected. Double-check it in .env.local. (${message || "no details"})`;
  if (status === 404) return `Model not found. Change ${modelVar} in .env.local to a model your key can use.`;
  return `HTTP ${status}: ${message || "unknown error"}`;
}

function parseJSON(text) {
  // Models sometimes wrap JSON in ```json fences. Strip them before parsing.
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    throw new Error("AI answer was not valid JSON.");
  }
}
