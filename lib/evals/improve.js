// lib/evals/improve.js
// FIVES improving itself: look at the test questions it failed, rewrite its own instructions,
// re-test, and keep the new instructions ONLY if the score goes up. Every version is saved, so any change can be undone.
// SERVER ONLY.

import "server-only";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { askAI } from "../ai.js";
import { loadInstructions, INSTRUCTIONS_FILE } from "../agent/agent.js";
import { runEval, compareRuns, listRuns, relabelRun, hashOf, EVAL_DIR } from "./run.js";

const HISTORY_DIR = path.join(EVAL_DIR, "history");
const INDEX = path.join(HISTORY_DIR, "versions.json");
const MIN_GAIN = 3; // points (out of 100) a new version must win by, so random noise doesn't count as "better"

// ---------- versions ----------
export function listVersions() {
  if (!existsSync(INDEX)) return { current: 1, versions: [] };
  try {
    return JSON.parse(readFileSync(INDEX, "utf8"));
  } catch {
    return { current: 1, versions: [] };
  }
}

function saveVersion(text, meta) {
  mkdirSync(HISTORY_DIR, { recursive: true });
  const idx = listVersions();
  if (!idx.versions.length) {
    // remember the original instructions as version 1
    writeFileSync(path.join(HISTORY_DIR, "v1.md"), loadInstructions() + "\n");
    idx.versions.push({ version: 1, at: new Date().toISOString(), note: "Original instructions", score: meta.baseScore ?? null });
  }
  const version = Math.max(...idx.versions.map((v) => v.version)) + 1;
  writeFileSync(path.join(HISTORY_DIR, `v${version}.md`), text + "\n");
  idx.versions.push({ version, at: new Date().toISOString(), ...meta });
  idx.current = version;
  writeFileSync(INDEX, JSON.stringify(idx, null, 2));
  writeFileSync(INSTRUCTIONS_FILE, text + "\n");
  return version;
}

export function readVersion(version) {
  const file = path.join(HISTORY_DIR, `v${Number(version)}.md`);
  return existsSync(file) ? readFileSync(file, "utf8") : null;
}

/** Put an older version back as the live instructions. */
export function restoreVersion(version) {
  const text = readVersion(version);
  if (!text) throw new Error(`Version ${version} not found.`);
  writeFileSync(INSTRUCTIONS_FILE, text);
  const idx = listVersions();
  idx.current = Number(version);
  writeFileSync(INDEX, JSON.stringify(idx, null, 2));
  return idx;
}

// ---------- proposing better instructions ----------
const COACH_SYSTEM = `You improve the instructions of FIVES, an AI study assistant that uses tools to read and change a student's schedule, courses, Notion pages and job applications.
You get FIVES's current instructions and the test questions it got wrong, with what went wrong.
Write a better version of the instructions.
Hard rules:
- Fix the underlying behavior with GENERAL rules. Never mention specific test questions, course names, item names, dates or companies.
- Keep everything that already works. Don't drop capabilities or tool names.
- Stay short and clear: at most about 1.4x the current length. Plain bullet rules.
- Only describe tools that exist (they are named in the current instructions or the failures).
Reply in JSON: {"instructions": "the full new instructions text", "changes": ["one short line per change"]}`;

async function propose(current, run, rejected) {
  const failures = run.results
    .filter((r) => r.status === "fail")
    .map((r) => ({
      question: r.ask,
      good_answer: r.expect,
      tools_used: (r.tools || []).map((t) => t.tool),
      rima_answer: (r.reply || "").slice(0, 600),
      problems: [...(r.rule_problems || []), ...(r.judge?.problems || [])],
    }));
  const prompt = `Current instructions:
"""
${current}
"""

Failed tests (${failures.length} of ${run.results.length}):
${JSON.stringify(failures, null, 1)}
${rejected.length ? `\nEarlier attempts that did NOT score better (avoid repeating them):\n${rejected.map((r) => `- ${r}`).join("\n")}` : ""}`;
  const { data } = await askAI({ prompt, system: COACH_SYSTEM, json: true });
  const text = String(data?.instructions || "").trim();
  if (text.length < 200) throw new Error("The improver returned instructions that were too short; skipped.");
  if (text.length > current.length * 1.8) throw new Error("The improver's new instructions were far too long; skipped.");
  return { text, changes: Array.isArray(data?.changes) ? data.changes.map(String).slice(0, 8) : [] };
}

/**
 * Self-improvement loop.
 * @param {object} o
 * @param {number} [o.rounds]  how many rewrite attempts (each one = a full test run)
 * @param {(e:object)=>void} [o.onEvent]
 */
export async function improve({ rounds = 2, onEvent = () => {}, signal } = {}) {
  const log = (text) => onEvent({ type: "log", text });
  let current = loadInstructions();
  const v = listVersions().current;

  // Start from a fresh baseline (instructions may have been edited by hand since the last run).
  log(`Testing the current instructions (v${v}) to get a baseline…`);
  let best = await runEval({ instructions: current, label: `v${v} baseline`, onEvent, signal });
  log(`Baseline: ${best.score}/100 · ${best.passed}/${best.total - best.errors} passed.`);

  const rejected = [];
  const accepted = [];
  for (let round = 1; round <= rounds; round++) {
    if (signal?.aborted) break;
    if (!best.results.some((r) => r.status === "fail")) {
      log("Every test passed. Nothing left to improve with these questions; add harder ones in evals/cases.json.");
      break;
    }
    log(`Round ${round}: studying ${best.results.filter((r) => r.status === "fail").length} failed tests and rewriting the instructions…`);
    let proposal;
    try {
      proposal = await propose(current, best, rejected);
    } catch (e) {
      log(`Round ${round}: couldn't write a new version (${e.message}).`);
      continue;
    }
    for (const ch of proposal.changes) log(`  • ${ch}`);
    log(`Round ${round}: testing the new version…`);
    const trial = await runEval({ instructions: proposal.text, label: `round ${round} candidate`, onEvent, signal });
    const cmp = compareRuns(best, trial);
    const gain = cmp.after.score - cmp.before.score;
    const fewerPasses = cmp.after.passed < cmp.before.passed;
    const morePasses = cmp.after.passed > cmp.before.passed;
    // Better = more tests pass without the score dropping, or a clear score gain without losing any passes.
    const better = cmp.cases >= 5 && !fewerPasses && ((morePasses && gain >= 0) || gain >= MIN_GAIN);
    log(`Round ${round}: ${cmp.before.score} → ${cmp.after.score} on ${cmp.cases} comparable tests (${cmp.before.passed} → ${cmp.after.passed} passed).`);

    if (better) {
      const version = saveVersion(proposal.text, {
        note: proposal.changes.join(" · ") || "Improved by the Test lab",
        score: trial.score,
        baseScore: best.score,
        from: listVersions().current,
      });
      relabelRun(trial.id, `v${version} (improved)`);
      accepted.push({ version, gain, changes: proposal.changes });
      log(`✓ Kept it. FIVES now runs on instructions v${version} (${gain >= 0 ? "+" : ""}${gain}, ${cmp.after.passed - cmp.before.passed >= 0 ? "+" : ""}${cmp.after.passed - cmp.before.passed} passed).`);
      current = proposal.text;
      best = trial;
    } else {
      const why =
        cmp.cases < 5 ? "too few tests finished to compare" : fewerPasses ? "fewer tests passed" : gain < 0 ? "the score went down" : `no extra tests passed and +${gain} is within noise`;
      rejected.push(`${proposal.changes.join("; ") || "(no summary)"} → not better (${why})`);
      log(`✗ Threw it away (${why}). Instructions unchanged.`);
    }
  }

  const summary = { accepted, rejected: rejected.length, finalScore: best.score, version: listVersions().current };
  onEvent({ type: "improve-done", summary });
  return summary;
}

export function labState() {
  const runs = listRuns();
  const instructions = loadInstructions();
  const hash = hashOf(instructions);
  return {
    instructions,
    versions: listVersions(),
    runs: runs.map((r) => ({ id: r.id, at: r.at, label: r.label, score: r.score, passed: r.passed, total: r.total, errors: r.errors, live: r.hash === hash })),
    // the latest results for the instructions FIVES is running right now
    latest: runs.find((r) => r.hash === hash) || null,
  };
}
