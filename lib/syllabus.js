// lib/syllabus.js
// Turns a syllabus (PDF or pasted text) into a clean list of assignments, exams and dates.
// SERVER ONLY.

import "server-only";
import { extractText, getDocumentProxy } from "unpdf";
import { askAI } from "./ai.js";

const MAX_CHARS = 120_000; // plenty for any syllabus; keeps one request reasonable on the free tier

const TYPES = ["assignment", "exam", "quiz", "project", "presentation", "paper", "reading", "participation", "other"];

/** Pull plain text out of a PDF. Returns "" for scanned (image-only) PDFs. */
export async function pdfToText(bytes) {
  // PDF.js takes ownership of the bytes it's given, so hand it a copy and keep the original usable.
  const pdf = await getDocumentProxy(new Uint8Array(bytes).slice());
  const { text } = await extractText(pdf, { mergePages: true });
  return (text || "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

const SYSTEM = `You are Rima, a careful assistant that reads college syllabi.
Your job: extract every graded item and important date so a student can plan their semester.

Rules:
- Never invent anything. If the syllabus doesn't say it, use null.
- Dates must be YYYY-MM-DD. Syllabi often skip the year: work it out from the term and today's date.
- Include: assignments, homework, quizzes, exams (midterm/final), projects and their milestones, papers,
  presentations, and graded readings or discussion posts that have a date.
- If something repeats on a pattern with dates you can determine (e.g. "Quiz every Friday, Jan 23 – Apr 24"),
  list each one separately. If you can't determine the dates, list it once with due_date null and needs_check true.
- due_time is HH:MM in 24-hour time, only if the syllabus states a time. Otherwise null.
- weight is the % of the final grade for that ONE item. If the syllabus gives a category weight split across
  several items (e.g. "Quizzes 20%" with 4 quizzes), put weight 5 on each and explain in note.
- Set needs_check true whenever you are unsure (unclear date, guessed year, "TBD", conflicting info).
- source_quote: the short phrase from the syllabus the item came from (max 20 words).
- instructions: a 1–2 sentence plain-language summary of what's required, if the syllabus says.

Return JSON exactly in this shape:
{
  "course": { "code": string|null, "name": string|null, "professor": string|null, "term": string|null },
  "grading": [ { "item": string, "weight": number } ],
  "items": [ {
    "title": string,
    "type": "${TYPES.join('" | "')}",
    "due_date": string|null,
    "due_time": string|null,
    "weight": number|null,
    "instructions": string|null,
    "source_quote": string|null,
    "needs_check": boolean,
    "note": string|null
  } ]
}`;

/**
 * @param {object} opts
 * @param {string} [opts.text]       Syllabus text (from a PDF or pasted).
 * @param {string} [opts.pdfBase64]  The PDF itself, for scanned files with no readable text.
 * @param {string} [opts.timezone]
 */
export async function extractSyllabus({ text = "", pdfBase64, timezone = "America/New_York" }) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: timezone }); // YYYY-MM-DD
  const clipped = text.slice(0, MAX_CHARS);

  const prompt = pdfBase64
    ? `Today's date: ${today}.\nThe syllabus is the attached PDF. Extract everything as instructed.`
    : `Today's date: ${today}.\n\nSYLLABUS:\n"""\n${clipped}\n"""\n\nExtract everything as instructed.`;

  const result = await askAI({ system: SYSTEM, prompt, json: true, pdfBase64 });
  return { ...normalize(result.data), provider: result.provider, model: result.model };
}

// Clean up whatever the AI returned so the rest of Rima can trust the shape.
function normalize(data) {
  const course = data?.course || {};
  const items = Array.isArray(data?.items) ? data.items : [];
  return {
    course: {
      code: str(course.code),
      name: str(course.name),
      professor: str(course.professor),
      term: str(course.term),
    },
    grading: (Array.isArray(data?.grading) ? data.grading : [])
      .map((g) => ({ item: str(g?.item), weight: num(g?.weight) }))
      .filter((g) => g.item),
    items: items
      .map((it) => {
        const due_date = /^\d{4}-\d{2}-\d{2}$/.test(it?.due_date || "") ? it.due_date : null;
        const due_time = /^\d{2}:\d{2}$/.test(it?.due_time || "") ? it.due_time : null;
        return {
          title: str(it?.title) || "Untitled item",
          type: TYPES.includes(it?.type) ? it.type : "other",
          due_date,
          due_time,
          weight: num(it?.weight),
          instructions: str(it?.instructions),
          source_quote: str(it?.source_quote),
          needs_check: Boolean(it?.needs_check) || !due_date,
          note: str(it?.note),
        };
      })
      .sort((a, b) => (a.due_date || "9999").localeCompare(b.due_date || "9999")),
  };
}

function str(v) {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}
function num(v) {
  const n = typeof v === "string" ? parseFloat(v.replace("%", "")) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}
