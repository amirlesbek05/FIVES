"use client";

// Sidebar (desktop) + compact top bar (small screens). The sidebar also lists your saved chats.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { listChats, renameChat, deleteChat, onChatsChanged } from "./chatStore";

export const LINKS = [
  { href: "/", label: "Today", sub: "What's due and what's next", icon: "grid" },
  { href: "/ask", label: "Ask FIVES", sub: "Plan, change and study", icon: "spark" },
  { href: "/courses", label: "Courses", sub: "Classes and deadlines", icon: "book" },
  { href: "/lab", label: "Test lab", sub: "Measure and improve FIVES", icon: "flask" },
  { href: "/settings", label: "Settings", sub: "Connections and preferences", icon: "gear" },
];

export function isActive(path, href) {
  return href === "/" ? path === "/" : path.startsWith(href);
}

export default function Nav() {
  const path = usePathname();
  const [name, setName] = useState("");
  useEffect(() => {
    fetch("/api/settings")
      .then((r) => r.json())
      .then((d) => d.ok && setName(d.settings.full_name || ""))
      .catch(() => null);
  }, []);
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");

  return (
    <>
      {/* desktop sidebar */}
      <aside className="hidden w-[290px] shrink-0 flex-col border-r border-zinc-800 bg-[#111111] md:flex">
        <Link href="/" className="flex h-16 shrink-0 items-center gap-2.5 border-b border-zinc-800 px-6">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/fives-owl.svg" alt="" className="h-[26px] w-auto" />
          <p className="text-[15px] font-semibold tracking-[0.28em] text-zinc-100">FIVES</p>
        </Link>
        <nav className="flex flex-1 flex-col gap-1 overflow-y-auto p-3">
          {LINKS.map((l) => (
            <NavItem key={l.href} {...l} active={isActive(path, l.href)} />
          ))}
          <ChatList path={path} />
        </nav>
        <Link href="/settings" className="flex shrink-0 items-center gap-3 border-t border-zinc-800 px-6 py-4">
          <span className="flex h-10 w-10 items-center justify-center rounded-full border border-zinc-800 bg-zinc-950 text-sm font-semibold text-zinc-300">
            {initials || <Icon name="spark" size={14} />}
          </span>
          <div className="min-w-0 leading-tight">
            <p className="truncate text-[15px] font-medium text-zinc-100">{name || "Add your name"}</p>
            <p className="text-sm text-zinc-500">Student</p>
          </div>
        </Link>
      </aside>

      {/* small screens */}
      <header className="sticky top-0 z-20 flex items-center gap-3 overflow-x-auto border-b border-zinc-800 bg-zinc-950 px-4 py-3 md:hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/fives-owl.svg" alt="FIVES" className="h-6 w-auto shrink-0" />
        {LINKS.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            className={`whitespace-nowrap rounded-lg px-2.5 py-1 text-sm ${isActive(path, l.href) ? "bg-zinc-900 text-zinc-50" : "text-zinc-400"}`}
          >
            {l.label}
          </Link>
        ))}
      </header>
    </>
  );
}

// ---------- saved chats ----------
function ChatList({ path }) {
  const router = useRouter();
  const params = useSearchParams();
  const openId = path === "/ask" ? params.get("c") : null;
  const [state, setState] = useState({ mode: null, chats: [] });
  const [editing, setEditing] = useState(null); // chat id being renamed
  const [confirming, setConfirming] = useState(null); // chat id waiting for "Delete?"

  useEffect(() => {
    let live = true;
    const load = () => listChats().then((d) => live && setState(d));
    load();
    const off = onChatsChanged(load);
    return () => {
      live = false;
      off();
    };
  }, []);

  if (!state.mode || (!state.chats.length && state.mode === "db")) return null;

  async function remove(id) {
    setConfirming(null);
    if (id === openId) router.push("/ask");
    await deleteChat(id);
  }

  return (
    <div className="mt-5 min-h-0">
      <div className="flex items-center justify-between px-3 pb-1.5">
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-zinc-500">Chats</p>
        <Link href="/ask" title="New chat" className="rounded-md p-1 text-zinc-500 hover:bg-[#1b1b1b] hover:text-zinc-100">
          <Icon name="plus" size={14} />
        </Link>
      </div>
      {state.chats.length === 0 && <p className="px-3 py-1 text-[13px] text-zinc-600">Your conversations will show up here.</p>}
      <ul className="space-y-0.5">
        {state.chats.map((c) => (
          <li key={c.id} className={`group relative flex items-center rounded-lg ${c.id === openId ? "bg-[#242424]" : "hover:bg-[#1b1b1b]"}`}>
            {editing === c.id ? (
              <RenameBox
                initial={c.title}
                onDone={(title) => {
                  setEditing(null);
                  if (title && title !== c.title) renameChat(c.id, title);
                }}
              />
            ) : confirming === c.id ? (
              <div className="flex w-full items-center justify-between px-3 py-2 text-[13px]">
                <span className="text-zinc-400">Delete this chat?</span>
                <span className="flex gap-1">
                  <button onClick={() => remove(c.id)} className="rounded-md px-2 py-0.5 text-red-400 hover:bg-red-950">
                    Delete
                  </button>
                  <button onClick={() => setConfirming(null)} className="rounded-md px-2 py-0.5 text-zinc-400 hover:bg-zinc-900">
                    Cancel
                  </button>
                </span>
              </div>
            ) : (
              <>
                <Link
                  href={`/ask?c=${c.id}`}
                  title={c.title}
                  className={`min-w-0 flex-1 truncate px-3 py-2 text-[14px] ${c.id === openId ? "text-zinc-50" : "text-zinc-300"}`}
                  onDoubleClick={(e) => {
                    e.preventDefault();
                    setEditing(c.id);
                  }}
                >
                  {c.title}
                </Link>
                <span className={`absolute right-1 flex gap-0.5 rounded-md pl-2 ${c.id === openId ? "bg-[#242424]" : "bg-[#1b1b1b]"} opacity-0 group-hover:opacity-100 focus-within:opacity-100`}>
                  <button onClick={() => setEditing(c.id)} title="Rename" className="rounded-md p-1.5 text-zinc-500 hover:text-zinc-100">
                    <Icon name="edit" size={13} />
                  </button>
                  <button onClick={() => setConfirming(c.id)} title="Delete" className="rounded-md p-1.5 text-zinc-500 hover:text-red-400">
                    <Icon name="trash" size={13} />
                  </button>
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
      {state.mode === "local" && state.chats.length > 0 && (
        <p className="px-3 pt-2 text-[11px] leading-snug text-zinc-600" title="Run supabase/chats.sql in Supabase to save chats to your database.">
          Saved in this browser only
        </p>
      )}
    </div>
  );
}

function RenameBox({ initial, onDone }) {
  const [value, setValue] = useState(initial);
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.select();
  }, []);
  return (
    <input
      ref={ref}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => onDone(value.trim())}
      onKeyDown={(e) => {
        if (e.key === "Enter") onDone(value.trim());
        if (e.key === "Escape") onDone(null);
      }}
      className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-[14px] text-zinc-100 outline-none"
      autoFocus
    />
  );
}

function NavItem({ href, label, sub, icon, active }) {
  return (
    <Link href={href} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 ${active ? "bg-[#242424]" : "hover:bg-[#1b1b1b]"}`}>
      <span
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${active ? "bg-teal-500 text-zinc-950" : "border border-zinc-800 bg-zinc-950 text-zinc-300"}`}
      >
        <Icon name={icon} size={17} />
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block text-[15px] font-medium text-zinc-100">{label}</span>
        <span className="mt-0.5 block truncate text-[13px] text-zinc-500">{sub}</span>
      </span>
    </Link>
  );
}

// Small line icons (stroke uses currentColor).
export function Icon({ name, className = "", size = 16 }) {
  const p = { fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round" };
  const paths = {
    sun: (
      <>
        <circle cx="12" cy="12" r="4" {...p} />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" {...p} />
      </>
    ),
    spark: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 17l.7 1.8 1.8.7-1.8.7L19 22l-.7-1.8-1.8-.7 1.8-.7z" {...p} />,
    book: <path d="M4 5.5A2.5 2.5 0 016.5 3H20v15H6.5A2.5 2.5 0 004 20.5zM4 20.5A2.5 2.5 0 006.5 23H20M8 7h8" {...p} />,
    briefcase: (
      <>
        <rect x="3" y="7" width="18" height="13" rx="2" {...p} />
        <path d="M9 7V5a2 2 0 012-2h2a2 2 0 012 2v2M3 13h18" {...p} />
      </>
    ),
    check: <path d="M9 11l3 3 8-8M20 12v6a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h9" {...p} />,
    gear: (
      <>
        <circle cx="12" cy="12" r="3" {...p} />
        <path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 01-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 010-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 014 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 010 4h-.1a1.7 1.7 0 00-1.5 1z" {...p} />
      </>
    ),
    clip: <path d="M21 11.5l-8.6 8.6a5 5 0 01-7.1-7.1l8.6-8.6a3.3 3.3 0 014.7 4.7l-8.6 8.6a1.7 1.7 0 01-2.4-2.4l8-8" {...p} />,
    mic: (
      <>
        <rect x="9" y="3" width="6" height="11" rx="3" {...p} />
        <path d="M5 11a7 7 0 0014 0M12 18v3" {...p} />
      </>
    ),
    send: <path d="M12 19V5M5 12l7-7 7 7" {...p} />,
    volume: <path d="M11 5L6 9H3v6h3l5 4zM15.5 8.5a5 5 0 010 7M18.5 5.5a9 9 0 010 13" {...p} />,
    mute: <path d="M11 5L6 9H3v6h3l5 4zM22 9l-6 6M16 9l6 6" {...p} />,
    plus: <path d="M12 5v14M5 12h14" {...p} />,
    flask: <path d="M9 3h6M10 3v6.5L4.6 18.2A1.8 1.8 0 006.1 21h11.8a1.8 1.8 0 001.5-2.8L14 9.5V3M7.5 15h9" {...p} />,
    calendar: (
      <>
        <rect x="3.5" y="5" width="17" height="15" rx="2.5" {...p} />
        <path d="M8 3v4M16 3v4M3.5 10h17" {...p} />
      </>
    ),
    file: <path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8zM14 3v5h5M9 13h6M9 17h4" {...p} />,
    search: (
      <>
        <circle cx="11" cy="11" r="6.5" {...p} />
        <path d="M20 20l-4.2-4.2" {...p} />
      </>
    ),
    trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" {...p} />,
    edit: <path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" {...p} />,
    grid: <path d="M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z" {...p} />,
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={`shrink-0 ${className}`} aria-hidden>
      {paths[name]}
    </svg>
  );
}
