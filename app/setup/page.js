"use client";

// FIVES system check: are the AI and the database connected?

import { useEffect, useState } from "react";

export default function Setup() {
  const [health, setHealth] = useState(null);
  const [question, setQuestion] = useState("");
  const [aiResult, setAiResult] = useState(null);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then(setHealth)
      .catch((e) => setHealth({ error: e.message }));
  }, []);

  async function testAI() {
    setAsking(true);
    setAiResult(null);
    try {
      const res = await fetch("/api/ai-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
      });
      setAiResult(await res.json());
    } catch (e) {
      setAiResult({ ok: false, error: e.message });
    } finally {
      setAsking(false);
    }
  }

  const aiKeySet = health?.ai && (health.ai[health.ai.provider] ?? false);

  return (
    <main className="mx-auto w-full max-w-2xl px-10 pt-8 pb-12">
      <header className="mb-10">
        <p className="text-sm uppercase tracking-[0.3em] text-teal-400">FIVES</p>
        
        <p className="mt-2 text-zinc-400">
          Makes sure the AI and the database are connected. Come here if something isn&apos;t working.
        </p>
      </header>

      <section className="space-y-3">
        <StatusRow
          label="AI key"
          loading={!health}
          ok={aiKeySet}
          detail={
            health?.ai
              ? aiKeySet
                ? `${health.ai.provider} · ${health.ai.model}${health.ai.groq && health.ai.provider !== "groq" ? " · Groq backup ready" : ""}`
                : `No key for "${health.ai.provider}" in .env.local yet`
              : ""
          }
        />
        <StatusRow label="Database" loading={!health} ok={health?.db?.ok} detail={health?.db?.message} />
      </section>

      <section className="mt-10 rounded-2xl border border-zinc-800 bg-zinc-950 p-5">
        <h2 className="font-medium">Test the AI</h2>
        <p className="mt-1 text-sm text-zinc-400">
          Leave it empty to run a sample syllabus line, or paste a few lines from a real syllabus.
        </p>
        <textarea
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          rows={4}
          placeholder="e.g. Quiz 2 on Feb 20 (5%). Group presentation April 15, 20% of grade."
          className="mt-3 w-full rounded-xl border border-zinc-800 bg-zinc-950 p-3 text-sm outline-none focus:border-zinc-600"
        />
        <button
          onClick={testAI}
          disabled={asking}
          className="mt-3 rounded-full bg-teal-500 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-teal-400 disabled:opacity-50"
        >
          {asking ? "Thinking…" : "Run test"}
        </button>

        {aiResult && (
          <div className="mt-4 text-sm">
            {aiResult.ok ? (
              <>
                <p className="text-zinc-300">{aiResult.data?.reply}</p>
                {aiResult.data?.items?.length > 0 && (
                  <ul className="mt-3 space-y-2">
                    {aiResult.data.items.map((it, i) => (
                      <li key={i} className="rounded-lg border border-zinc-800 px-3 py-2">
                        <span className="font-medium">{it.title}</span>
                        <span className="text-zinc-400">
                          {" "}· {it.type}
                          {it.date ? ` · ${it.date}` : ""}
                          {it.weight != null ? ` · ${it.weight}%` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-3 text-xs text-zinc-500">
                  Answered by {aiResult.provider} · {aiResult.model}
                </p>
              </>
            ) : (
              <p className="text-red-400">{aiResult.error}</p>
            )}
          </div>
        )}
      </section>
    </main>
  );
}

function StatusRow({ label, ok, loading, detail }) {
  const dot = loading ? "bg-zinc-600 animate-pulse" : ok ? "bg-emerald-400" : "bg-red-400";
  return (
    <div className="flex items-start gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3">
      <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${dot}`} />
      <div>
        <p className="font-medium">{label}</p>
        <p className="text-sm text-zinc-400">{loading ? "Checking…" : detail}</p>
      </div>
    </div>
  );
}
