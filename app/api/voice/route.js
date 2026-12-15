// POST /api/voice {text, quality} → spoken audio for FIVES.
//
// Tries, in order:
//   1. ElevenLabs (ELEVENLABS_API_KEY + ELEVENLABS_VOICE_ID), unless VOICE_PROVIDER=gemini
//   2. Gemini text-to-speech with your existing GEMINI_API_KEY (voice GEMINI_TTS_VOICE, default "Charon")
// If both fail, answers 204 with the reasons, and the browser uses a built-in voice instead.
// Recent clips are kept in memory, so replaying the same briefing doesn't use up your quota.

import { GEMINI_BASE } from "@/lib/ai";

const cache = (globalThis.__rimaVoiceCache ??= new Map());

const STYLE =
  process.env.VOICE_STYLE ||
  "Calm, composed and warm, like a refined British AI assistant. Measured pace, clear diction, quietly confident.";

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const text = String(body.text || "").slice(0, 700);
  if (!text.trim()) return fallback(["Nothing to say"]);

  const reasons = [];
  const providers = process.env.VOICE_PROVIDER === "gemini" ? [gemini] : [eleven, gemini];
  for (const p of providers) {
    try {
      const out = await p(text, Boolean(body.quality));
      if (out.audio) return send(out.audio, out.type);
      reasons.push(out.reason);
    } catch (e) {
      reasons.push(`${p.name}: ${e.message}`);
    }
  }
  return fallback(reasons);
}

// ---------- ElevenLabs ----------
async function eleven(text, quality) {
  const key = process.env.ELEVENLABS_API_KEY;
  const voice = process.env.ELEVENLABS_VOICE_ID;
  if (!key || key.trim().length < 10 || !voice) return { reason: "ElevenLabs not set up" };
  const model = quality ? process.env.ELEVENLABS_MODEL_HQ || "eleven_multilingual_v2" : process.env.ELEVENLABS_MODEL || "eleven_flash_v2_5";
  const id = `el|${voice}|${model}|${text}`;
  if (cache.has(id)) return { audio: cache.get(id), type: "audio/mpeg" };

  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}`, {
    method: "POST",
    headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "audio/mpeg" },
    body: JSON.stringify({
      text,
      model_id: model,
      voice_settings: { stability: 0.55, similarity_boost: 0.8, style: 0.15, use_speaker_boost: true },
    }),
  });
  if (!res.ok) return { reason: `ElevenLabs ${res.status}: ${await errorText(res)}` };
  const buf = await res.arrayBuffer();
  remember(id, buf);
  return { audio: buf, type: "audio/mpeg" };
}

// ---------- Gemini text-to-speech ----------
async function gemini(text) {
  const key = process.env.GEMINI_API_KEY;
  if (!key || key.trim().length < 10) return { reason: "No Gemini key" };
  const voice = process.env.GEMINI_TTS_VOICE || "Charon";
  const models = process.env.GEMINI_TTS_MODEL
    ? [process.env.GEMINI_TTS_MODEL]
    : ["gemini-3.8-flash-tts", "gemini-3.1-flash-tts-preview", "gemini-2.5-flash-preview-tts"];
  const id = `gm|${voice}|${models[0]}|${text}`;
  if (cache.has(id)) return { audio: cache.get(id), type: "audio/wav" };

  const errors = [];
  for (const model of models) {
    const url = `${GEMINI_BASE()}/v1beta/models/${model}:generateContent`;
    // Newer models take the style separately; older ones use the classic voice config with the style in the prompt.
    const bodies = [
      {
        contents: [{ role: "user", parts: [{ text, speech_metadata: { style: STYLE } }] }],
        generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { voice } } },
      },
      {
        contents: [{ role: "user", parts: [{ text: `Say this in a ${STYLE.toLowerCase()} voice:\n${text}` }] }],
        generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
      },
    ];
    for (const b of bodies) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(b),
      });
      if (res.status === 404) {
        errors.push(`${model}: not available`);
        break; // try the next model
      }
      if (!res.ok) {
        errors.push(`${model} ${res.status}: ${await errorText(res)}`);
        if (res.status === 400) continue; // maybe the other request shape works
        break;
      }
      const data = await res.json();
      const part = data?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
      if (!part) {
        errors.push(`${model}: no audio returned`);
        break;
      }
      const bytes = Buffer.from(part.inlineData.data, "base64");
      const mime = part.inlineData.mimeType || "";
      const wav = /wav/i.test(mime) || bytes.subarray(0, 4).toString() === "RIFF" ? bytes : pcmToWav(bytes, rateOf(mime));
      const buf = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength);
      remember(id, buf);
      return { audio: buf, type: "audio/wav" };
    }
  }
  return { reason: `Gemini voice: ${errors.join(" | ").slice(0, 300)}` };
}

// ---------- helpers ----------
function rateOf(mime) {
  return Number(/rate=(\d+)/.exec(mime)?.[1]) || 24000;
}

/** Wrap raw 16-bit mono PCM in a WAV header so browsers can play it. */
function pcmToWav(pcm, rate = 24000) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

async function errorText(res) {
  const raw = await res.text().catch(() => "");
  try {
    const j = JSON.parse(raw);
    return String(j?.detail?.message || j?.detail?.status || j?.error?.message || j?.message || raw).slice(0, 160);
  } catch {
    return raw.slice(0, 160);
  }
}

function remember(id, buf) {
  cache.set(id, buf);
  if (cache.size > 30) cache.delete(cache.keys().next().value);
}

function send(buf, type) {
  return new Response(buf, { headers: { "Content-Type": type, "Cache-Control": "no-store" } });
}

function fallback(reasons) {
  const reason = reasons.join(" / ");
  console.warn("[voice] using the built-in voice:", reason);
  return new Response(null, { status: 204, headers: { "X-Voice-Error": reason.replace(/[^\x20-\x7E]/g, " ").slice(0, 400) } });
}
