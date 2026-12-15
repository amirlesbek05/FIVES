"use client";

// Today: your study to-dos and what's due soon, across all classes.
// (Phase 3 turns this into the full "catch-up on open" dashboard.)

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import HoloSphere from "./components/HoloSphere";
import { useRimaBusy } from "./components/busy";
import { speak, voiceEnabled } from "./components/speech";
import { Icon } from "./components/Nav";
import {
  TYPE_LABELS,
  typeClass,
  formatDue,
  relativeDay,
  daysUntil,
} from "./components/format";

export default function Today() {
  const working = useRimaBusy();
  const [items, setItems] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [error, setError] = useState("");
  const [greeting, setGreeting] = useState("Hello");
  const [name, setName] = useState("");
  const [planning, setPlanning] = useState(false);
  const [note, setNote] = useState("");
  const [reload, setReload] = useState(0);

  // On open: pull new exams/deadlines from your calendar, re-plan if needed, and pick up what you ticked off in Notion.
  const [catchup, setCatchup] = useState("");
  const [brief, setBrief] = useState(null); // {text, status: loading|blocked|speaking|done, progress}
  const voice = useRef(null);
  useEffect(() => {
    fetch("/api/settings")
      .then((r) => r.json())
      .then(
        (d) => d.ok && setName((d.settings.full_name || "").split(/\s+/)[0]),
      )
      .catch(() => null);
  }, []);
  const ranCatchup = useRef(false);
  useEffect(() => {
    if (ranCatchup.current) return; // React may mount the page twice in development
    ranCatchup.current = true;
    fetch("/api/catchup", { method: "POST" })
      .then((r) => r.json())
      .then((d) => {
        if (!d.ok) return;
        const n = (d.calendar?.added || 0) + (d.calendar?.updated || 0);
        if (n > 0) {
          setCatchup(
            `Found ${d.calendar.added ? `${d.calendar.added} new` : ""}${d.calendar.added && d.calendar.updated ? " and " : ""}${
              d.calendar.updated ? `${d.calendar.updated} updated` : ""
            } exam/deadline${n > 1 ? "s" : ""} on your calendar and re-planned your to-dos.`,
          );
        }
        if (n > 0 || d.pulled > 0) setReload((x) => x + 1);
        return d.calendar;
      })
      .catch(() => null)
      .then((calendar) => {
        // speak the briefing once a day, the first time FIVES is opened
        let last = null;
        try {
          last = localStorage.getItem("rima-briefed-on");
        } catch {
          /* storage unavailable */
        }
        if (last !== new Date().toDateString() && voiceEnabled()) briefMe(calendar); // (skipped when you turned voice off)
      });
    return () => voice.current?.stop();
  }, []);

  async function briefMe(calendar) {
    voice.current?.stop();
    setBrief({ text: "", status: "loading", progress: 0 });
    const q = new URLSearchParams({ added: calendar?.added || 0, updated: calendar?.updated || 0 });
    const d = await fetch(`/api/briefing?${q}`)
      .then((r) => r.json())
      .catch(() => null);
    if (!d?.ok) return setBrief({ text: "", status: "error", progress: 0, note: d?.error || "Couldn't build the briefing" });
    setBrief({ text: d.text, status: "loading", progress: 0 });
    voice.current = speak(d.text, {
      quality: true,
      onBlocked: () => setBrief((b) => b && { ...b, status: "blocked" }),
      onStart: () => {
        setBrief((b) => b && { ...b, status: "speaking" });
        try {
          localStorage.setItem("rima-briefed-on", new Date().toDateString());
        } catch {
          /* ignore */
        }
      },
      onProgress: (p) => setBrief((b) => b && { ...b, progress: p }),
      onFallback: (why) => setBrief((b) => b && { ...b, note: why }),
      onEnd: () => setBrief((b) => b && { ...b, status: "done", progress: 1 }),
    });
  }

  useEffect(() => {
    fetch("/api/courses")
      .then((r) => r.json())
      .then((data) => {
        const h = new Date().getHours();
        setGreeting(
          h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening",
        );
        if (!data.ok) throw new Error(data.error);
        const all = data.courses.flatMap((c) =>
          c.assignments.map((a) => ({ ...a, course: c.code || c.name })),
        );
        setItems(
          all
            .filter(
              (a) =>
                a.due_at && daysUntil(a.due_at) >= 0 && a.status !== "done",
            )
            .sort((a, b) => a.due_at.localeCompare(b.due_at)),
        );
      })
      .catch((e) => {
        setError(e.message);
        setItems([]);
      });
    fetch("/api/sessions?days=7")
      .then((r) => r.json())
      .then((d) => d.ok && setSessions(d.sessions));
  }, [reload]);

  async function plan() {
    setPlanning(true);
    setNote("");
    const d = await fetch("/api/plan", { method: "POST" }).then((r) =>
      r.json(),
    );
    setPlanning(false);
    if (!d.ok) return setError(d.error);
    const synced = d.sync?.results
      ?.filter((s) => !s.error && s.mode !== "busy" && s.sent > 0)
      .map(
        (s) =>
          `${s.provider === "google" ? "Google Calendar" : "Notion"} (${s.sent} sent)`,
      );
    const failed = d.sync?.results?.filter((s) => s.error) || [];
    if (failed.length)
      setError(
        failed
          .map(
            (s) =>
              `${s.provider === "google" ? "Google Calendar" : s.provider} sync failed: ${s.error}`,
          )
          .join(" · "),
      );
    setNote(
      `Suggested ${d.planned} study time${d.planned === 1 ? "" : "s"} around your schedule${synced?.length ? `; updated ${synced.join(" + ")}` : ""}.` +
        (d.unplaced?.length
          ? ` ${d.unplaced.length} item${d.unplaced.length === 1 ? "" : "s"} didn't fully fit — see Settings → Re-plan for details.`
          : ""),
    );
    setReload((n) => n + 1);
  }

  async function markDone(id) {
    setItems((list) => list.filter((a) => a.id !== id)); // feels instant
    await fetch(`/api/assignments/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "done" }),
    });
    setReload((n) => n + 1);
  }

  async function toggleSession(s) {
    const ids = new Set(s.blocks.map((b) => b.id));
    setSessions((list) =>
      list.map((x) => (ids.has(x.id) ? { ...x, done: !s.done } : x)),
    );
    await fetch("/api/sessions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: s.id, done: !s.done }),
    });
  }

  const week = items?.filter((a) => daysUntil(a.due_at) <= 7) || [];
  const later = items?.filter((a) => daysUntil(a.due_at) > 7).slice(0, 8) || [];
  // One to-do per assignment per day (same as in Notion).
  const todos = [];
  for (const s of sessions) {
    const day = new Date(s.starts_at).toDateString();
    const t = todos.find(
      (x) => x.assignment_id === s.assignment_id && x.day === day,
    );
    if (t) {
      t.blocks.push(s);
      t.done = t.done && s.done;
    } else todos.push({ ...s, day, blocks: [s] });
  }
  for (const t of todos) {
    const verb =
      t.assignments?.type === "exam" || t.assignments?.type === "quiz"
        ? "Study for"
        : "Work on";
    const mins = t.blocks.reduce(
      (m, b) => m + (new Date(b.ends_at) - new Date(b.starts_at)) / 60_000,
      0,
    );
    t.goal = `${verb} ${t.assignments?.title || "assignment"}`;
    t.hours = Math.round((mins / 60) * 2) / 2;
    t.ends_at = t.blocks[t.blocks.length - 1].ends_at;
  }
  const upcoming = todos.filter((s) => daysUntil(s.starts_at) >= 0).slice(0, 8);
  const days = [];
  for (const t of upcoming) {
    const label = dayLabel(t.starts_at);
    const g = days.find((d) => d.label === label);
    if (g) g.items.push(t);
    else days.push({ label, items: [t] });
  }
  const openTodos = upcoming.filter((t) => !t.done).length;
  const nextExam = items?.find((a) => a.type === "exam");
  const firstOpen = upcoming.find((t) => !t.done)?.id;

  return (
    <main className="flex w-full flex-1 flex-col xl:flex-row">
      {/* main column */}
      <div className="fade-in mx-auto w-full max-w-3xl min-w-0 flex-1 px-10 pt-8 pb-12">
        <header className="mb-8 flex items-center justify-between gap-6">
          <div>
            <h1 className="text-[26px] font-semibold tracking-tight text-zinc-100">
              {greeting}
              {name ? `, ${name}` : ""}.
            </h1>
            <p className="mt-1.5 text-lg text-zinc-400">
              {items === null
                ? "Checking what's coming up…"
                : week.length === 0
                  ? "Nothing due in the next 7 days."
                  : `${week.length} thing${week.length === 1 ? "" : "s"} due in the next 7 days.`}
            </p>
            <button
              onClick={() => briefMe()}
              className="mt-4 inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-950 px-3.5 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-900"
            >
              <Icon name="volume" size={13} />
              {brief?.status === "speaking" ? "Speaking…" : brief?.status === "loading" ? "Preparing…" : "Play briefing"}
            </button>
          </div>
          <button
            onClick={() => briefMe()}
            title="Hear today's briefing"
            className="-my-6 hidden shrink-0 cursor-pointer sm:block"
          >
            <HoloSphere
              size={120}
              state={brief?.status === "speaking" ? "speaking" : working || brief?.status === "loading" ? "thinking" : "idle"}
            />
          </button>
        </header>

        {brief?.status === "error" && (
          <div className="mb-8 rounded-2xl border border-red-900 bg-red-950/40 px-5 py-3 text-sm text-red-300">Briefing failed: {brief.note}</div>
        )}
        {brief && brief.text && (
          <div className="fade-in mb-8 flex items-start gap-4 rounded-2xl bg-zinc-900 px-5 py-4">
            <Icon name="volume" size={18} className={`mt-1 ${brief.status === "speaking" ? "text-teal-300" : "text-teal-400/70"}`} />
            <p className="flex-1 text-[15px] leading-relaxed">
              <Karaoke text={brief.text} progress={brief.status === "done" ? 1 : brief.progress} />
              {brief.note && <span className="mt-2 block text-xs text-zinc-500">Mac voice used because: {brief.note}</span>}
            </p>
            {brief.status === "blocked" ? (
              <span className="shrink-0 rounded-full bg-teal-500 px-3 py-1 text-xs font-medium text-zinc-950">Click anywhere to hear it</span>
            ) : brief.status === "done" ? (
              <button onClick={() => briefMe()} className="shrink-0 text-xs text-zinc-500 hover:text-teal-300">
                Replay
              </button>
            ) : (
              <button
                onClick={() => {
                  voice.current?.stop();
                  setBrief((b) => ({ ...b, status: "done" }));
                }}
                className="shrink-0 text-xs text-zinc-500 hover:text-zinc-200"
              >
                Stop
              </button>
            )}
          </div>
        )}

        {items?.length > 0 && (
          <div className="mb-10 grid grid-cols-3 gap-3">
            <Stat
              label="Due this week"
              value={week.length}
              accent={week.length > 0}
            />
            <Stat label="Study to-dos" value={openTodos} />
            <Stat
              label="Next exam"
              value={
                nextExam ? relativeDay(nextExam.due_at).replace("in ", "") : "—"
              }
              sub={nextExam?.course}
            />
          </div>
        )}

        {catchup && <Notice tone="amber">{catchup}</Notice>}
        {note && <Notice tone="green">{note}</Notice>}
        {error && (
          <Notice tone="red">
            {error}{" "}
            <Link href="/setup" className="underline">
              Open system check
            </Link>
          </Notice>
        )}

        {items?.length === 0 && !error && (
          <div className="rounded-2xl border border-dashed border-zinc-800 p-12 text-center">
            <p className="text-zinc-400">
              Add a syllabus and FIVES will build your plan from it.
            </p>
            <Link
              href="/syllabus"
              className="mt-5 inline-block rounded-full bg-teal-500 px-5 py-2.5 text-sm font-medium text-zinc-950 hover:bg-teal-400"
            >
              Add a syllabus
            </Link>
          </div>
        )}

        {week.length > 0 && (
          <List title="Due this week" items={week} onDone={markDone} />
        )}
        {later.length > 0 && (
          <List title="Coming up" items={later} onDone={markDone} muted />
        )}
      </div>

      {/* right panel */}
      <aside className="w-full border-t border-zinc-800 bg-zinc-950 px-7 py-7 xl:w-[330px] xl:shrink-0 xl:border-t-0 xl:border-l">
        <div className="mb-6 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-medium text-zinc-100">
              Study schedule
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500">Next 7 days</p>
          </div>
          {items?.length > 0 && (
            <button
              onClick={plan}
              disabled={planning}
              className="rounded-lg border border-teal-900 bg-teal-950 px-3 py-1.5 text-xs font-medium text-teal-300 hover:bg-[#3a2410] disabled:opacity-60"
            >
              {planning
                ? "Planning…"
                : sessions.length
                  ? "Re-plan"
                  : "Plan study times"}
            </button>
          )}
        </div>

        {days.length === 0 ? (
          <p className="text-sm text-zinc-500">No study to-dos yet.</p>
        ) : (
          <div className="space-y-6">
            {days.map((d) => (
              <div key={d.label}>
                <p className="mb-3 text-[13px] font-semibold text-zinc-500">
                  {d.label}
                </p>
                <ul className="space-y-4">
                  {d.items.map((s) => (
                    <li
                      key={s.id}
                      className={`flex gap-3 ${s.done ? "opacity-45" : ""}`}
                    >
                      <span className="w-[58px] shrink-0 pt-0.5 text-xs text-zinc-500 tabular-nums">
                        {clock(s.starts_at)}
                      </span>
                      <span
                        className={`w-0.5 shrink-0 self-stretch rounded-full ${s.id === firstOpen ? "bg-teal-500 " : "bg-zinc-700"}`}
                      />
                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm leading-snug ${s.id === firstOpen ? "text-teal-300" : "text-zinc-100"} ${s.done ? "line-through" : ""}`}
                        >
                          {s.goal}
                        </p>
                        <p className="mt-0.5 text-xs text-zinc-500">
                          {s.assignments?.courses?.code ||
                            s.assignments?.courses?.name}{" "}
                          · {s.hours} h
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={s.done}
                        onChange={() => toggleSession(s)}
                        title="Done"
                        className="mt-0.5"
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </aside>
    </main>
  );
}

function dayLabel(iso) {
  const n = daysUntil(iso);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  return new Date(iso).toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}

function clock(iso) {
  return new Date(iso).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}

function Stat({ label, value, sub, accent }) {
  return (
    <div className="rounded-2xl bg-zinc-900 px-4 py-4">
      <p className="text-[13px] font-medium text-zinc-500">
        {label}
      </p>
      <p
        className={`mt-2 text-2xl font-medium tabular-nums text-zinc-100`}
      >
        {value}
      </p>
      {sub && <p className="mt-0.5 truncate text-xs text-zinc-500">{sub}</p>}
    </div>
  );
}

function Notice({ tone, children }) {
  const cls = {
    amber: "border-teal-900 bg-teal-950 text-teal-300",
    green: "border-emerald-900 bg-emerald-950/40 text-emerald-300",
    red: "border-red-900 bg-red-950/40 text-red-300",
  }[tone];
  return (
    <div className={`mb-6 rounded-xl border px-4 py-3 text-sm ${cls}`}>
      {children}
    </div>
  );
}

function timeRange(a, b) {
  const f = (x) =>
    new Date(x).toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
    });
  return `${f(a)}–${f(b)}`;
}

function List({ title, items, muted, onDone }) {
  return (
    <section className="mb-8">
      <h2 className="mb-3 text-[13px] font-semibold text-zinc-500">
        {title}
      </h2>
      <ul className="space-y-2">
        {items.map((a) => (
          <li
            key={a.id}
            className={`flex items-center gap-4 rounded-2xl border border-zinc-800 bg-zinc-950 px-4 py-3.5 hover:border-zinc-700 ${muted ? "opacity-75" : ""}`}
          >
            <input
              type="checkbox"
              onChange={() => onDone(a.id)}
              title="Mark done"
            />
            <span
              className={`w-24 shrink-0 rounded-full px-2 py-0.5 text-center text-xs ${typeClass(a.type)}`}
            >
              {TYPE_LABELS[a.type] || a.type}
            </span>
            <div className="flex-1">
              <p className="text-sm font-medium">{a.title}</p>
              <p className="text-xs text-zinc-500">{a.course}</p>
            </div>
            <div className="text-right">
              <p className="text-sm text-zinc-300">{formatDue(a.due_at)}</p>
              <p
                className={`text-xs ${daysUntil(a.due_at) <= 2 ? "text-teal-300" : "text-zinc-500"}`}
              >
                {relativeDay(a.due_at)}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Words light up as FIVES says them.
function Karaoke({ text, progress }) {
  const words = text.split(" ");
  const lit = progress > 0 ? Math.ceil(words.length * Math.min(1, progress + 0.02)) : 0;
  return words.map((w, i) => (
    <span key={i} className={`transition-colors duration-300 ${i < lit ? "text-zinc-100" : "text-zinc-600"}`}>
      {w}{" "}
    </span>
  ));
}
