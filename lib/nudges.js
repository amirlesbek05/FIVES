// lib/nudges.js
// FIVES speaking up on its own: things worth mentioning right now, with a one-tap way to act on them.
// Plain rules over your real data (no AI call), so it's instant, free and never makes things up.
// Each nudge has a stable id, so once you answer or dismiss it, it doesn't come back.
// SERVER ONLY.

import "server-only";
import { getDB, currentUserId } from "./db.js";
import { getSettings } from "./settings.js";

const H = 3_600_000;

export async function buildNudges() {
  const db = getDB();
  const userId = currentUserId();
  const settings = await getSettings().catch(() => ({}));
  const tz = settings.timezone || "America/New_York";
  const now = new Date();

  const [{ data: due }, { data: sessions }] = await Promise.all([
    db
      .from("assignments")
      .select("id, title, type, due_at, status, courses(code, name)")
      .eq("user_id", userId)
      .neq("status", "done")
      .gte("due_at", now.toISOString())
      .lt("due_at", new Date(now.getTime() + 40 * H).toISOString())
      .order("due_at"),
    db
      .from("work_sessions")
      .select("id, starts_at, ends_at, done, assignment_id, assignments(title, type, due_at, courses(code, name))")
      .eq("user_id", userId)
      .eq("done", false)
      .gte("starts_at", new Date(now.getTime() - 72 * H).toISOString())
      .lt("starts_at", new Date(now.getTime() + 40 * H).toISOString())
      .order("starts_at"),
  ]);

  const dayKey = (d) => new Date(d).toLocaleDateString("en-CA", { timeZone: tz });
  const today = dayKey(now);
  const when = (iso) => {
    const k = dayKey(iso);
    if (k === today) return "today";
    if (k === dayKey(now.getTime() + 24 * H)) return "tomorrow";
    return new Date(iso).toLocaleDateString("en-US", { timeZone: tz, weekday: "long" });
  };
  const clock = (iso) => {
    const t = new Date(iso).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
    return /^11:5\d PM$/.test(t) ? null : t.replace(":00", "");
  };
  const at = (iso) => (clock(iso) ? ` at ${clock(iso)}` : "");
  const course = (a) => a?.courses?.name || a?.courses?.code || "your class";
  const isExam = (a) => a?.type === "exam" || a?.type === "quiz";
  const examWord = (a) => (/final/i.test(a.title) ? "final" : a.type === "quiz" ? "quiz" : "exam");
  const label = (s) => {
    const a = s.assignments;
    return isExam(a) ? `studying for ${course(a)}` : a?.title || "your study to-do";
  };

  const all = sessions || [];
  const missed = all.filter((s) => new Date(s.ends_at) < now);
  const upcoming = all.filter((s) => new Date(s.ends_at) >= now);
  const nudges = [];

  // 1) a study to-do starting in the next 20 minutes
  const next = upcoming.find((s) => new Date(s.starts_at) > now && new Date(s.starts_at) - now <= 20 * 60_000);
  if (next) {
    const mins = Math.max(1, Math.round((new Date(next.starts_at) - now) / 60_000));
    nudges.push({
      id: `soon:${next.id}`,
      text: `In ${mins} minute${mins === 1 ? "" : "s"}: ${label(next)}. Ready, or should I push it back an hour?`,
      actions: [
        { label: "I'm ready", prompt: null },
        { label: "Push it 1 hour", prompt: `Push my next study to-do (${label(next)}) back by one hour.` },
      ],
    });
  }

  // 2) an exam in the next ~36 hours
  for (const e of (due || []).filter(isExam)) {
    if (new Date(e.due_at) - now > 36 * H) continue;
    const left = upcoming.filter((s) => s.assignment_id === e.id).length;
    const name = `${course(e)} ${examWord(e)}`;
    nudges.push(
      left > 0
        ? {
            id: `exam:${e.id}:${today}`,
            text: `Your ${name} is ${when(e.due_at)}${at(e.due_at)}, and you still have ${left} study block${left === 1 ? "" : "s"} for it. Want me to quiz you to see where you stand?`,
            actions: [
              { label: "Quiz me", prompt: `Quiz me on ${course(e)} for the ${examWord(e)}: 5 questions, one at a time.` },
              { label: "Make a review plan", prompt: `Make me a focused review plan for my ${name} ${when(e.due_at)}.` },
            ],
          }
        : {
            id: `exam:${e.id}:${today}`,
            text: `Your ${name} is ${when(e.due_at)}${at(e.due_at)}. Want a quick quiz to warm up?`,
            actions: [{ label: "Quiz me", prompt: `Quiz me on ${course(e)} for the ${examWord(e)}: 5 questions, one at a time.` }],
          }
    );
  }

  // 3) a deadline (not an exam) due in the next 12 hours
  for (const a of (due || []).filter((x) => !isExam(x))) {
    if (new Date(a.due_at) - now > 12 * H) continue;
    nudges.push({
      id: `due:${a.id}`,
      text: `Heads up: ${a.title} is due ${when(a.due_at)}${at(a.due_at)}. Is it done?`,
      actions: [
        { label: "It's done", prompt: `Mark "${a.title}" as done.` },
        { label: "Help me finish it", prompt: `Help me finish "${a.title}" today. What should I do first?` },
      ],
    });
  }

  // 4) study to-dos from the last few days that were never ticked off
  if (missed.length) {
    nudges.push({
      id: `missed:${today}:${missed.length}`,
      text: `You have ${missed.length} study to-do${missed.length === 1 ? "" : "s"} from earlier that ${missed.length === 1 ? "isn't" : "aren't"} checked off. Want me to fit ${missed.length === 1 ? "it" : "them"} in later this week?`,
      actions: [
        { label: "Reschedule", prompt: "Move my missed study to-dos to later this week." },
        missed.length === 1
          ? { label: "I did it", prompt: "I already finished my missed study to-do. Mark it done." }
          : { label: "I did them", prompt: "I already finished my missed study to-dos. Mark them done." },
      ],
    });
  }

  return nudges;
}
