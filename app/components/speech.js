"use client";

// FIVES's voice: ElevenLabs through /api/voice when it's set up, otherwise the Mac's built-in voice.
// Browsers only allow sound after you've clicked or pressed a key on the page, so if playback is
// blocked we call onBlocked() and start automatically on your next click or key press.

// ---------- voice on/off (one setting for the whole app; on unless you turned it off) ----------
const VOICE_KEY = "rima-voice-on";
export function voiceEnabled() {
  try {
    return localStorage.getItem(VOICE_KEY) !== "0";
  } catch {
    return true;
  }
}
export function setVoiceEnabled(on) {
  try {
    localStorage.setItem(VOICE_KEY, on ? "1" : "0");
  } catch {
    /* storage unavailable */
  }
  if (!on) window.speechSynthesis?.cancel();
  window.dispatchEvent(new Event("fives-voice-changed"));
}
/** True while FIVES is talking (anywhere in the app), so it doesn't talk over itself. */
export function isSpeaking() {
  return typeof window !== "undefined" && Boolean(window.__fivesSpeaking);
}

/** Best installed voice: Apple's downloadable "Premium" / "Enhanced" voices sound far more natural. */
export function pickVoice(voices) {
  const en = voices.filter((v) => v.lang?.startsWith("en"));
  const find = (fn) => en.find(fn);
  return (
    find((v) => v.lang === "en-GB" && /premium/i.test(v.name)) ||
    find((v) => v.lang === "en-GB" && /enhanced/i.test(v.name)) ||
    find((v) => /premium/i.test(v.name)) ||
    find((v) => /enhanced/i.test(v.name)) ||
    find((v) => /Daniel|Arthur|Oliver/.test(v.name) && v.lang === "en-GB") ||
    find((v) => v.lang === "en-GB") ||
    en[0] ||
    null
  );
}

// Shares how loud FIVES's voice is right now (0–1) so the core can bounce along with it.
let audioCtx = null;
function trackLoudness(el) {
  try {
    audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
    audioCtx.resume?.();
    const src = audioCtx.createMediaElementSource(el);
    const an = audioCtx.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    an.connect(audioCtx.destination);
    const data = new Uint8Array(an.fftSize);
    const tick = () => {
      if (el.paused || el.ended) return;
      an.getByteTimeDomainData(data);
      let sum = 0;
      for (const v of data) sum += ((v - 128) / 128) ** 2;
      window.__rimaVoice = { level: Math.sqrt(sum / data.length), at: performance.now() };
      requestAnimationFrame(tick);
    };
    el.addEventListener("play", () => requestAnimationFrame(tick));
  } catch {
    /* loudness not available; the core uses its built-in bounce */
  }
}

export function speak(text, { quality = false, onStart, onProgress, onEnd, onBlocked, onFallback } = {}) {
  let audio = null;
  let stopped = false;
  let waiting = null;

  window.__fivesSpeaking = true;
  const finish = () => {
    window.__fivesSpeaking = false;
    onProgress?.(1);
    onEnd?.();
  };
  const afterGesture = (fn) => {
    onBlocked?.();
    waiting = () => {
      cleanup();
      fn();
    };
    const cleanup = () => {
      window.removeEventListener("pointerdown", waiting, true);
      window.removeEventListener("keydown", waiting, true);
    };
    window.addEventListener("pointerdown", waiting, true);
    window.addEventListener("keydown", waiting, true);
  };

  function playAudio() {
    audio
      .play()
      .then(() => onStart?.())
      .catch((e) => (e?.name === "NotAllowedError" ? afterGesture(playAudio) : finish()));
  }

  function browserVoice() {
    const synth = window.speechSynthesis;
    if (!synth) return finish();
    const go = () => {
      synth.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const voices = synth.getVoices();
      u.voice = pickVoice(voices);
      u.rate = 1;
      u.pitch = 0.95;
      u.onstart = () => onStart?.();
      u.onboundary = (e) => onProgress?.(e.charIndex / text.length);
      u.onend = u.onerror = finish;
      synth.speak(u);
    };
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) afterGesture(go);
    else go();
  }

  fetch("/api/voice", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, quality }) })
    .then(async (res) => {
      if (stopped) return;
      if (res.status !== 200) {
        onFallback?.(res.headers.get("x-voice-error") || "ElevenLabs isn't set up");
        return browserVoice();
      }
      const url = URL.createObjectURL(await res.blob());
      audio = new Audio(url);
      trackLoudness(audio);
      audio.ontimeupdate = () => audio.duration && onProgress?.(audio.currentTime / audio.duration);
      audio.onended = () => {
        URL.revokeObjectURL(url);
        finish();
      };
      audio.onerror = finish;
      playAudio();
    })
    .catch(() => {
      if (stopped) return;
      onFallback?.("Couldn't reach FIVES's voice service");
      browserVoice();
    });

  return {
    stop() {
      stopped = true;
      window.__fivesSpeaking = false;
      audio?.pause();
      window.speechSynthesis?.cancel();
      if (waiting) {
        window.removeEventListener("pointerdown", waiting, true);
        window.removeEventListener("keydown", waiting, true);
      }
    },
  };
}
