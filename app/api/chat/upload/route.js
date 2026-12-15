// POST /api/chat/upload (file) → reads a file for Ask FIVES: PDF, text, or image.
// Returns its text (and, for images / scanned PDFs, the file itself so the AI can look at it).

import { pdfToText } from "@/lib/syllabus";

const MAX_BYTES = 15 * 1024 * 1024;
const MAX_TEXT = 60_000;
const MAX_INLINE = 6 * 1024 * 1024; // images / scanned PDFs sent to the AI directly

export async function POST(request) {
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!file || typeof file !== "object" || !file.size) throw new Error("No file received.");
    if (file.size > MAX_BYTES) throw new Error("That file is over 15 MB.");

    const name = file.name || "file";
    const bytes = await file.arrayBuffer();
    const isPDF = file.type === "application/pdf" || /\.pdf$/i.test(name);
    const isImage = /^image\/(png|jpe?g|webp|heic|heif)$/i.test(file.type) || /\.(png|jpe?g|webp|heic)$/i.test(name);
    const isText = file.type.startsWith("text/") || /\.(txt|md|csv)$/i.test(name);

    if (isPDF) {
      const text = await pdfToText(bytes);
      if (text.length >= 100) return Response.json({ ok: true, name, kind: "pdf", text: text.slice(0, MAX_TEXT), truncated: text.length > MAX_TEXT });
      if (bytes.byteLength > MAX_INLINE) throw new Error("This PDF is scanned (no selectable text) and too big for FIVES to look at. Try a smaller one.");
      return Response.json({ ok: true, name, kind: "pdf-scan", text: "", mime: "application/pdf", data: Buffer.from(bytes).toString("base64") });
    }
    if (isImage) {
      if (bytes.byteLength > MAX_INLINE) throw new Error("That image is too big (max 6 MB).");
      const mime = file.type || "image/png";
      return Response.json({ ok: true, name, kind: "image", text: "", mime, data: Buffer.from(bytes).toString("base64") });
    }
    if (isText) {
      const text = new TextDecoder().decode(bytes);
      return Response.json({ ok: true, name, kind: "text", text: text.slice(0, MAX_TEXT), truncated: text.length > MAX_TEXT });
    }
    throw new Error("FIVES can read PDFs, images and text files. For Word or PowerPoint, use File → Save as PDF first.");
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 400 });
  }
}
