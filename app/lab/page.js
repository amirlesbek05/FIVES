"use client";

// Test lab: FIVES answers real test questions in test mode, an AI grader scores them,
// and "Improve" lets FIVES rewrite its own instructions (kept only if the score goes up).

import { useEffect, useRef, useState } from "react";
import HoloSphere from "../components/HoloSphere";
import { Icon } from "../components/Nav";

export default function Lab() {
  const [state, setState] = useState(null);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(null); // "test" | "improve" | null
  const [rounds, setRounds] = useState(2);
  const [progress, setProgress] = useState(null); // {label, index, total, ask}
  const [live, setLive] = useState([]); // results streaming in for the current run
  const [log, setLog] = useState([]);
  const [open, setOpen] = useState(null);
  const [showInstr, setShowInstr] = useState(false);
  const [viewing, setViewing] = useState(null); // {version, text}
  const logEnd = useRef(null);

  function load() {
    return fetch("/api/evals")
      .then((r) => r.json())
      .then((d) => {
        if (!d.ok) throw new Error(d.error);
        setState(d);
      })
      .catch((e) => setError(e.message));
  }
  useEffect(() => {
    load();
  }, []);
  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: "nearest" });
  }, [log]);

  async function start(mode) {
    setError("");
    setLog([]);
    setLive([]);
    setOpen(null);
    setRunning(mode);
    try {
      const res = await fetch("/api/evals/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, rounds }),
      });
      if (!res.ok || !res.body) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || `Couldn't start (${res.status})`);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop();
        for (const line of lines) if (line.trim()) handle(JSON.parse(line));
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setRunning(null);
      setProgress(null);
      load();
    }
  }

  function handle(e) {
    if (e.type === "start") {
      setLive([]);
      setLog((l) => [...l, `Started: ${e.label} (${e.total} questions${e.skipped?.length ? `, ${e.skipped.length} skipped: not enough data` : ""})`]);
    } else if (e.type === "progress") setProgress(e);
    else if (e.type === "case") setLive((l) => [...l, e.result]);
    else if (e.type === "run-done") setLog((l) => [...l, `Finished: ${e.label}: ${e.run.score}/100 · ${e.run.passed} passed${e.run.errors ? ` · ${e.run.errors} errors` : ""}`]);
    else if (e.type === "log") setLog((l) => [...l, e.text]);
    else if (e.type === "error") setError(e.text);
    else if (e.type === "improve-done") {
      const s = e.summary;
      setLog((l) => [...l, s.accepted.length ? `Done. Kept ${s.accepted.length} improvement${s.accepted.length > 1 ? "s" : ""}; FIVES is on v${s.version} (${s.finalScore}/100).` : "Done. No version beat the current one, so nothing changed."]);
    }
  }

  async function stop() {
    await fetch("/api/evals/run", { method: "DELETE" });
    setLog((l) => [...l, "Stopping after the current question…"]);
  }

  async function restore(version) {
    const d = await fetch("/api/evals/restore", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version }) }).then((r) => r.json());
    if (!d.ok) return setError(d.error);
    setViewing(null);
    load();
  }

  async function view(version) {
    const d = await fetch(`/api/evals/restore?version=${version}`).then((r) => r.json());
    if (d.ok) setViewing({ version, text: d.text });
  }

  const latest = state?.latest;
  const results = running ? live : latest?.results || [];
  const groups = [...new Set(results.map((r) => r.group))];
  const versions = state?.versions?.versions || [];
  const current = state?.versions?.current || 1;
  const history = [...(state?.runs || [])].reverse().slice(-16);

  return (
    <main className="fade-in mx-auto w-full max-w-4xl px-10 pt-8 pb-16">
      <header className="mb-8">
        
        <p className="mt-2 max-w-2xl text-zinc-400">
          FIVES answers real questions about your data in test mode (nothing gets changed) and an AI grader scores every answer.{" "}
          <span className="text-zinc-300">Improve</span> lets FIVES rewrite its own instructions and keeps the new version only if the score goes up.
        </p>
      </header>

      {error && <div className="mb-6 rounded-xl border border-red-900 bg-red-950/40 px-4 py-3 text-sm text-red-300">{error}</div>}

      {/* score + actions */}
      <section className="mb-10 grid gap-3 md:grid-cols-[1.1fr_1fr]">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-950 p-6">
          <p className="text-[13px] font-semibold text-zinc-500">Score · instructions v{current}</p>
          <div className="mt-3 flex items-end gap-3">
            <span className="text-5xl font-medium tabular-nums text-teal-300">{latest ? latest.score : "—"}</span>
            <span className="pb-1.5 text-zinc-500">/ 100</span>
          </div>
          <p className="mt-2 text-sm text-zinc-400">
            {latest
              ? `${latest.passed} of ${latest.total - latest.errors} tests passed${latest.errors ? ` · ${latest.errors} couldn't run` : ""} · ${new Date(latest.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`
              : "No results for these instructions yet. Run the tests."}
          </p>
          {history.length > 1 && (
            <div className="mt-5 flex h-14 items-end gap-1.5" title="Past runs (amber = the version FIVES runs now)">
              {history.map((r) => (
                <div key={r.id} className="w-3.5" title={`${r.label}: ${r.score}`}>
                  <div className={`w-full rounded-sm ${r.live ? "bg-teal-500" : "bg-zinc-700"}`} style={{ height: `${Math.max(6, (r.score / 100) * 56)}px` }} />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-col justify-between gap-4 rounded-2xl border border-zinc-800 bg-zinc-950 p-6">
          {running ? (
            <div className="flex items-center gap-4">
              <HoloSphere size={60} state="thinking" className="-m-1" />
              <div className="min-w-0 flex-1">
                <p className="text-sm text-teal-300">{running === "improve" ? "Improving FIVES…" : "Running tests…"}</p>
                <p className="mt-0.5 truncate text-xs text-zinc-500">
                  {progress ? `${progress.label} · ${progress.index + 1}/${progress.total}: ${progress.ask}` : "Starting…"}
                </p>
                {progress && (
                  <div className="mt-2 h-1 overflow-hidden rounded-full bg-zinc-800">
                    <div className="h-full bg-teal-500 transition-all" style={{ width: `${((progress.index + 1) / progress.total) * 100}%` }} />
                  </div>
                )}
              </div>
            </div>
          ) : (
            <p className="text-sm text-zinc-400">
              A test run takes a few minutes. Each improve round is another full run, so it&apos;s slower and uses more of the free AI limit.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {running ? (
              <button onClick={stop} className="rounded-xl border border-zinc-700 px-4 py-2 text-sm text-zinc-300 hover:border-zinc-500">
                Stop
              </button>
            ) : (
              <>
                <button onClick={() => start("test")} className="rounded-xl border border-teal-900 bg-teal-950 px-4 py-2 text-sm font-medium text-teal-300 hover:bg-[#3a2410]">
                  Run tests
                </button>
                <button
                  onClick={() => start("improve")}
                  className="rounded-full bg-teal-500 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-teal-400"
                >
                  Improve FIVES
                </button>
                <select value={rounds} onChange={(e) => setRounds(Number(e.target.value))} className="rounded-xl border border-zinc-800 bg-zinc-950 px-2 py-2 text-sm text-zinc-300" title="Improve rounds">
                  {[1, 2, 3].map((n) => (
                    <option key={n} value={n}>
                      {n} round{n > 1 ? "s" : ""}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>
        </div>
      </section>

      {log.length > 0 && (
        <section className="mb-10 max-h-56 overflow-y-auto rounded-2xl border border-zinc-800/80 bg-zinc-950/60 p-4 font-mono text-xs leading-relaxed text-zinc-400">
          {log.map((l, i) => (
            <p key={i} className={l.startsWith("✓") ? "text-emerald-300" : l.startsWith("✗") ? "text-rose-300" : ""}>
              {l}
            </p>
          ))}
          <div ref={logEnd} />
        </section>
      )}

      {/* results */}
      {results.length > 0 && (
        <section className="mb-12">
          {groups.map((g) => (
            <div key={g} className="mb-6">
              <h2 className="mb-3 text-[13px] font-semibold text-zinc-500">{g}</h2>
              <ul className="space-y-2">
                {results
                  .filter((r) => r.group === g)
                  .map((r) => (
                    <li key={r.id} className="rounded-2xl border border-zinc-800 bg-zinc-950">
                      <button onClick={() => setOpen(open === r.id ? null : r.id)} className="flex w-full items-center gap-4 px-4 py-3.5 text-left">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${r.status === "pass" ? "bg-emerald-400" : r.status === "fail" ? "bg-rose-400" : "bg-zinc-500"}`}
                        />
                        <span className="min-w-0 flex-1 truncate text-sm text-zinc-100">{r.ask}</span>
                        <span className="shrink-0 text-xs tabular-nums text-zinc-500">{r.status === "error" ? "error" : `${r.points}/10`}</span>
                      </button>
                      {open === r.id && (
                        <div className="space-y-3 border-t border-zinc-800/70 px-4 py-4 text-sm">
                          {r.error ? (
                            <p className="text-zinc-400">Couldn&apos;t run: {r.error}</p>
                          ) : (
                            <>
                              <div>
                                <p className="mb-1 text-xs text-zinc-500">FIVES answered</p>
                                <p className="whitespace-pre-wrap text-zinc-200">{r.reply}</p>
                              </div>
                              {r.tools?.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                  {r.tools.map((t, i) => (
                                    <span key={i} className="rounded-full border border-zinc-800 px-2 py-0.5 font-mono text-[11px] text-zinc-400" title={JSON.stringify(t.args)}>
                                      {t.tool}
                                    </span>
                                  ))}
                                </div>
                              )}
                              <div>
                                <p className="mb-1 text-xs text-zinc-500">Grader</p>
                                <p className="text-zinc-300">{r.judge?.verdict}</p>
                                {[...(r.rule_problems || []), ...(r.judge?.problems || [])].map((p, i) => (
                                  <p key={i} className="mt-1 text-rose-300/90">· {p}</p>
                                ))}
                              </div>
                              <p className="text-xs text-zinc-500">Good answer: {r.expect}</p>
                            </>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      {/* versions */}
      <section className="mb-6">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-[13px] font-semibold text-zinc-500">FIVES&apos;s instructions</h2>
          <button onClick={() => setShowInstr(!showInstr)} className="text-xs text-zinc-500 hover:text-teal-300">
            {showInstr ? "Hide" : "Show"} current (v{current})
          </button>
        </div>
        {showInstr && state && (
          <pre className="mb-4 max-h-80 overflow-y-auto whitespace-pre-wrap rounded-2xl border border-zinc-800/80 bg-zinc-950/60 p-4 text-xs leading-relaxed text-zinc-300">
            {state.instructions}
          </pre>
        )}
        {versions.length === 0 ? (
          <p className="text-sm text-zinc-500">Only the original version so far. Improvements show up here, and any of them can be undone.</p>
        ) : (
          <ul className="space-y-2">
            {[...versions].reverse().map((v) => (
              <li key={v.version} className="flex items-center gap-4 rounded-2xl border border-zinc-800 bg-zinc-950 px-4 py-3">
                <span className={`w-9 shrink-0 text-sm font-medium ${v.version === current ? "text-teal-300" : "text-zinc-400"}`}>v{v.version}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-zinc-200" title={v.note}>
                    {v.note}
                  </p>
                  <p className="text-xs text-zinc-500">
                    {new Date(v.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                    {v.score != null ? ` · scored ${v.score}` : ""}
                    {v.baseScore != null ? ` (was ${v.baseScore})` : ""}
                  </p>
                </div>
                <button onClick={() => view(v.version)} className="text-xs text-zinc-500 hover:text-zinc-200">
                  View
                </button>
                {v.version === current ? (
                  <span className="rounded-full border border-teal-900 px-2 py-0.5 text-[11px] text-teal-300">Live</span>
                ) : (
                  <button disabled={Boolean(running)} onClick={() => restore(v.version)} className="text-xs text-teal-400 hover:text-teal-300 disabled:opacity-40">
                    Use this
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {viewing && (
          <div className="mt-3 rounded-2xl border border-zinc-800/80 bg-zinc-950/60 p-4">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-xs text-zinc-500">v{viewing.version}</p>
              <button onClick={() => setViewing(null)} className="text-zinc-500 hover:text-zinc-200">
                <Icon name="plus" size={14} className="rotate-45" />
              </button>
            </div>
            <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-zinc-300">{viewing.text}</pre>
          </div>
        )}
      </section>
    </main>
  );
}
