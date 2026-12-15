// POST /api/syllabus/extract
// Accepts a syllabus PDF (or .txt, or pasted text), and returns what the AI found.
// Nothing is saved here. You review it first, then /api/courses saves it.

import { pdfToText, extractSyllabus } from "@/lib/syllabus";

const MAX_BYTES = 15 * 1024 * 1024; // 15 MB

export async function POST(request) {
  let form;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ ok: false, error: "Couldn't read the upload. Try again." }, { status: 400 });
  }

  const file = form.get("file");
  const pasted = (form.get("text") || "").toString().trim();
  let text = "";
  let pdfBase64 = null;
  let fileName = null;

  try {
    if (file && typeof file === "object" && file.size > 0) {
      fileName = file.name;
      if (file.size > MAX_BYTES) {
        return Response.json({ ok: false, error: "That file is over 15 MB. Try a smaller PDF." }, { status: 413 });
      }
      const bytes = await file.arrayBuffer();
      const isPDF = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
      const isText = file.type.startsWith("text/") || /\.(txt|md)$/i.test(file.name);

      if (isPDF) {
        text = await pdfToText(bytes);
        // Scanned PDFs have no readable text, so let the AI look at the PDF itself.
        if (text.length < 100) pdfBase64 = Buffer.from(bytes).toString("base64");
      } else if (isText) {
        text = new TextDecoder().decode(bytes);
      } else {
        return Response.json(
          { ok: false, error: "FIVES reads PDF or .txt files for now. For Word files, use File → Save as PDF first." },
          { status: 415 }
        );
      }
    } else if (pasted) {
      text = pasted;
    } else {
      return Response.json({ ok: false, error: "Upload a syllabus PDF or paste the text." }, { status: 400 });
    }

    const result = await extractSyllabus({ text, pdfBase64 });
    return Response.json({ ok: true, fileName, syllabus_text: text, ...result });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 502 });
  }
}
