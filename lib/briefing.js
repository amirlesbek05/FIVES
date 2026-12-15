// lib/briefing.js
// The short spoken briefing FIVES gives when you open the app.
// Built from your real data with plain rules (no AI call), so it's instant, free and never makes things up.
// SERVER ONLY.

import "server-only";
import { getDB, currentUserId } from "./db.js";
import { getSettings } from "./settings.js";

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const num = (n) => WORDS[n] ?? String(n);

export async function buildBriefing({ added = 0, updated = 0 } = {}) {
  const db = getDB();
  const userId = currentUserId();
  const settings = await getSettings().catch(() => ({}));
  const tz = settings.timezone || "America/New_York";
  const first = (settings.full_name || "").trim().split(/\s+/)[0];
  const now = new Date();

  const [{ data: items }, { data: sessions }] = await Promise.all([
    db
      .from("assignments")
      .select("id, title, type, due_at, status, courses(code, name)")
      .eq("user_id", userId)
      .neq("status", "done")
      .gte("due_at", now.toISOString())
      .lt("due_at", new Date(now.getTime() + 7 * 86_400_000).toISOString())
      .order("due_at"),
    db
      .from("work_sessions")
      .select("starts_at, ends_at, done, assignments(title, type, courses(code, name))")
      .eq("user_id", userId)
      .eq("done", false)
      .gte("ends_at", now.toISOString())
      .lt("starts_at", new Date(now.getTime() + 3 * 86_400_000).toISOString())
      .order("starts_at"),
  ]);

  // ---------- helpers that speak naturally in the student's time zone ----------
  const dayKey = (d) => new Date(d).toLocaleDateString("en-CA", { timeZone: tz });
  const today = dayKey(now);
  const tomorrow = dayKey(now.getTime() + 86_400_000);
  const hour = Number(now.toLocaleString("en-US", { timeZone: tz, hour: "numeric", hour12: false }));
  const when = (iso) => {
    const k = dayKey(iso);
    if (k === today) return hour >= 17 ? "tonight" : "today";
    if (k === tomorrow) return "tomorrow";
    return "on " + new Date(iso).toLocaleDateString("en-US", { timeZone: tz, weekday: "long" });
  };
  const clock = (iso) => {
    const t = new Date(iso).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
    if (/^11:5\d PM$/.test(t)) return null; // "11:59 PM" deadlines are just "due that day"
    return t.replace(":00", "");
  };
  const at = (iso) => (clock(iso) ? ` at ${clock(iso)}` : "");
  const courseName = (a) => a?.courses?.name || a?.courses?.code || "your class";
  const isExam = (a) => a.type === "exam" || a.type === "quiz";
  const kindOf = (list) => (list.every((a) => /final/i.test(a.title)) ? "final" : list.every((a) => a.type === "quiz") ? "quiz" : "exam");
  const plural = (k) => (k === "quiz" ? "quizzes" : k + "s");

  const parts = [];
  const part = hour < 5 ? "evening" : hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
  parts.push(`Good ${part}${first ? `, ${first}` : ""}.`);

  const changed = Number(added) + Number(updated);
  if (changed > 0) {
    parts.push(
      Number(added) > 0
        ? `I found ${num(Number(added))} new ${Number(added) === 1 ? "deadline" : "deadlines"} on your calendar and re-planned your week.`
        : `A few dates moved on your calendar, so I re-planned your week.`
    );
  }

  const list = items || [];
  const exams = list.filter(isExam);
  const others = list.filter((a) => !isExam(a));

  if (!list.length) {
    parts.push("Nothing is due in the next week. Enjoy the breathing room.");
  } else {
    if (exams.length === 1) {
      const e = exams[0];
      parts.push(`Your ${courseName(e)} ${kindOf(exams)} is ${when(e.due_at)}${at(e.due_at)}.`);
    } else if (exams.length === 2) {
      const [a, b] = exams;
      parts.push(
        `You have two ${plural(kindOf(exams))} coming up: ${courseName(a)} ${when(a.due_at)}${at(a.due_at)}, and ${courseName(b)} ${when(b.due_at)}${at(b.due_at)}.`
      );
    } else if (exams.length > 2) {
      const e = exams[0];
      parts.push(`You have ${num(exams.length)} ${plural(kindOf(exams))} this week, starting with ${courseName(e)} ${when(e.due_at)}${at(e.due_at)}.`);
    }

    const soon = others.filter((a) => new Date(a.due_at) - now < 2 * 86_400_000).slice(0, 2);
    if (soon.length) {
      const say = (a) => `${a.title} is due ${when(a.due_at)}${at(a.due_at)}`;
      parts.push(soon.length === 1 ? `${say(soon[0])}.` : `${say(soon[0])}, and ${say(soon[1]).charAt(0).toLowerCase() + say(soon[1]).slice(1)}.`);
    } else if (!exams.length) {
      parts.push(`You have ${num(others.length)} ${others.length === 1 ? "deadline" : "deadlines"} this week. The next one is ${others[0].title}, ${when(others[0].due_at)}.`);
    }
  }

  const next = (sessions || [])[0];
  if (next?.assignments) {
    const a = next.assignments;
    const task = isExam(a) ? `reviewing for ${courseName(a)}` : `working on ${a.title}`;
    const started = new Date(next.starts_at) <= now;
    parts.push(started ? `Right now, you should be ${task}.` : `First up: ${task}, ${when(next.starts_at)}${at(next.starts_at)}.`);
  }

  if (exams.some((e) => new Date(e.due_at) - now < 3 * 86_400_000)) parts.push("You've got this.");

  return parts.join(" ");
}
