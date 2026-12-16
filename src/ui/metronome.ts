import { config } from "../config";
import { h } from "./h";
import { icon } from "./icons";
import type { TodayPort } from "./ports";
import { createScheduler, type MetronomeScheduler } from "./metronomeScheduler";

export interface ClickOsc {
  type?: string;
  frequency: { value: number };
  connect(n: unknown): unknown;
  start(t: number): void;
  stop(t: number): void;
}
export interface ClickGain {
  gain: { value: number };
  connect(n: unknown): unknown;
}
export interface MetronomeAudioContext {
  currentTime: number;
  destination: unknown;
  createOscillator(): ClickOsc;
  createGain(): ClickGain;
  resume?(): Promise<void> | void;
  close(): Promise<void> | void;
}
export interface MetronomeEnv {
  audioSession?: { type: string };
  createAudioContext?: () => MetronomeAudioContext;
  /** Repeating callback; returns cancel. */
  every: (fn: () => void, ms: number) => () => void;
  /** Reports page visibility changes; returns unsubscribe. */
  onVisible: (cb: (visible: boolean) => void) => () => void;
}

/** deck: big keys for the music stand; strip: one compact line between hairlines when nothing else is running. */
export type MetronomeLayout = "deck" | "strip";

export interface MetronomePanel {
  el: HTMLElement;
  setLayout(layout: MetronomeLayout): void;
  playing(): boolean;
  bpm(): number;
  dispose(): void;
}

/**
 * The metronome owns its own AudioContext, created and resumed inside the Play tap (iOS needs a gesture).
 * Going to the background stops it and closes the context; the user presses Play again (fresh gesture).
 */
export function createMetronomePanel(opts: {
  port: Pick<TodayPort, "getTempo" | "setTempo">;
  env: MetronomeEnv;
  layout?: MetronomeLayout;
  /** Called after play/stop changes, so the host can switch its layout. */
  onChange?: () => void;
}): MetronomePanel {
  const { port, env } = opts;
  const m = config.metronome;
  if (env.audioSession) env.audioSession.type = "playback";

  let bpm = m.defaultBpm;
  let touched = false;
  let wasPlaying = false;
  let disposed = false;
  let ctx: MetronomeAudioContext | null = null;
  let sched: MetronomeScheduler | null = null;

  const clamp = (n: number) => Math.min(m.maxBpm, Math.max(m.minBpm, Math.round(n)));

  const closeCtx = () => {
    const c = ctx;
    ctx = null;
    try {
      void Promise.resolve(c?.close()).catch(() => {});
    } catch {
      /* ignore */
    }
  };

  const click = (time: number) => {
    const c = ctx;
    if (!c) return;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.frequency.value = m.clickHz;
    gain.gain.value = 0.5;
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(time);
    osc.stop(time + m.clickMs / 1000);
  };

  const noteEl = h("span", { class: "metro-note", "aria-hidden": "true" }, "\u2669");
  const eqEl = h("span", { class: "metro-eq", "aria-hidden": "true" }, "=");
  const numEl = h("span", { class: "metro-num" });
  const unitEl = h("span", { class: "sr-only" }, " BPM");
  const bpmEl = h("span", { class: "metro-bpm" }, noteEl, eqEl, numEl, unitEl);
  const playBtn = h("button", { type: "button", class: "metro-play", onClick: () => (sched?.running() ? stop() : play()) });
  const decBtn = h("button", { type: "button", class: "metro-step", "aria-label": "Decrease tempo", onClick: () => nudge(-m.step) }, "\u2212");
  const incBtn = h("button", { type: "button", class: "metro-step", "aria-label": "Increase tempo", onClick: () => nudge(m.step) }, "+");
  const slider = h("input", {
    type: "range",
    class: "metro-slider",
    "aria-label": "Tempo",
    min: m.minBpm,
    max: m.maxBpm,
    step: m.step,
    onInput: () => setBpm(Number(slider.value)),
    onChange: () => commit(),
  });
  const errorEl = h("p", { class: "metro-error", "aria-live": "assertive" });
  const tempoRow = h("div", { class: "metro-tempo", role: "group", "aria-label": "Tempo" }, decBtn, bpmEl, incBtn);
  const playRow = h("div", { class: "metro-playrow" }, slider, playBtn);
  const el = h("section", { class: "metronome", "aria-label": "Metronome", "data-layout": opts.layout ?? "deck" }, tempoRow, playRow, errorEl);

  const sync = () => {
    numEl.textContent = String(bpm);
    slider.value = String(bpm);
    slider.setAttribute("aria-valuetext", `${bpm} BPM`);
    decBtn.disabled = bpm <= m.minBpm;
    incBtn.disabled = bpm >= m.maxBpm;
    const on = sched?.running() ?? false;
    playBtn.setAttribute("aria-label", on ? "Stop metronome" : "Start metronome");
    playBtn.setAttribute("aria-pressed", String(on));
    playBtn.replaceChildren(icon(on ? "stop" : "play"));
    el.classList.toggle("playing", on);
    if (on !== wasPlaying) {
      wasPlaying = on;
      opts.onChange?.();
    }
  };
  const setBpm = (n: number) => {
    touched = true;
    bpm = clamp(n);
    sync();
  };
  const commit = () => {
    errorEl.textContent = "";
    port.setTempo(bpm).catch((e: unknown) => {
      if (!disposed) errorEl.textContent = e instanceof Error ? e.message : "Could not save tempo";
    });
  };
  const nudge = (d: number) => {
    const before = bpm;
    setBpm(bpm + d);
    if (bpm !== before) commit();
  };

  const stop = () => {
    sched?.stop();
    sched = null;
    closeCtx();
    sync();
  };
  const play = () => {
    if (sched?.running() || !env.createAudioContext) return;
    try {
      ctx = env.createAudioContext();
    } catch {
      ctx = null;
      return;
    }
    void Promise.resolve(ctx.resume?.()).catch(() => {});
    const c = ctx;
    sched = createScheduler({
      audioNow: () => c.currentTime,
      schedule: click,
      every: env.every,
      bpm: () => bpm,
      lookaheadMs: m.lookaheadMs,
      tickMs: m.tickMs,
    });
    sched.start();
    sync();
  };

  const offVisible = env.onVisible((visible) => {
    if (!visible && sched?.running()) stop();
  });

  sync();
  void port
    .getTempo()
    .then((b) => {
      if (disposed || touched) return;
      bpm = clamp(b);
      sync();
    })
    .catch(() => {});

  return {
    el,
    setLayout: (layout) => {
      el.dataset.layout = layout;
    },
    playing: () => sched?.running() ?? false,
    bpm: () => bpm,
    dispose() {
      disposed = true;
      offVisible();
      stop();
    },
  };
}

/** Real browser environment; audio is optional. */
export function browserMetronomeEnv(): MetronomeEnv {
  const nav = (typeof navigator !== "undefined" ? navigator : {}) as Navigator & { audioSession?: { type: string } };
  const g = globalThis as unknown as {
    AudioContext?: new () => MetronomeAudioContext;
    webkitAudioContext?: new () => MetronomeAudioContext;
  };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  return {
    audioSession: nav.audioSession,
    createAudioContext: Ctor ? () => new Ctor() : undefined,
    every: (fn, ms) => {
      const id = setInterval(fn, ms);
      return () => clearInterval(id);
    },
    onVisible: (cb) => {
      const hnd = () => cb(document.visibilityState === "visible");
      document.addEventListener("visibilitychange", hnd);
      return () => document.removeEventListener("visibilitychange", hnd);
    },
  };
}
