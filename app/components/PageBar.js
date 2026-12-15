"use client";

// The thin header bar at the top of each page: page name on the left, FIVES's status on the right.
// Ask FIVES draws its own bar (with chat controls).

import { usePathname } from "next/navigation";
import { useRimaBusy } from "./busy";

const TITLES = [
  ["/courses", "Courses"],
  ["/syllabus", "Add a syllabus"],
  ["/lab", "Test lab"],
  ["/settings", "Settings"],
  ["/setup", "System check"],
  ["/", "Today"],
];

export default function PageBar() {
  const path = usePathname();
  const working = useRimaBusy();
  if (path.startsWith("/ask")) return null;
  const title = TITLES.find(([p]) => (p === "/" ? path === "/" : path.startsWith(p)))?.[1] || "";
  return (
    <div className="sticky top-0 z-10 flex h-16 shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-950/90 px-8 backdrop-blur">
      <p className="text-[17px] font-semibold text-zinc-100">{title}</p>
      <span className="flex items-center gap-2 text-sm text-zinc-500">
        <span className={`live-dot ${working ? "working" : ""}`} />
        {working ? "Working…" : "Ready"}
      </span>
    </div>
  );
}
