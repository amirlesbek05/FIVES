"use client";

// Settings: study preferences, connections (Google Calendar, Notion), plan & sync.

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { speak } from "../components/speech";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const TIMEZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Europe/London",
  "Asia/Almaty",
  "Asia/Tokyo",
];

export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <Settings />
    </Suspense>
  );
}

function Settings() {
  const params = useSearchParams();
  const [settings, setSettings] = useState(null);
  const [conns, setConns] = useState(null);
  const [googleReady, setGoogleReady] = useState(true);
  const [banner, setBanner] = useState(() =>
    params.get("connected") === "google"
      ? { ok: true, text: "Google Calendar connected. FIVES created a \"FIVES\" calendar and synced your deadlines." }
      : params.get("connected") === "google-busy"
        ? { ok: true, text: "Google Calendar connected (busy times only). FIVES will plan around your classes and add nothing to Google." }
      : params.get("error")
        ? { ok: false, text: params.get("error") }
        : null
  );
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => r.json())
      .then((d) => (d.ok ? setSettings(d.settings) : setBanner({ ok: false, text: d.error })));
    fetch("/api/connections")
      .then((r) => r.json())
      .then((d) => {
        if (!d.ok) return setBanner({ ok: false, text: d.error });
        setConns(d.connections);
        setGoogleReady(d.google_ready);
      });
  }, [reload]);

  const google = conns?.find((c) => c.provider === "google");
  const notion = conns?.find((c) => c.provider === "notion");

  async function save() {
    setSaving(true);
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ settings }),
    });
    const d = await res.json();
    setSaving(false);
    setBanner(d.ok ? { ok: true, text: "Settings saved. Re-plan to apply them to your study to-dos." } : { ok: false, text: d.error });
    if (d.ok) setSettings(d.settings);
  }

  async function run(kind) {
    setBusy(kind);
    setResult(null);
    const url = kind === "plan" ? "/api/plan" : kind === "force" ? "/api/sync?force=1" : "/api/sync";
    const res = await fetch(url, { method: "POST" });
    const d = await res.json();
    setBusy("");
    if (!d.ok) return setBanner({ ok: false, text: d.error });
    setResult({ kind, ...d });
  }

  async function disconnect(provider) {
    if (!confirm(`Disconnect ${provider === "google" ? "Google Calendar" : "Notion"}? Items already there stay where they are.`)) return;
    await fetch(`/api/connections?provider=${provider}`, { method: "DELETE" });
    setReload((n) => n + 1);
  }

  async function toggleBlocks(provider, value) {
    await patchConnection({ provider, include_work_blocks: value });
  }

  async function setGoogleMode(mode) {
    setBusy("mode");
    await patchConnection({ provider: "google", mode });
    setBusy("");
  }

  async function patchConnection(body) {
    const d = await fetch("/api/connections", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) => r.json());
    if (!d.ok) setBanner({ ok: false, text: d.error });
    setReload((n) => n + 1);
  }

  const set = (k, v) => setSettings((s) => ({ ...s, [k]: v }));

  return (
    <main className="mx-auto w-full max-w-3xl px-10 pt-8 pb-12">
      <header className="mb-8">
        
        <p className="mt-2 text-zinc-400">Where FIVES sends your plan, and how it plans your time.</p>
      </header>

      {banner && (
        <div
          className={`mb-6 rounded-xl border px-4 py-3 text-sm ${
            banner.ok ? "border-emerald-900 bg-emerald-950/40 text-emerald-300" : "border-red-900 bg-red-950/40 text-red-300"
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* ---------- CONNECTIONS ---------- */}
      <Section title="Connections" subtitle="Connect one, both, or neither. FIVES only adds its own items; it never edits your other events or pages.">
        <Card
          title="Google Calendar"
          note="Assignments appear as all-day items on a separate calendar (also visible in Notion Calendar). FIVES also reads when you’re busy so study suggestions avoid your classes."
          connected={google ? `Connected as ${google.account || "your Google account"}` : null}
        >
          {google ? (
            <div className="space-y-3">
              <div className="flex flex-col gap-2 text-sm">
                <label className="flex items-start gap-2">
                  <input type="radio" name="gmode" checked={google.mode === "busy"} disabled={busy === "mode"} onChange={() => setGoogleMode("busy")} className="mt-1" />
                  <span>
                    <span className="text-zinc-200">Only check when I&apos;m busy</span>
                    <span className="block text-xs text-zinc-500">FIVES plans around your classes and adds nothing to Google.</span>
                  </span>
                </label>
                <label className="flex items-start gap-2">
                  <input type="radio" name="gmode" checked={google.mode !== "busy"} disabled={busy === "mode"} onChange={() => setGoogleMode("full")} className="mt-1" />
                  <span>
                    <span className="text-zinc-200">Also add my plan to a “FIVES” calendar</span>
                    <span className="block text-xs text-zinc-500">Deadlines (red) and FIVES’s daily to-dos (teal) as all-day items.</span>
                  </span>
                </label>
              </div>
              {!google.can_read_events && (
                <p className="text-xs text-amber-300">
                  To pick up exams from your calendar automatically, FIVES needs read-only access to your events: Disconnect, then connect again.
                </p>
              )}
              {google.mode === "busy" ? (
                <div className="flex justify-end">
                  <button onClick={() => disconnect("google")} className="text-sm text-zinc-500 hover:text-red-400">Disconnect</button>
                </div>
              ) : (
                <ConnectedControls conn={google} onToggle={(v) => toggleBlocks("google", v)} onDisconnect={() => disconnect("google")} />
              )}
            </div>
          ) : googleReady ? (
            <div className="flex flex-wrap items-center gap-3">
              <a href="/api/connections/google/start?mode=busy" className="inline-block rounded-full bg-teal-500 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-teal-400">
                Connect (busy times only)
              </a>
              <a href="/api/connections/google/start?mode=full" className="inline-block rounded-xl border border-zinc-700 px-4 py-2 text-sm hover:border-zinc-500">
                Connect + add my plan to Google
              </a>
            </div>
          ) : (
            <p className="text-sm text-amber-300">
              Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env.local, then refresh this page.
            </p>
          )}
        </Card>

        <Card
          title="Notion"
          note="Deadlines and FIVES’s daily to-dos as checkable items in your own databases. Tick them off in Notion or Notion Calendar and FIVES sees it."
          connected={notion ? "Connected" : null}
        >
          {notion ? (
            <div className="space-y-3">
              <p className="text-sm text-zinc-300">
                Deadlines → <b>{notion.deadlines_name || notion.account}</b>
                {notion.todos_name && (
                  <>
                    {" "}· To-dos → <b>{notion.todos_name}</b>
                  </>
                )}
              </p>
              <ConnectedControls
                conn={notion}
                label={notion.todos_name ? "Also add FIVES’s daily to-dos" : "Also add FIVES’s daily to-dos (into the same database)"}
                onToggle={(v) => toggleBlocks("notion", v)}
                onDisconnect={() => disconnect("notion")}
              />
            </div>
          ) : (
            <NotionForm onDone={(msg) => { setBanner({ ok: true, text: msg }); setReload((n) => n + 1); }} onError={(e) => setBanner({ ok: false, text: e })} />
          )}
        </Card>
      </Section>

      {/* ---------- PLAN & SYNC ---------- */}
      <Section title="Plan & sync" subtitle="FIVES plans study to-dos before each deadline, inside your study hours and around your calendar.">
        <div className="flex flex-wrap gap-3">
          <button onClick={() => run("plan")} disabled={!!busy} className="rounded-full bg-teal-500 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-teal-400 disabled:opacity-60">
            {busy === "plan" ? "Planning…" : "Re-plan my study to-dos"}
          </button>
          <button onClick={() => run("sync")} disabled={!!busy || !conns?.length} className="rounded-xl border border-zinc-700 px-4 py-2 text-sm hover:border-zinc-500 disabled:opacity-40">
            {busy === "sync" ? "Syncing…" : "Sync now"}
          </button>
          <button
            onClick={() => confirm("Send every deadline and study to-do again? Use this if events are missing from your calendar.") && run("force")}
            disabled={!!busy || !conns?.length}
            className="px-2 text-sm text-zinc-400 hover:text-zinc-100 disabled:opacity-40"
          >
            {busy === "force" ? "Resending…" : "Resend everything"}
          </button>
        </div>
        {result && <Result r={result} />}
      </Section>

      {/* ---------- STUDY PREFERENCES ---------- */}
      <Section title="Voice" subtitle="FIVES speaks with your ElevenLabs voice if it's set up in .env.local, otherwise with a Mac voice.">
        <VoiceTest />
      </Section>

      <Section title="Study preferences" subtitle="The planner only puts study to-dos inside these limits.">
        {!settings ? (
          <p className="text-sm text-zinc-500">Loading…</p>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Field label="Study from">
                <input type="time" value={settings.study_start} onChange={(e) => set("study_start", e.target.value)} className={input} />
              </Field>
              <Field label="Until">
                <input type="time" value={settings.study_end} onChange={(e) => set("study_end", e.target.value)} className={input} />
              </Field>
              <Field label="Max hours / day">
                <input type="number" step="0.5" min="0.5" max="16" value={settings.max_hours_per_day} onChange={(e) => set("max_hours_per_day", Number(e.target.value))} className={input} />
              </Field>
              <Field label="Block length">
                <select value={settings.block_minutes} onChange={(e) => set("block_minutes", Number(e.target.value))} className={input}>
                  {[45, 60, 90, 120].map((m) => (
                    <option key={m} value={m}>{m} min</option>
                  ))}
                </select>
              </Field>
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Field label="Finish early by">
                <select value={settings.buffer_days} onChange={(e) => set("buffer_days", Number(e.target.value))} className={input}>
                  {[0, 1, 2, 3].map((d) => (
                    <option key={d} value={d}>{d === 0 ? "No buffer" : `${d} day${d > 1 ? "s" : ""}`}</option>
                  ))}
                </select>
              </Field>
              <Field label="Timezone" className="sm:col-span-3">
                <select value={settings.timezone} onChange={(e) => set("timezone", e.target.value)} className={input}>
                  {[...new Set([settings.timezone, ...TIMEZONES])].map((t) => (
                    <option key={t} value={t}>{t.replace("_", " ")}</option>
                  ))}
                </select>
              </Field>
            </div>

            <Field label="Days off (no studying)">
              <div className="flex flex-wrap gap-2">
                {DAYS.map((d, i) => {
                  const on = settings.days_off.includes(i);
                  return (
                    <button
                      key={d}
                      onClick={() => set("days_off", on ? settings.days_off.filter((x) => x !== i) : [...settings.days_off, i])}
                      className={`rounded-lg px-3 py-1.5 text-sm ${on ? "bg-zinc-200 text-zinc-900" : "border border-zinc-800 text-zinc-400 hover:text-zinc-100"}`}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
            </Field>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field label="Your name">
                <input value={settings.full_name || ""} onChange={(e) => set("full_name", e.target.value)} className={input} />
              </Field>
              <Field label="School">
                <input value={settings.school || ""} onChange={(e) => set("school", e.target.value)} className={input} />
              </Field>
              <Field label="Graduation date">
                <input type="date" value={settings.grad_date || ""} onChange={(e) => set("grad_date", e.target.value)} className={`${input} [color-scheme:dark]`} />
              </Field>
            </div>

            <button onClick={save} disabled={saving} className="rounded-full bg-teal-500 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-teal-400 disabled:opacity-60">
              {saving ? "Saving…" : "Save preferences"}
            </button>
          </div>
        )}
      </Section>
    </main>
  );
}

function Section({ title, subtitle, children }) {
  return (
    <section className="mb-10">
      <h2 className="text-lg font-semibold">{title}</h2>
      {subtitle && <p className="mt-1 mb-4 text-sm text-zinc-400">{subtitle}</p>}
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function Field({ label, children, className = "" }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-xs text-zinc-500">{label}</span>
      {children}
    </label>
  );
}

function Card({ title, note, connected, children }) {
  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-950 p-5">
      <div className="mb-3 flex items-start justify-between gap-4">
        <div>
          <p className="font-medium">{title}</p>
          <p className="text-sm text-zinc-400">{note}</p>
        </div>
        {connected && <span className="shrink-0 rounded-lg bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-300">{connected}</span>}
      </div>
      {children}
    </div>
  );
}

function ConnectedControls({ conn, onToggle, onDisconnect, label }) {
  return (
    <div className="flex items-center justify-between">
      <label className="flex items-center gap-2 text-sm text-zinc-300">
        <input type="checkbox" checked={conn.include_work_blocks} onChange={(e) => onToggle(e.target.checked)} className="accent-teal-500" />
        {label || "Also add FIVES’s daily to-dos (teal) next to deadlines (red)"}
      </label>
      <button onClick={onDisconnect} className="text-sm text-zinc-500 hover:text-red-400">
        Disconnect
      </button>
    </div>
  );
}

function NotionForm({ onDone, onError }) {
  const [token, setToken] = useState("");
  const [deadlines, setDeadlines] = useState("");
  const [todos, setTodos] = useState("");
  const [busy, setBusy] = useState(false);

  async function connect() {
    setBusy(true);
    const res = await fetch("/api/connections/notion", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, deadlines_link: deadlines, todos_link: todos }),
    });
    const d = await res.json();
    setBusy(false);
    if (!d.ok) return onError(d.error);
    onDone(`Notion connected. Deadlines → ${d.deadlines}${d.todos ? `, to-dos → ${d.todos}` : ""}.`);
  }

  return (
    <div className="space-y-3">
      <ol className="list-decimal space-y-1 pl-5 text-xs text-zinc-400">
        <li>notion.so/profile/integrations → New integration (API token) → copy the token.</li>
        <li>In the integration’s <b>Content access</b> tab, add the page that holds your databases.</li>
        <li>Open each database → ••• → Copy link, and paste below.</li>
      </ol>
      <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Integration token (ntn_…)" className={input} autoComplete="off" />
      <input value={deadlines} onChange={(e) => setDeadlines(e.target.value)} placeholder="Deadlines go to… (link to a database like “Assignments”, or a page)" className={input} />
      <input value={todos} onChange={(e) => setTodos(e.target.value)} placeholder="FIVES’s to-dos go to… (link to a database like “TO-DO LIST”, optional)" className={input} />
      <button onClick={connect} disabled={busy} className="rounded-full bg-teal-500 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-teal-400 disabled:opacity-60">
        {busy ? "Connecting…" : "Connect Notion"}
      </button>
    </div>
  );
}

function Result({ r }) {
  const syncResults = r.kind === "plan" ? r.sync?.results : r.results;
  return (
    <div className="mt-4 space-y-1 rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-sm">
      {r.kind === "plan" && (
        <>
          <p>
            Planned <b>{r.planned}</b> work block{r.planned === 1 ? "" : "s"}
            {r.used_calendar ? " around your Google Calendar." : "."}
          </p>
          {r.busyNote && <p className="text-amber-300">{r.busyNote}</p>}
          {r.unplaced?.map((u) => (
            <p key={u.id} className="text-amber-300">
              {u.title}: {u.reason}
            </p>
          ))}
        </>
      )}
      {syncResults?.length === 0 && <p className="text-zinc-500">Nothing connected, so nothing to sync.</p>}
      {syncResults?.map((s) => (
        <p key={s.provider} className={s.error ? "text-red-400" : "text-zinc-300"}>
          {s.provider === "google" ? "Google Calendar" : s.provider === "notion" ? "Notion" : s.provider}:{" "}
          {s.error
            ? s.error
            : s.mode === "busy"
              ? `busy times only${s.removed ? ` (removed ${s.removed} old events)` : ""}`
              : `${s.sent} sent, ${s.unchanged} unchanged, ${s.removed} removed${s.pulled ? `, ${s.pulled} checked off in Notion` : ""}${s.cleaned ? `, ${s.cleaned} duplicates removed` : ""}`}
        </p>
      ))}
    </div>
  );
}

const input = "w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-500 focus:border-zinc-600";

function VoiceTest() {
  const [state, setState] = useState(null); // {ok, text}
  function run() {
    setState({ text: "Testing…" });
    let fellBack = false;
    speak("Hello. This is Fives. Your voice is working.", {
      quality: true,
      onFallback: (why) => {
        fellBack = true;
        setState({ ok: false, text: `Using the Mac voice. Reason: ${why}` });
      },
      onBlocked: () => setState({ text: "Click anywhere on the page to let the browser play sound." }),
      onStart: () => !fellBack && setState({ ok: true, text: "FIVES's AI voice is working." }),
    });
  }
  return (
    <div className="flex flex-wrap items-center gap-4">
      <button onClick={run} className="rounded-full bg-teal-500 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-teal-400">
        Test voice
      </button>
      {state && <p className={`text-sm ${state.ok ? "text-emerald-300" : state.ok === false ? "text-amber-300" : "text-zinc-400"}`}>{state.text}</p>}
    </div>
  );
}
