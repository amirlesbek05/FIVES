"use client";

// One shared "FIVES is working" signal for the whole app.
// Any call to FIVES's server that changes or computes something (POST/PATCH/DELETE), or any
// lookup that takes more than a moment, counts as work. While work is going on, every sphere
// switches to its thinking animation.

import { useSyncExternalStore } from "react";

let active = 0;
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());

// Calls that shouldn't count as "thinking" (speaking has its own animation).
const IGNORE = ["/api/voice"];
const SLOW_GET_MS = 450;

function install() {
  if (typeof window === "undefined" || window.__rimaBusyInstalled) return;
  window.__rimaBusyInstalled = true;
  const original = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = typeof input === "string" ? input : input?.url || "";
    const method = (init?.method || (typeof input === "object" && input?.method) || "GET").toUpperCase();
    const path = url.startsWith("http") ? new URL(url).pathname : url;
    if (!path.startsWith("/api/") || IGNORE.some((p) => path.startsWith(p))) return original(input, init);

    let counted = false;
    const begin = () => {
      counted = true;
      active++;
      emit();
    };
    // actions count right away; plain lookups only if they're slow
    const timer = method === "GET" ? setTimeout(begin, SLOW_GET_MS) : (begin(), null);
    const end = () => {
      clearTimeout(timer);
      if (counted) {
        active = Math.max(0, active - 1);
        emit();
      }
    };
    return original(input, init).then(
      (res) => {
        // streamed answers (like the Test lab) stay "working" until the stream finishes
        if (res.body && (res.headers.get("content-type") || "").includes("ndjson")) {
          const [a, b] = res.body.tee();
          const reader = b.getReader();
          (function drain() {
            reader.read().then(({ done }) => (done ? end() : drain()), end);
          })();
          return new Response(a, { status: res.status, statusText: res.statusText, headers: res.headers });
        }
        end();
        return res;
      },
      (err) => {
        end();
        throw err;
      }
    );
  };
}
install();

function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** true while FIVES is doing work anywhere in the app */
export function useRimaBusy() {
  return useSyncExternalStore(
    subscribe,
    () => active > 0,
    () => false
  );
}
