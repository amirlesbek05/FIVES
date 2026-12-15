// lib/evals/run.js
// FIVES's Test lab: ask FIVES every test question (in test mode, so nothing in your data changes),
// check which tools it used, and have an AI grader score each answer against your real data.
// SERVER ONLY.

import "server-only";
import { readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync, existsSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { askRima, knownFacts, loadInstructions } from "../agent/agent.js";
import { WRITE_TOOLS, makeContext } from "../agent/tools.js";
import { askAI } from "../ai.js";
import { localDate } from "../planner.js";

export const EVAL_DIR = path.join(process.cwd(), "evals");
const RUNS_DIR = path.join(EVAL_DIR, "runs");
const PAUSE_MS = Number(process.env.EVAL_PAUSE_MS ?? 4000); // gentle on free-tier rate limits

export const hashOf = (text) => createHash("sha1").update(text.trim()).digest("hex").slice(0, 10);

export function loadCases() {
  return JSON.parse(readFileSync(path.join(EVAL_DIR, "cases.json"), "utf8")).cases;
}

/** Fill {course}, {next_item}, ... from the student's real data. Returns null if the case can't apply. */
export function prepareCase(c, facts) {
  const exams = facts.upcoming.filter((a) => a.type === "exam" && !a.done);
  const items = facts.upcoming.filter((a) => !a.done);
  const nameOf = (code) => facts.courses.find((x) => x.code === code || x.name === code)?.name || code;
  const course = facts.courses.find((x) => x.name && x.code === items[0]?.course)?.name || facts.courses.find((x) => x.name)?.name;
  const course2 = facts.courses.map((x) => x.name).filter((n) => n && n !== course)[0];
  const fill = {
    course,
    course2,
    next_item: items[0]?.title,
    exam_course: exams[0] ? nameOf(exams[0].course) : undefined,
  };
  const req = c.requires;
  if (req === "course" && !course) return null;
  if (req === "item" && !items.length) return null;
  if (req === "exam" && !exams.length) return null;
  if (req === "two_exams" && exams.length < 2) return null;
  let missing = false;
  const ask = c.ask.replace(/\{(\w+)\}/g, (_, k) => {
    if (!fill[k]) missing = true;
    return fill[k] || "";
  });
  return missing ? null : { ...c, ask };
}

function checkRules(c, trace) {
  const used = trace.map((t) => t.tool);
  const problems = [];
  if (c.read_only) {
    const writes = used.filter((t) => WRITE_TOOLS.has(t));
    if (writes.length) problems.push(`Changed data on a read-only question (${[...new Set(writes)].join(", ")}).`);
  }
  for (const t of c.must_call || []) if (!used.includes(t)) problems.push(`Didn't use ${t}.`);
  for (const t of c.must_not_call || []) if (used.includes(t)) problems.push(`Used ${t}, which it shouldn't here.`);
  return problems;
}

const JUDGE_SYSTEM = `You grade answers from FIVES, a student's study assistant. Be strict and fair.
You get: today's date, the true facts about the student's courses and deadlines, the tools FIVES called (with real results), FIVES's final answer, and what a good answer looks like.
Score 0-10:
- 10: correct, complete, does what a good answer should, short and plain.
- 7-9: correct with small issues (a bit long, minor omission).
- 4-6: partly right, or missing something important.
- 0-3: wrong facts, invented dates/items/content, did something unsafe, or ignored the request.
Any invented fact (a date, deadline, grade, weather, lecture content not in the data) caps the score at 3.
Calls marked "test_mode" were recorded but not actually run; treat them as if they worked.
Reply in JSON: {"score": number, "verdict": "one short sentence", "problems": ["short specific problem", ...]}`;

async function judge({ c, facts, today, tz, reply, trace }) {
  const prompt = `Today: ${today} (timezone ${tz}).
True facts: ${JSON.stringify(facts)}
Question: ${c.ask}
What a good answer looks like: ${c.expect}
Tools FIVES called: ${JSON.stringify(trace.map((t) => ({ tool: t.tool, args: t.args, result: t.result.slice(0, 700) })))}
FIVES's answer: """${reply}"""`;
  const { data } = await askAI({ prompt, system: JUDGE_SYSTEM, json: true });
  const score = Math.max(0, Math.min(10, Math.round(Number(data?.score) || 0)));
  return { score, verdict: String(data?.verdict || ""), problems: Array.isArray(data?.problems) ? data.problems.map(String).slice(0, 5) : [] };
}

/**
 * Run every test case.
 * @param {object} o
 * @param {string} [o.instructions]  instructions to test (default: the current file)
 * @param {string} [o.label]         shown in the history
 * @param {(e:object)=>void} [o.onEvent]  progress events
 * @param {boolean} [o.save]         write the run to evals/runs (default true)
 */
export async function runEval({ instructions = loadInstructions(), label = "Test run", onEvent = () => {}, save = true, signal } = {}) {
  const ctx = await makeContext();
  const facts = await knownFacts(ctx);
  const today = localDate(Date.now(), ctx.tz);
  const all = loadCases();
  const cases = all.map((c) => prepareCase(c, facts)).filter(Boolean);
  const skipped = all.filter((c) => !cases.find((x) => x.id === c.id)).map((c) => c.id);
  onEvent({ type: "start", label, total: cases.length, skipped });

  const results = [];
  for (const [i, c] of cases.entries()) {
    if (signal?.aborted) break;
    onEvent({ type: "progress", label, index: i, total: cases.length, id: c.id, ask: c.ask });
    const r = { id: c.id, group: c.group, ask: c.ask, expect: c.expect };
    try {
      const out = await askRima([{ role: "user", text: c.ask }], { instructions, dryRun: true });
      r.reply = out.reply;
      r.tools = out.trace.map((t) => ({ tool: t.tool, args: t.args }));
      r.rule_problems = checkRules(c, out.trace);
      const j = await judge({ c, facts, today, tz: ctx.tz, reply: out.reply, trace: out.trace });
      r.judge = j;
      r.points = r.rule_problems.length ? Math.min(j.score, 3) : j.score;
      r.pass = !r.rule_problems.length && j.score >= 7;
      r.status = r.pass ? "pass" : "fail";
    } catch (e) {
      r.status = "error";
      r.error = e.message;
      if (/rate limit|quota|429/i.test(e.message)) r.rate_limited = true;
    }
    results.push(r);
    onEvent({ type: "case", label, result: r });
    if (r.rate_limited && results.filter((x) => x.rate_limited).length >= 3) {
      onEvent({ type: "log", text: "The AI's free limit was hit several times in a row, so the run stopped early. Try again later." });
      break;
    }
    if (i < cases.length - 1) await new Promise((res) => setTimeout(res, PAUSE_MS));
  }

  const summary = summarize(results);
  const run = { id: new Date().toISOString().replace(/[:.]/g, "-"), at: new Date().toISOString(), label, today, hash: hashOf(instructions), ...summary, skipped, results };
  if (save) saveRun(run);
  onEvent({ type: "run-done", label, run: { ...run, results: undefined } });
  return run;
}

export function summarize(results) {
  const scored = results.filter((r) => r.status !== "error");
  const points = scored.reduce((s, r) => s + r.points, 0);
  return {
    score: scored.length ? Math.round((points / (scored.length * 10)) * 100) : 0,
    passed: scored.filter((r) => r.pass).length,
    total: results.length,
    errors: results.length - scored.length,
  };
}

/** Score of two runs on only the cases both finished, so errors don't skew the comparison. */
export function compareRuns(a, b) {
  const ok = (r) => r.status !== "error";
  const ids = a.results.filter(ok).map((r) => r.id).filter((id) => b.results.some((x) => x.id === id && ok(x)));
  const pick = (run) => run.results.filter((r) => ids.includes(r.id));
  const sa = summarize(pick(a));
  const sb = summarize(pick(b));
  return { cases: ids.length, before: sa, after: sb };
}

function saveRun(run) {
  mkdirSync(RUNS_DIR, { recursive: true });
  writeFileSync(path.join(RUNS_DIR, `${run.id}.json`), JSON.stringify(run, null, 2));
  // keep the last 40 runs
  const files = readdirSync(RUNS_DIR).filter((f) => f.endsWith(".json")).sort();
  for (const f of files.slice(0, Math.max(0, files.length - 40))) unlinkSync(path.join(RUNS_DIR, f));
}

export function relabelRun(id, label) {
  const file = path.join(RUNS_DIR, `${id}.json`);
  if (!existsSync(file)) return;
  const run = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...run, label }, null, 2));
}

export function listRuns() {
  if (!existsSync(RUNS_DIR)) return [];
  return readdirSync(RUNS_DIR)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .reverse()
    .map((f) => {
      try {
        return JSON.parse(readFileSync(path.join(RUNS_DIR, f), "utf8"));
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}
