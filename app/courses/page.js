"use client";

// Courses: every class you've added, with its deadlines.

import { useEffect, useState } from "react";
import Link from "next/link";
import { TYPE_LABELS, typeClass, formatDue, relativeDay, daysUntil } from "../components/format";

export default function Courses() {
  const [courses, setCourses] = useState(null);
  const [error, setError] = useState("");
  const [showPast, setShowPast] = useState(false);

  const [reload, setReload] = useState(0);

  useEffect(() => {
    fetch("/api/courses")
      .then((r) => r.json())
      .then((data) => {
        if (!data.ok) throw new Error(data.error);
        setCourses(data.courses);
      })
      .catch((e) => {
        setError(e.message);
        setCourses([]);
      });
  }, [reload]);

  async function toggleDone(a) {
    const status = a.status === "done" ? "todo" : "done";
    setCourses((list) =>
      list.map((c) => ({ ...c, assignments: c.assignments.map((x) => (x.id === a.id ? { ...x, status } : x)) }))
    );
    await fetch(`/api/assignments/${a.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
  }

  async function removeItem(a) {
    if (!confirm(`Remove “${a.title}”? If it came from your calendar, FIVES won't add it again.`)) return;
    setCourses((list) => list.map((c) => ({ ...c, assignments: c.assignments.filter((x) => x.id !== a.id) })));
    await fetch(`/api/assignments/${a.id}`, { method: "DELETE" });
  }

  async function remove(c) {
    if (!confirm(`Delete ${c.code || c.name} and all ${c.assignments.length} of its items? This can't be undone.`)) return;
    await fetch(`/api/courses/${c.id}`, { method: "DELETE" });
    setReload((n) => n + 1);
  }

  return (
    <main className="mx-auto w-full max-w-4xl px-10 pt-8 pb-12">
      <header className="mb-8 flex items-end justify-between">
        <div>
          
          <p className="mt-2 text-zinc-400">Everything FIVES knows about your classes.</p>
        </div>
        <div className="flex items-center gap-4">
        <Link href="/syllabus" className="text-sm text-teal-400 hover:text-teal-300">+ Add a syllabus</Link>
        <label className="flex items-center gap-2 text-sm text-zinc-400">
          <input type="checkbox" checked={showPast} onChange={(e) => setShowPast(e.target.checked)} className="accent-teal-500" />
          Show past items
        </label>
        </div>
      </header>

      {error && (
        <div className="mb-6 rounded-xl border border-red-900 bg-red-950/40 px-4 py-3 text-sm text-red-300">
          {error} <Link href="/setup" className="underline">Open system check</Link>
        </div>
      )}

      {courses === null && <p className="text-zinc-500">Loading…</p>}

      {courses?.length === 0 && !error && (
        <div className="rounded-2xl border border-dashed border-zinc-800 p-10 text-center">
          <p className="text-zinc-400">No courses yet.</p>
          <Link href="/syllabus" className="mt-4 inline-block rounded-full bg-teal-500 px-5 py-2.5 text-sm font-medium text-zinc-950">
            Add your first syllabus
          </Link>
        </div>
      )}

      <div className="space-y-6">
        {courses?.map((c) => {
          const visible = c.assignments.filter((a) => showPast || !a.due_at || daysUntil(a.due_at) >= 0);
          return (
            <section key={c.id} className="rounded-2xl border border-zinc-800 bg-zinc-950 p-5">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-medium text-teal-300">{c.code}</p>
                  <h2 className="text-lg font-semibold">{c.name}</h2>
                  <p className="text-sm text-zinc-500">{[c.professor, c.term].filter(Boolean).join(" · ")}</p>
                </div>
                <button onClick={() => remove(c)} className="text-xs text-zinc-500 hover:text-red-400">
                  Delete
                </button>
              </div>

              <ul className="mt-4 divide-y divide-zinc-800/70">
                {visible.length === 0 && <li className="py-3 text-sm text-zinc-500">Nothing upcoming.</li>}
                {visible.map((a) => (
                  <li key={a.id} className={`flex items-center gap-3 py-2.5 ${a.status === "done" ? "opacity-50" : ""}`}>
                    <input
                      type="checkbox"
                      checked={a.status === "done"}
                      onChange={() => toggleDone(a)}
                      className="h-4 w-4"
                      title="Done"
                    />
                    <span className={`w-24 shrink-0 rounded-md px-2 py-0.5 text-center text-xs ${typeClass(a.type)}`}>
                      {TYPE_LABELS[a.type] || a.type}
                    </span>
                    <span className={`flex-1 text-sm ${a.status === "done" ? "line-through" : ""}`}>{a.title}</span>
                    {a.weight != null && <span className="text-xs text-zinc-500">{a.weight}%</span>}
                    <span className="w-40 text-right text-sm text-zinc-300">{formatDue(a.due_at)}</span>
                    <span className="w-20 text-right text-xs text-zinc-500">{relativeDay(a.due_at)}</span>
                    <button onClick={() => removeItem(a)} className="px-1 text-zinc-600 hover:text-red-400" title="Remove">
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </main>
  );
}
