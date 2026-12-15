// Small display helpers shared by pages.

export const TYPE_LABELS = {
  assignment: "Assignment",
  exam: "Exam",
  quiz: "Quiz",
  project: "Project",
  presentation: "Presentation",
  paper: "Paper",
  reading: "Reading",
  participation: "Participation",
  other: "Other",
};

export const TYPE_COLORS = {
  exam: "text-rose-300 bg-rose-500/10",
  quiz: "text-teal-300 bg-teal-950",
  project: "text-teal-200 bg-teal-950",
  presentation: "text-teal-200 bg-teal-950",
  paper: "text-teal-200 bg-teal-950",
};

export function typeClass(type) {
  return TYPE_COLORS[type] || "text-zinc-300 bg-zinc-500/10";
}

export function formatDue(iso) {
  if (!iso) return "No date";
  const d = new Date(iso);
  const date = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return time === "11:59 PM" ? date : `${date} · ${time}`;
}

export function daysUntil(iso) {
  if (!iso) return null;
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const due = new Date(iso);
  due.setHours(0, 0, 0, 0);
  return Math.round((due - start) / 86_400_000);
}

export function relativeDay(iso) {
  const n = daysUntil(iso);
  if (n === null) return "";
  if (n < 0) return `${-n}d ago`;
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  return `in ${n} days`;
}
