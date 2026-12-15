"use client";

// FIVES speaking up on its own. Every few minutes it asks the server whether there's something worth
// mentioning (an exam soon, a to-do starting, a deadline today, missed to-dos: see lib/nudges.js).
// If there is, a small card appears in the corner and FIVES says it out loud (when voice is on).
// Tapping an answer opens Ask FIVES with that request, so the agent does the work.
// Anything you answer or dismiss is remembered for a few days so it doesn't repeat.

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import HoloSphere from "./HoloSphere";
import { speak, isSpeaking, voiceEnabled } from "./speech";

const SEEN_KEY = "fives-nudges-seen"; // { id: time answered }
const CHECK_EVERY = 5 * 60_000;
const FIRST_CHECK = 8_000; // let the morning briefing go first
const QUIET = { from: 23, to: 8 }; // no talking late at night (the card still shows)

function readSeen() {
  try {
    const seen = JSON.parse(localStorage.getItem(SEEN_KEY) || "{}");
    const cutoff = Date.now() - 4 * 86_400_000;
    for (const [id, t] of Object.entries(seen)) if (t < cutoff) delete seen[id];
    return seen;
  } catch {
    return {};
  }
}
function markSeen(id) {
  try {
    const seen = readSeen();
    seen[id] = Date.now();
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    /* storage unavailable */
  }
}
const quietNow = () => {
  const h = new Date().getHours();
  return h >= QUIET.from || h < QUIET.to;
};

export default function Nudger() {
  const router = useRouter();
  const path = usePathname();
  const [nudge, setNudge] = useState(null);
  const [talking, setTalking] = useState(false);
  const voice = useRef(null);
  const current = useRef(null);
  const spoken = useRef(new Set());

  const check = useCallback(async () => {
    if (current.current || document.visibilityState !== "visible") return;
    const d = await fetch("/api/nudges")
      .then((r) => r.json())
      .catch(() => null);
    if (!d?.ok || current.current) return;
    const seen = readSeen();
    const next = d.nudges.find((n) => !seen[n.id]);
    if (next) {
      current.current = next;
      setNudge(next);
    }
  }, []);

  // check a little after opening, every few minutes, and whenever you come back to the tab
  useEffect(() => {
    const first = setTimeout(check, FIRST_CHECK);
    const every = setInterval(check, CHECK_EVERY);
    const onVisible = () => document.visibilityState === "visible" && check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(first);
      clearInterval(every);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [check]);

  // say it out loud once, when FIVES isn't already talking
  useEffect(() => {
    if (!nudge || spoken.current.has(nudge.id) || !voiceEnabled() || quietNow()) return;
    let tries = 0;
    const t = setInterval(() => {
      if (isSpeaking() && tries++ < 60) return; // wait up to ~1 minute for other speech to finish
      clearInterval(t);
      spoken.current.add(nudge.id);
      voice.current = speak(nudge.text, {
        onStart: () => setTalking(true),
        onEnd: () => setTalking(false),
      });
    }, 1000);
    return () => clearInterval(t);
  }, [nudge]);

  function close(action) {
    voice.current?.stop();
    setTalking(false);
    markSeen(nudge.id);
    current.current = null;
    setNudge(null);
    if (action?.prompt) router.push(`/ask?q=${encodeURIComponent(action.prompt)}`);
  }

  if (!nudge || path === "/setup") return null;

  return (
    <div className="fade-in fixed bottom-5 right-5 z-50 w-[360px] max-w-[calc(100vw-2.5rem)] rounded-2xl border border-zinc-800 bg-zinc-950/95 p-4 shadow-[0_20px_60px_-15px_rgba(0,0,0,0.8)] backdrop-blur">
      <div className="flex gap-3">
        <HoloSphere size={44} state={talking ? "speaking" : "idle"} className="-ml-1 -mt-1" />
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-zinc-500">FIVES</p>
          <p className="mt-1 text-[14px] leading-relaxed text-zinc-100">{nudge.text}</p>
        </div>
        <button onClick={() => close()} title="Not now" className="-mr-1 -mt-1 h-7 w-7 shrink-0 rounded-full text-lg leading-none text-zinc-500 hover:bg-zinc-900 hover:text-zinc-200">
          ×
        </button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 pl-[52px]">
        {nudge.actions.map((a, i) => (
          <button
            key={a.label}
            onClick={() => close(a)}
            className={`rounded-full px-3.5 py-1.5 text-[13px] font-medium ${
              i === 0 ? "bg-teal-500 text-zinc-950 hover:bg-teal-400" : "border border-zinc-700 text-zinc-200 hover:bg-zinc-900"
            }`}
          >
            {a.label}
          </button>
        ))}
        <button onClick={() => close()} className="rounded-full px-3 py-1.5 text-[13px] text-zinc-500 hover:text-zinc-300">
          Not now
        </button>
      </div>
    </div>
  );
}
