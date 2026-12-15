"use client";

// Add syllabus: upload → FIVES extracts → you review and fix → save.

import { useRef, useState } from "react";
import Link from "next/link";
import { TYPE_LABELS } from "../components/format";
import HoloSphere from "../components/HoloSphere";

const TYPES = Object.keys(TYPE_LABELS);

export default function AddSyllabus() {
  const [step, setStep] = useState("upload"); // upload | reading | review | saving | done
  const [file, setFile] = useState(null);
  const [pasteMode, setPasteMode] = useState(false);
  const [pasted, setPasted] = useState("");
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null); // what the AI found
  const [course, setCourse] = useState({ code: "", name: "", professor: "", term: "" });
  const [items, setItems] = useState([]);
  const [savedCount, setSavedCount] = useState(0);
  const inputRef = useRef(null);

  function pickFile(f) {
    if (!f) return;
    setError("");
    setFile(f);
  }

  async function read() {
    setError("");
    const form = new FormData();
    if (pasteMode) {
      if (!pasted.trim()) return setError("Paste some syllabus text first.");
      form.append("text", pasted);
    } else {
      if (!file) return setError("Choose a syllabus PDF first.");
      form.append("file", file);
    }

    setStep("reading");
    try {
      const res = await fetch("/api/syllabus/extract", { method: "POST", body: form });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error);
      setResult(data);
      setCourse({
        code: data.course.code || "",
        name: data.course.name || "",
        professor: data.course.professor || "",
        term: data.course.term || "",
      });
      setItems(data.items.map((it, i) => ({ ...it, _id: i, keep: true })));
      setStep("review");
    } catch (e) {
      setError(e.message);
      setStep("upload");
    }
  }

  function update(id, patch) {
    setItems((list) => list.map((it) => (it._id === id ? { ...it, ...patch } : it)));
  }

  function addItem() {
    setItems((list) => [
      ...list,
      { _id: Date.now(), title: "", type: "assignment", due_date: null, due_time: null, weight: null, keep: true, needs_check: false },
    ]);
  }

  async function save() {
    setError("");
    const kept = items.filter((it) => it.keep && it.title.trim());
    if (!course.name.trim() && !course.code.trim()) return setError("Add a course name or code.");
    if (kept.length === 0) return setError("Keep at least one item.");

    setStep("saving");
    try {
      const res = await fetch("/api/courses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          course,
          grading: result?.grading,
          syllabus_text: result?.syllabus_text,
          items: kept.map(({ _id, keep, ...rest }) => rest),
        }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error);
      setSavedCount(data.saved);
      setStep("done");
    } catch (e) {
      setError(e.message);
      setStep("review");
    }
  }

  function startOver() {
    setStep("upload");
    setFile(null);
    setPasted("");
    setResult(null);
    setItems([]);
    setError("");
  }

  const keptCount = items.filter((i) => i.keep).length;
  const checkCount = items.filter((i) => i.keep && i.needs_check).length;

  return (
    <main className="mx-auto w-full max-w-4xl px-10 pt-8 pb-12">
      <header className="mb-8">
        
        <p className="mt-2 text-zinc-400">
          FIVES reads it, pulls out every deadline, and you confirm before anything is saved.
        </p>
      </header>

      {error && (
        <div className="mb-6 rounded-xl border border-red-900 bg-red-950/40 px-4 py-3 text-sm text-red-300">{error}</div>
      )}

      {/* ---------- STEP 1: UPLOAD ---------- */}
      {(step === "upload" || step === "reading") && (
        <section className="rounded-2xl border border-zinc-800 bg-zinc-950 p-6">
          {!pasteMode ? (
            <div
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                pickFile(e.dataTransfer.files?.[0]);
              }}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-14 text-center transition ${
                dragging ? "border-teal-400 bg-teal-950" : "border-zinc-700 hover:border-zinc-500"
              }`}
            >
              <input
                ref={inputRef}
                type="file"
                accept=".pdf,.txt,application/pdf,text/plain"
                className="hidden"
                onChange={(e) => pickFile(e.target.files?.[0])}
              />
              {file ? (
                <>
                  <p className="font-medium">{file.name}</p>
                  <p className="mt-1 text-sm text-zinc-400">{(file.size / 1024).toFixed(0)} KB · click to choose a different file</p>
                </>
              ) : (
                <>
                  <p className="font-medium">Drop your syllabus PDF here</p>
                  <p className="mt-1 text-sm text-zinc-400">or click to choose a file</p>
                </>
              )}
            </div>
          ) : (
            <textarea
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              rows={12}
              placeholder="Paste the syllabus text here (the schedule and grading sections matter most)…"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-sm outline-none focus:border-zinc-600"
            />
          )}

          <div className="mt-5 flex items-center justify-between">
            <button onClick={() => setPasteMode(!pasteMode)} className="text-sm text-zinc-400 hover:text-zinc-100">
              {pasteMode ? "Upload a PDF instead" : "Paste text instead"}
            </button>
            <button
              onClick={read}
              disabled={step === "reading"}
              className="rounded-full bg-teal-500 px-5 py-2.5 text-sm font-medium text-zinc-950 hover:bg-teal-400 disabled:opacity-60"
            >
              {step === "reading" ? "Reading your syllabus…" : "Read syllabus"}
            </button>
          </div>
          {step === "reading" && (
            <div className="mt-6 flex items-center gap-4 rounded-xl border border-teal-900 bg-teal-950 px-4 py-3">
              <HoloSphere size={56} state="thinking" className="-my-2" />
              <div>
                <p className="shimmer text-sm">FIVES is reading your syllabus…</p>
                <p className="mt-0.5 text-xs text-zinc-500">Finding every exam, project and deadline. Usually 10–40 seconds.</p>
              </div>
            </div>
          )}
        </section>
      )}

      {/* ---------- STEP 2: REVIEW ---------- */}
      {(step === "review" || step === "saving") && (
        <>
          <section className="rounded-2xl border border-zinc-800 bg-zinc-950 p-6">
            <h2 className="font-medium">Course</h2>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
              <Field label="Code" value={course.code} onChange={(v) => setCourse({ ...course, code: v })} placeholder="ISTM 4209" />
              <Field label="Name" value={course.name} onChange={(v) => setCourse({ ...course, name: v })} className="sm:col-span-2" />
              <Field label="Term" value={course.term} onChange={(v) => setCourse({ ...course, term: v })} placeholder="Spring 2027" />
              <Field label="Professor" value={course.professor} onChange={(v) => setCourse({ ...course, professor: v })} className="sm:col-span-2" />
            </div>
            {result?.grading?.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                {result.grading.map((g, i) => (
                  <span key={i} className="rounded-lg bg-zinc-800 px-2.5 py-1 text-xs text-zinc-300">
                    {g.item}
                    {g.weight != null ? ` · ${g.weight}%` : ""}
                  </span>
                ))}
              </div>
            )}
          </section>

          <section className="mt-6">
            <div className="mb-3 flex items-end justify-between">
              <div>
                <h2 className="font-medium">
                  Found {items.length} item{items.length === 1 ? "" : "s"}
                </h2>
                <p className="text-sm text-zinc-400">
                  {checkCount > 0 ? (
                    <>
                      <span className="text-amber-300">{checkCount} need a quick check</span> (highlighted). Fix anything wrong,
                      untick what you don&apos;t want.
                    </>
                  ) : (
                    "Everything looks clear. Fix anything wrong, untick what you don't want."
                  )}
                </p>
              </div>
              <p className="text-xs text-zinc-500">
                Read by {result?.provider} · {result?.model}
              </p>
            </div>

            <div className="space-y-2">
              {items.map((it) => (
                <ItemRow key={it._id} it={it} onChange={(patch) => update(it._id, patch)} />
              ))}
            </div>

            <button onClick={addItem} className="mt-3 text-sm text-teal-400 hover:text-teal-300">
              + Add an item FIVES missed
            </button>
          </section>

          <div className="sticky bottom-0 mt-8 flex items-center justify-between border-t border-zinc-900 bg-background/95 py-4 backdrop-blur">
            <button onClick={startOver} className="text-sm text-zinc-400 hover:text-zinc-100">
              Start over
            </button>
            <button
              onClick={save}
              disabled={step === "saving"}
              className="rounded-full bg-teal-500 px-5 py-2.5 text-sm font-medium text-zinc-950 hover:bg-teal-400 disabled:opacity-60"
            >
              {step === "saving" ? "Saving…" : `Save ${keptCount} item${keptCount === 1 ? "" : "s"} to FIVES`}
            </button>
          </div>
        </>
      )}

      {/* ---------- STEP 3: DONE ---------- */}
      {step === "done" && (
        <section className="rounded-2xl border border-zinc-800 bg-zinc-950 p-8 text-center">
          <p className="text-4xl">✓</p>
          <h2 className="mt-3 text-xl font-semibold">
            {course.code || course.name} is in FIVES
          </h2>
          <p className="mt-1 text-zinc-400">
            Saved {savedCount} item{savedCount === 1 ? "" : "s"}.
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Link href="/courses" className="rounded-full bg-teal-500 px-5 py-2.5 text-sm font-medium text-zinc-950 hover:bg-teal-400">
              See my courses
            </Link>
            <button onClick={startOver} className="rounded-xl border border-zinc-700 px-5 py-2.5 text-sm hover:border-zinc-500">
              Add another syllabus
            </button>
          </div>
        </section>
      )}
    </main>
  );
}

function Field({ label, value, onChange, placeholder, className = "" }) {
  return (
    <label className={`block ${className}`}>
      <span className="text-xs text-zinc-500">{label}</span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-zinc-600"
      />
    </label>
  );
}

function ItemRow({ it, onChange }) {
  const [open, setOpen] = useState(false);
  const border = !it.keep ? "border-zinc-900 opacity-40" : it.needs_check ? "border-amber-500/50" : "border-zinc-800";

  return (
    <div className={`rounded-xl border bg-zinc-950 px-3 py-2.5 ${border}`}>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="checkbox"
          checked={it.keep}
          onChange={(e) => onChange({ keep: e.target.checked })}
          className="h-4 w-4"
          title="Keep this item"
        />
        <input
          value={it.title}
          onChange={(e) => onChange({ title: e.target.value })}
          placeholder="Title"
          className="min-w-[180px] flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1 text-sm font-medium outline-none hover:border-zinc-800 focus:border-zinc-600"
        />
        <select
          value={it.type}
          onChange={(e) => onChange({ type: e.target.value })}
          className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs"
        >
          {TYPES.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABELS[t]}
            </option>
          ))}
        </select>
        <input
          type="date"
          value={it.due_date || ""}
          onChange={(e) => onChange({ due_date: e.target.value || null, needs_check: false })}
          className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs [color-scheme:dark]"
        />
        <input
          type="time"
          value={it.due_time || ""}
          onChange={(e) => onChange({ due_time: e.target.value || null })}
          className="w-[100px] rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs [color-scheme:dark]"
          title="Leave empty for end of day"
        />
        <div className="flex items-center rounded-lg border border-zinc-800 bg-zinc-950 px-2">
          <input
            type="number"
            value={it.weight ?? ""}
            onChange={(e) => onChange({ weight: e.target.value === "" ? null : Number(e.target.value) })}
            className="w-12 bg-transparent py-1 text-xs outline-none"
            placeholder="—"
          />
          <span className="text-xs text-zinc-500">%</span>
        </div>
        <button onClick={() => setOpen(!open)} className="px-1 text-xs text-zinc-400 hover:text-zinc-100">
          {open ? "Less" : "More"}
        </button>
      </div>

      {it.keep && it.needs_check && (
        <p className="mt-1.5 pl-6 text-xs text-amber-300">
          Check this{it.note ? `: ${it.note}` : !it.due_date ? ": no date found" : ""}
        </p>
      )}

      {open && (
        <div className="mt-3 space-y-2 pl-6">
          <textarea
            value={it.instructions || ""}
            onChange={(e) => onChange({ instructions: e.target.value })}
            rows={2}
            placeholder="What's required (optional)"
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs outline-none focus:border-zinc-600"
          />
          {it.source_quote && <p className="text-xs italic text-zinc-500">From the syllabus: “{it.source_quote}”</p>}
        </div>
      )}
    </div>
  );
}
