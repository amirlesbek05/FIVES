"use client";

// Ask FIVES: chat with the AI about anything in FIVES. It can look things up and make changes.
// The orb shows what FIVES is doing; voice can read answers aloud and the mic lets you talk.
// Every conversation is saved (see chatStore.js) and listed under "Chats" in the sidebar; /ask?c=<id> opens one.

import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import HoloSphere from "../components/HoloSphere";
import { useRimaBusy } from "../components/busy";
import { speak as sayAloud, voiceEnabled, setVoiceEnabled } from "../components/speech";
import { Icon } from "../components/Nav";
import { loadChat, saveChat, newChatId, makeTitle } from "../components/chatStore";

const ACTIONS = [
  { icon: "sun", title: "Daily briefing", sub: "What's due, today's to-dos, what's next", prompt: "Give me my daily briefing: what's due soon, my to-dos for today, and what I should focus on." },
  { icon: "calendar", title: "Plan my week", sub: "Spread work around your classes", prompt: "Look at my week and tell me how to spread my work around my classes and exams." },
  { icon: "file", title: "Analyze a file", sub: "Syllabus, notes, slides", file: true },
  { icon: "book", title: "Study help", sub: "Quiz me for my next exam", prompt: "What's my next exam? Help me study for it: give me a quick plan and quiz me." },
];

export default function AskPage() {
  return (
    <Suspense fallback={null}>
      <AskRima />
    </Suspense>
  );
}

function AskRima() {
  const router = useRouter();
  const params = useSearchParams();
  const urlId = params.get("c");
  const askNow = params.get("q"); // a question to send right away (from a FIVES suggestion)
  const asked = useRef(null);
  const chatId = useRef(null); // the chat on screen (null = a new chat that hasn't been sent yet)
  const [loadingChat, setLoadingChat] = useState(false);
  const [messages, setMessages] = useState([]); // {role, text, actions?, attachments?}
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [files, setFiles] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [voiceOn, setVoiceOn] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(false);
  const [canListen, setCanListen] = useState(false);
  const [hello, setHello] = useState("Hello");
  const bottom = useRef(null);
  const picker = useRef(null);
  const audio = useRef(null);
  const recog = useRef(null);

  const working = useRimaBusy();
  const orbState = listening ? "listening" : busy || uploading || working ? "thinking" : speaking ? "speaking" : "idle";

  // ---------- voice setting (kept on this computer) + greeting ----------
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- load once from browser storage
      setVoiceOn(voiceEnabled());
    } catch {
      /* storage unavailable */
    }
    setCanListen(Boolean(window.SpeechRecognition || window.webkitSpeechRecognition));
    const h = new Date().getHours();
    const part = h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
    setHello(part);
    fetch("/api/settings")
      .then((r) => r.json())
      .then((d) => d.ok && d.settings.full_name && setHello(`${part}, ${d.settings.full_name.split(/\s+/)[0]}`))
      .catch(() => null);
  }, []);
  // ---------- open the chat named in the address (?c=…), or start a new one ----------
  useEffect(() => {
    if (urlId === chatId.current) return; // the chat we just created ourselves
    audio.current?.stop?.();
    window.speechSynthesis?.cancel();
    let live = true;
    (async () => {
      const chat = urlId ? (setLoadingChat(true), await loadChat(urlId)) : null;
      if (!live) return;
      setLoadingChat(false);
      setSpeaking(false);
      setError("");
      setFiles([]);
      if (urlId && !chat) {
        router.replace("/ask"); // deleted or unknown chat
        return;
      }
      chatId.current = chat ? urlId : null;
      setMessages(chat && Array.isArray(chat.messages) ? chat.messages : []);
    })();
    return () => {
      live = false;
    };
  }, [urlId, router]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, busy]);

  function toggleVoice() {
    const next = !voiceOn;
    setVoiceOn(next);
    setVoiceEnabled(next);
    if (!next) stopSpeaking();
  }

  function newChat() {
    stopSpeaking();
    if (urlId) router.push("/ask");
    else {
      chatId.current = null;
      setMessages([]);
      setError("");
    }
  }

  // ---------- voice out ----------
  function stopSpeaking() {
    audio.current?.stop?.();
    if (typeof window !== "undefined") window.speechSynthesis?.cancel();
    setSpeaking(false);
  }

  function speak(text) {
    const clean = text
      .replace(/\*\*/g, "")
      .replace(/^#+\s/gm, "")
      .replace(/^\s*[-*•]\s+/gm, "")
      .replace(/\n+/g, ". ")
      .slice(0, 700);
    stopSpeaking();
    audio.current = sayAloud(clean, {
      onStart: () => setSpeaking(true),
      onEnd: () => setSpeaking(false),
    });
  }

  // ---------- voice in ----------
  function listen() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    if (listening) {
      recog.current?.stop();
      return;
    }
    stopSpeaking();
    const r = new SR();
    recog.current = r;
    r.lang = "en-US";
    r.interimResults = true;
    let finalText = "";
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalText += e.results[i][0].transcript;
        else interim += e.results[i][0].transcript;
      }
      setInput(finalText + interim);
    };
    r.onerror = () => setListening(false);
    r.onend = () => {
      setListening(false);
      if (finalText.trim()) send(finalText.trim());
    };
    setListening(true);
    r.start();
  }

  // ---------- files ----------
  async function attach(list) {
    const chosen = [...(list || [])].slice(0, 5);
    if (!chosen.length) return;
    setError("");
    setUploading(true);
    for (const f of chosen) {
      const form = new FormData();
      form.append("file", f);
      const d = await fetch("/api/chat/upload", { method: "POST", body: form })
        .then((r) => r.json())
        .catch((e) => ({ ok: false, error: e.message }));
      if (!d.ok) setError(`${f.name}: ${d.error}`);
      else setFiles((x) => [...x, d]);
    }
    setUploading(false);
  }

  // ---------- send ----------
  async function send(text) {
    let q = (text ?? input).trim();
    if ((!q && !files.length) || busy || uploading) return;
    if (!q) q = files.length === 1 ? "Here's a file." : "Here are some files.";
    setError("");
    setInput("");
    stopSpeaking();
    const next = [...messages, { role: "user", text: q, attachments: files }];
    setMessages(next);
    setFiles([]);
    setBusy(true);
    // first message of a new chat: give it an id + title and put it in the address bar
    let id = chatId.current;
    const isNew = !id;
    if (isNew) {
      id = newChatId();
      chatId.current = id;
      router.replace(`/ask?c=${id}`, { scroll: false });
    }
    saveChat({ id, title: isNew ? makeTitle(q, files) : undefined, messages: next });
    try {
      const d = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next.map(({ role, text, attachments }) => ({ role, text, attachments })) }),
      }).then((r) => r.json());
      if (!d.ok) throw new Error(d.error);
      const done = [...next, { role: "assistant", text: d.reply || "(no answer)", actions: d.actions }];
      if (chatId.current === id) setMessages(done); // (unless you switched to another chat meanwhile)
      saveChat({ id, messages: done });
      if (voiceEnabled() && d.reply && chatId.current === id) speak(d.reply);
    } catch (e) {
      if (chatId.current === id) {
        setError(e.message);
        setMessages(next.slice(0, -1));
        setInput(q);
        setFiles(next[next.length - 1].attachments || []);
      }
    } finally {
      setBusy(false);
    }
  }

  // opened from a FIVES suggestion ("/ask?q=…"): send that question straight away
  useEffect(() => {
    if (!askNow || urlId || asked.current === askNow) return;
    const t = setTimeout(() => {
      asked.current = askNow;
      send(askNow);
    }, 50);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once per new question
  }, [askNow, urlId]);

  const empty = messages.length === 0 && !loadingChat;
  const statusText = { idle: "Ready to assist", thinking: "Thinking", speaking: "Speaking", listening: "Listening" }[orbState];

  return (
    <main
      className="relative flex w-full flex-1 flex-col"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        attach(e.dataTransfer.files);
      }}
    >
      <input
        ref={picker}
        type="file"
        multiple
        accept=".pdf,.txt,.md,.csv,image/*,application/pdf"
        className="hidden"
        onChange={(e) => {
          attach(e.target.files);
          e.target.value = "";
        }}
      />

      {/* header bar */}
      <div className="sticky top-0 z-10 flex h-16 shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-950/90 px-8 backdrop-blur">
        <div className="flex items-center gap-3">
          <HoloSphere size={34} state={orbState} />
          <div className="leading-tight">
            <p className="text-[13px] font-semibold tracking-[0.2em] text-zinc-100">FIVES</p>
            <p className={`text-xs ${orbState === "idle" ? "text-zinc-500" : "text-teal-300"}`}>{statusText}</p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <IconButton onClick={toggleVoice} title={voiceOn ? "Voice on: FIVES reads answers aloud" : "Voice off"} active={voiceOn}>
            <Icon name={voiceOn ? "volume" : "mute"} />
          </IconButton>
          {(messages.length > 0 || urlId) && (
            <button onClick={newChat} className="flex items-center gap-1.5 rounded-full px-3 py-2 text-sm text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100">
              <Icon name="plus" size={14} /> New chat
            </button>
          )}
        </div>
      </div>

      {/* conversation */}
      <div className="mx-auto w-full max-w-3xl flex-1 px-8 pt-8 pb-4">
        {empty ? (
          <div className="fade-in flex flex-col items-center pt-[4vh] text-center">
            <HoloSphere size={200} state={orbState} />
            <h1 className="mt-6 text-[28px] font-semibold tracking-tight text-zinc-100">{hello}.</h1>
            <p className="mt-1 text-base text-zinc-500">How can I help you today?</p>
            <span className="mt-5 flex items-center gap-2.5 rounded-full bg-zinc-900 px-3.5 py-1.5 text-[13px] text-zinc-400">
              <span className="wave flex items-center gap-[3px]" data-active={orbState !== "idle"}>
                <span />
                <span />
                <span />
                <span />
                <span />
              </span>
              {statusText}
              {orbState !== "idle" && "…"}
            </span>
            <div className="mt-10 grid w-full grid-cols-2 gap-2.5 lg:grid-cols-4">
              {ACTIONS.map((a) => (
                <button
                  key={a.title}
                  onClick={() => (a.file ? picker.current?.click() : send(a.prompt))}
                  className="group flex flex-col items-start justify-start rounded-2xl border border-zinc-800 bg-zinc-950 p-4 text-left hover:bg-zinc-900"
                >
                  <Icon name={a.icon} size={18} className="text-zinc-400" />
                  <p className="mt-3 text-sm font-medium text-zinc-100">{a.title}</p>
                  <p className="mt-1 text-xs leading-snug text-zinc-500 group-hover:text-zinc-400">{a.sub}</p>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {messages.map((m, i) =>
              m.role === "user" ? (
                <div key={i} className="flex justify-end">
                  <div className="max-w-[78%] rounded-[22px] bg-zinc-800 px-5 py-3 text-[15px] text-zinc-100">
                    {m.attachments?.length > 0 && (
                      <div className="mb-1.5 flex flex-wrap gap-1.5">
                        {m.attachments.map((a, j) => (
                          <span key={j} className="flex items-center gap-1 rounded-md bg-white/10 px-2 py-0.5 text-xs text-zinc-200">
                            <Icon name="clip" size={12} /> {a.name}
                          </span>
                        ))}
                      </div>
                    )}
                    {m.text}
                  </div>
                </div>
              ) : (
                <div key={i} className="fade-in flex">
                  <div className="min-w-0 max-w-[88%] rounded-[22px] bg-zinc-900 px-5 py-3.5 text-[15px] leading-relaxed text-zinc-200">
                    <Formatted text={m.text} />
                    {m.actions?.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {m.actions.map((a, j) => (
                          <span key={j} className="rounded-full border border-zinc-800 bg-zinc-950 px-2.5 py-0.5 text-xs text-zinc-400">
                            ✓ {a}
                          </span>
                        ))}
                      </div>
                    )}
                    {voiceOn && (
                      <button onClick={() => speak(m.text)} className="mt-2 flex items-center gap-1 text-xs text-zinc-500 hover:text-teal-300">
                        <Icon name="volume" size={12} /> Play
                      </button>
                    )}
                  </div>
                </div>
              )
            )}
            {busy && (
              <div className="flex items-center gap-2.5 pl-1">
                <HoloSphere size={30} state="thinking" />
                <span className="shimmer text-sm">Thinking…</span>
              </div>
            )}
          </div>
        )}
        {error && <p className="mt-4 text-sm text-red-400">{error}</p>}
        <div ref={bottom} />
      </div>

      {/* input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
        className="sticky bottom-0 mx-auto w-full max-w-3xl bg-gradient-to-t from-zinc-950 from-75% to-transparent px-8 pt-4 pb-6"
      >
        {(files.length > 0 || uploading) && (
          <div className="mb-2 flex flex-wrap gap-1.5 px-2">
            {files.map((f, i) => (
              <span key={i} className="flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-950 px-3 py-1 text-xs text-zinc-300">
                <Icon name="clip" size={12} /> {f.name}
                {f.truncated && <span className="text-teal-300">· partly read</span>}
                <button type="button" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))} className="text-zinc-500 hover:text-red-400">
                  ×
                </button>
              </span>
            ))}
            {uploading && <span className="shimmer text-xs">Reading file…</span>}
          </div>
        )}
        <div
          className={`flex items-center gap-1 rounded-full border bg-zinc-950 py-1.5 pr-1.5 pl-1.5 shadow-[0_2px_10px_rgba(0,0,0,0.04)] ${
            dragging ? "border-zinc-400" : "border-zinc-800 focus-within:border-zinc-700"
          }`}
        >
          <button
            type="button"
            onClick={() => picker.current?.click()}
            title="Attach a PDF, image or text file"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <Icon name="plus" size={16} />
          </button>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={listening ? "Listening…" : files.length ? "What should FIVES do with this?" : "Message FIVES"}
            className="min-w-0 flex-1 bg-transparent px-2 py-2 text-[15px] text-zinc-100 outline-none placeholder:text-zinc-500"
            autoFocus
          />
          {canListen && (
            <IconButton onClick={listen} title={listening ? "Stop listening" : "Talk to FIVES"} active={listening}>
              <Icon name="mic" />
            </IconButton>
          )}
          <button
            disabled={busy || uploading || (!input.trim() && !files.length)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-500 text-zinc-950 hover:bg-teal-400 disabled:bg-zinc-800 disabled:text-zinc-500"
            title="Send"
          >
            <Icon name="send" size={16} />
          </button>
        </div>
      </form>
    </main>
  );
}

function IconButton({ children, onClick, title, active }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${active ? "bg-zinc-900 text-teal-300" : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"}`}
    >
      {children}
    </button>
  );
}

// Light formatting for answers: **bold**, bullet lines, numbered lines, headings, paragraphs.
function Formatted({ text }) {
  const lines = text.split("\n");
  return (
    <div className="space-y-1.5">
      {lines.map((line, i) => {
        const bullet = line.match(/^\s*[-*•]\s+(.*)/);
        const numbered = line.match(/^\s*(\d+)[.)]\s+(.*)/);
        if (!line.trim()) return <div key={i} className="h-1" />;
        if (bullet)
          return (
            <p key={i} className="flex gap-2.5 pl-0.5">
              <span className="mt-[10px] h-1 w-1 shrink-0 rounded-full bg-zinc-400" />
              <span>{bold(bullet[1])}</span>
            </p>
          );
        if (numbered)
          return (
            <p key={i} className="flex gap-2 pl-0.5">
              <span className="text-zinc-500">{numbered[1]}.</span>
              <span>{bold(numbered[2])}</span>
            </p>
          );
        if (/^#{1,3}\s/.test(line)) return <p key={i} className="pt-2 font-semibold text-zinc-100">{bold(line.replace(/^#+\s/, ""))}</p>;
        return <p key={i}>{bold(line)}</p>;
      })}
    </div>
  );
}

function bold(s) {
  return s.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? (
      <strong key={i} className="font-semibold text-zinc-50">
        {part.slice(2, -2)}
      </strong>
    ) : (
      part
    )
  );
}
