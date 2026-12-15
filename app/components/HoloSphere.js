"use client";

// FIVES's core: Amir's own glowing animations, with transparent backgrounds.
//   idle      → idle animation
//   thinking  → idle animation with a slow heartbeat pulse (working: answering, reading a syllabus, syncing…)
//   speaking  → speaking animation (+ a light bounce with the voice's loudness)
//   listening → idle, a little brighter
//
// Smoothness: Chrome, Edge and Firefox play the animations as transparent VP9 videos, which the
// graphics chip decodes (much smoother than animated images). Safari can't show transparent WebM,
// so it falls back to animated WebP. Small copies (sidebar, headers) use 128px versions, and only
// the animation on screen keeps playing.
// `still` shows a single frame (used for many small copies, like chat avatars).

import { useEffect, useRef, useSyncExternalStore } from "react";

// How fast the core animates (1 = the original GIFs). The animated-WebP fallback files are encoded at this speed too.
const SPEED = 1.8;

// Speaking effects: the core glows, brightens and bounces with each syllable, and faint sound
// rings ripple out on louder words. Set to false to go back to the plain speaking animation.
const SPEAK_FX = true;

const noop = () => () => {};
function canPlayAlphaWebm() {
  if (typeof document === "undefined") return false;
  const ua = navigator.userAgent;
  const safari = /Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\/|Firefox\//.test(ua);
  if (safari) return false;
  return document.createElement("video").canPlayType('video/webm; codecs="vp9"') !== "";
}

function sources(small) {
  const px = small ? 128 : 400;
  return {
    video: { idle: `/core/vid-idle-${px}.webm`, speaking: `/core/vid-speak-${px}.webm` },
    image: small
      ? { idle: "/core/sm-idle.webp", speaking: "/core/sm-speak.webp" }
      : { idle: "/rima-idle.webp", speaking: "/rima-speak.webp" },
  };
}

export default function HoloSphere({ size = 300, state = "idle", still = false, className = "" }) {
  const wrap = useRef(null);
  const vids = useRef({});
  const ringsRef = useRef(null);
  const useVideo = useSyncExternalStore(noop, canPlayAlphaWebm, () => false);
  const show = state === "speaking" ? "speaking" : "idle";
  const small = size <= 64;
  const src = sources(small);

  // play only the animation on screen; pause the other once it has faded out
  useEffect(() => {
    if (!useVideo) return;
    const on = vids.current[show];
    const off = vids.current[show === "idle" ? "speaking" : "idle"];
    on?.play?.().catch(() => {});
    const t = setTimeout(() => off?.pause?.(), 500);
    return () => clearTimeout(t);
  }, [show, useVideo]);

  // speaking: scale gently with the voice's loudness (or a natural bounce if loudness isn't available)
  useEffect(() => {
    const el = wrap.current;
    if (!el || state !== "speaking") return;
    let raf = 0;
    let smooth = 0;
    let lastRing = -1e9;
    let base = 0;
    const rings = size > 64 ? ringsRef.current : null;
    const tick = (t) => {
      const live = window.__rimaVoice;
      const fresh = live && performance.now() - live.at < 250;
      const target = fresh
        ? Math.min(1, live.level * 3.2)
        : 0.3 + 0.3 * Math.abs(Math.sin(t / 140)) * (0.6 + 0.4 * Math.sin(t / 470));
      smooth += (target - smooth) * 0.35;
      base += (smooth - base) * 0.04;
      el.style.setProperty("--lvl", smooth.toFixed(3));
      // a faint ring on each louder beat (big copies only; at most a few at once)
      if (SPEAK_FX && rings && smooth > base + 0.1 && smooth > 0.3 && t - lastRing > 800 && rings.childElementCount < 2) {
        lastRing = t;
        const r = document.createElement("span");
        r.className = "core-ring";
        r.addEventListener("animationend", () => r.remove());
        rings.appendChild(r);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      el.style.setProperty("--lvl", "0");
      rings?.replaceChildren();
    };
  }, [state, size]);

  const box = { width: size, height: size };
  if (still) {
    return (
      <span aria-hidden className={`relative inline-block shrink-0 ${className}`} style={box}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/rima-still.png" alt="" className="absolute inset-0 h-full w-full object-contain" />
      </span>
    );
  }

  const layer = (key) => `core-layer absolute inset-0 h-full w-full object-contain ${show === key ? "opacity-100" : "opacity-0"}`;

  return (
    <span ref={wrap} aria-hidden data-state={state} className={`rima-core ${SPEAK_FX ? "fx" : ""} relative inline-block shrink-0 ${className}`} style={box}>
      {SPEAK_FX && <span className="core-glow" />}
      {SPEAK_FX && <span ref={ringsRef} className="pointer-events-none absolute inset-0" />}
      {useVideo ? (
        ["idle", "speaking"].map((k) => (
          <video
            key={k}
            ref={(el) => {
              vids.current[k] = el;
            }}
            src={src.video[k]}
            poster={k === "idle" ? "/rima-still.png" : undefined}
            muted
            loop
            onLoadedMetadata={(e) => {
              e.currentTarget.defaultPlaybackRate = SPEED;
              e.currentTarget.playbackRate = SPEED;
            }}
            playsInline
            autoPlay={k === "idle"}
            preload={k === "idle" ? "auto" : "metadata"}
            className={layer(k)}
          />
        ))
      ) : (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src.image.idle} alt="" decoding="async" className={layer("idle")} />
          {show === "speaking" && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={src.image.speaking} alt="" decoding="async" className={`${layer("speaking")} fade-in`} />
          )}
        </>
      )}
    </span>
  );
}
