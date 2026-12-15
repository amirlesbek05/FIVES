// POST /api/evals/run {mode: "test"|"improve", rounds} → streams progress (one JSON object per line).
// DELETE /api/evals/run → stop the current run.

import { runEval } from "@/lib/evals/run";
import { improve } from "@/lib/evals/improve";

const lab = (globalThis.__rimaLab ??= { running: false, controller: null });

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  if (lab.running) return Response.json({ ok: false, error: "A test run is already going." }, { status: 409 });
  const mode = body.mode === "improve" ? "improve" : "test";
  const rounds = Math.min(5, Math.max(1, Number(body.rounds) || 2));

  lab.running = true;
  lab.controller = new AbortController();
  const signal = lab.controller.signal;
  const enc = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (e) => {
        try {
          controller.enqueue(enc.encode(JSON.stringify(e) + "\n"));
        } catch {
          /* the page was closed; keep running */
        }
      };
      try {
        if (mode === "improve") await improve({ rounds, onEvent: send, signal });
        else await runEval({ label: "Test run", onEvent: send, signal });
        send({ type: "finished" });
      } catch (err) {
        send({ type: "error", text: err.message });
      } finally {
        lab.running = false;
        lab.controller = null;
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function DELETE() {
  lab.controller?.abort();
  return Response.json({ ok: true });
}
