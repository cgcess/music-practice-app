// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { config } from "../src/config";
import { createMetronomePanel, type MetronomeAudioContext, type MetronomeEnv, type MetronomePanel } from "../src/ui/metronome";

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

let panels: MetronomePanel[] = [];
afterEach(() => {
  for (const p of panels) p.dispose();
  panels = [];
  document.body.replaceChildren();
});

function rig(saved = 100, savedPattern: boolean[] = [true, true, true, true]) {
  const log = { created: 0, resumed: 0, closed: 0, clicks: [] as number[], saves: [] as number[], patterns: [] as { beats: number; pattern: boolean[] }[], intervals: 0, cancelled: 0 };
  let now = 5;
  let tick: (() => void) | null = null;
  let vis: ((v: boolean) => void) | null = null;
  const env: MetronomeEnv = {
    audioSession: { type: "auto" },
    createAudioContext: () => {
      log.created++;
      const c: MetronomeAudioContext = {
        get currentTime() {
          return now;
        },
        destination: {},
        createOscillator: () => ({
          frequency: { value: 0 },
          connect: () => {},
          start: (t: number) => log.clicks.push(t),
          stop: () => {},
        }),
        createGain: () => ({ gain: { value: 0 }, connect: () => {} }),
        resume: () => {
          log.resumed++;
        },
        close: () => {
          log.closed++;
        },
      };
      return c;
    },
    every: (fn) => {
      log.intervals++;
      tick = fn;
      return () => {
        log.cancelled++;
        tick = null;
      };
    },
    onVisible: (cb) => {
      vis = cb;
      return () => {
        vis = null;
      };
    },
  };
  let failSave: Error | null = null;
  const port = {
    getTempo: async () => saved,
    setTempo: async (b: number) => {
      if (failSave) throw failSave;
      log.saves.push(b);
    },
    getPattern: async () => ({ beats: savedPattern.length, pattern: [...savedPattern] }),
    setPattern: async (beats: number, pattern: boolean[]) => {
      log.patterns.push({ beats, pattern });
    },
  };
  const panel = createMetronomePanel({ port, env });
  panels.push(panel);
  document.body.replaceChildren(panel.el);
  return {
    panel,
    log,
    env,
    advance: (ms: number) => {
      now += ms / 1000;
      tick?.();
    },
    hide: () => vis?.(false),
    show: () => vis?.(true),
    failWith: (e: Error) => (failSave = e),
  };
}
const q = <T extends Element>(s: string) => document.querySelector(s) as T;
const bpmText = () => q(".metro-num").textContent;
const slider = () => q<HTMLInputElement>(".metro-slider");

describe("metronome panel", () => {
  it("is always open: tempo keys, a note = tempo readout and play; no toggle", async () => {
    const r = rig();
    await flush();
    expect(document.querySelector(".metro-toggle")).toBeNull();
    expect(document.querySelector("[aria-expanded]")).toBeNull();
    expect(bpmText()).toBe("100");
    expect(q(".metro-bpm").textContent).toBe("\u2669=100 BPM");
    expect(q<HTMLElement>(".metro-play").getAttribute("aria-label")).toBe("Start metronome");
    expect(q<HTMLElement>(".metronome").dataset.layout).toBe("deck");
    for (const b of document.querySelectorAll<HTMLElement>(".metro-step")) expect(b.hidden).toBe(false);
    expect(r.panel.playing()).toBe(false);
  });

  it("setLayout switches between deck and strip, and onChange reports play and stop", async () => {
    const changes: boolean[] = [];
    const r = rig();
    const panel = createMetronomePanel({ port: { getTempo: async () => 100, setTempo: async () => {}, getPattern: async () => ({ beats: 4, pattern: [true, true, true, true] }), setPattern: async () => {} }, env: r.env, layout: "strip", onChange: () => changes.push(panel.playing()) });
    panels.push(panel);
    expect(panel.el.dataset.layout).toBe("strip");
    panel.setLayout("deck");
    expect(panel.el.dataset.layout).toBe("deck");
    panel.el.querySelector<HTMLButtonElement>(".metro-play")!.click();
    panel.el.querySelector<HTMLButtonElement>(".metro-play")!.click();
    expect(changes).toEqual([true, false]);
  });

  it("mount reads getTempo and renders it in text and slider", async () => {
    rig(140);
    await flush();
    expect(bpmText()).toBe("140");
    expect(slider().value).toBe("140");
    expect(slider().getAttribute("aria-valuetext")).toBe("140 BPM");
  });

  it("Play creates and resumes a context, sets the audio session and schedules clicks; Stop closes it", async () => {
    const r = rig();
    expect(r.env.audioSession?.type).toBe("playback");
    q<HTMLButtonElement>(".metro-play").click();
    expect(r.log.created).toBe(1);
    expect(r.log.resumed).toBe(1);
    expect(r.panel.playing()).toBe(true);
    expect(r.log.clicks[0]).toBe(5);
    expect(q<HTMLElement>(".metro-play").getAttribute("aria-label")).toBe("Stop metronome");
    for (let i = 0; i < 40; i++) r.advance(25);
    expect(r.log.clicks.length).toBeGreaterThan(1);
    expect(r.log.clicks[1]! - r.log.clicks[0]!).toBeCloseTo(0.6, 9);
    q<HTMLButtonElement>(".metro-play").click();
    expect(r.panel.playing()).toBe(false);
    expect(r.log.closed).toBe(1);
    expect(r.log.cancelled).toBe(1);
    const n = r.log.clicks.length;
    r.advance(2000);
    expect(r.log.clicks.length).toBe(n);
    expect(q<HTMLElement>(".metro-play").getAttribute("aria-label")).toBe("Start metronome");
  });

  it("going to the background stops playback and closes the context; Play again works", () => {
    const r = rig();
    q<HTMLButtonElement>(".metro-play").click();
    r.hide();
    expect(r.panel.playing()).toBe(false);
    expect(r.log.closed).toBe(1);
    expect(q<HTMLElement>(".metro-play").getAttribute("aria-label")).toBe("Start metronome");
    r.show();
    expect(r.panel.playing()).toBe(false);
    q<HTMLButtonElement>(".metro-play").click();
    expect(r.panel.playing()).toBe(true);
    expect(r.log.created).toBe(2);
  });

  it("-/+ clamp to min and max and save the tempo", async () => {
    const r = rig(config.metronome.minBpm);
    await flush();
    const [dec, inc] = [...document.querySelectorAll<HTMLButtonElement>(".metro-step")];
    expect(dec!.disabled).toBe(true);
    dec!.click();
    expect(r.panel.bpm()).toBe(config.metronome.minBpm);
    expect(r.log.saves).toEqual([]);
    inc!.click();
    expect(r.panel.bpm()).toBe(config.metronome.minBpm + config.metronome.step);
    expect(r.log.saves).toEqual([config.metronome.minBpm + config.metronome.step]);
    slider().value = String(config.metronome.maxBpm);
    slider().dispatchEvent(new Event("input"));
    expect(inc!.disabled).toBe(true);
    inc!.click();
    expect(r.panel.bpm()).toBe(config.metronome.maxBpm);
  });

  it("slider changes the tempo while playing and saves on change, not on input", async () => {
    const r = rig();
    await flush();
    q<HTMLButtonElement>(".metro-play").click();
    slider().value = "60";
    slider().dispatchEvent(new Event("input"));
    expect(bpmText()).toBe("60");
    expect(slider().getAttribute("aria-valuetext")).toBe("60 BPM");
    expect(r.log.saves).toEqual([]);
    slider().dispatchEvent(new Event("change"));
    expect(r.log.saves).toEqual([60]);
    const n = r.log.clicks.length;
    for (let i = 0; i < 200; i++) r.advance(25);
    const t = r.log.clicks.slice(n);
    expect(r.log.clicks[n + 1]! - r.log.clicks[n]!).toBeCloseTo(1, 9);
    expect(t.length).toBeGreaterThan(2);
    expect(r.panel.playing()).toBe(true);
  });

  it("shows a save error", async () => {
    const r = rig();
    r.failWith(new Error("nope"));
    q<HTMLButtonElement>(".metro-step:last-of-type").click();
    await flush();
    expect(q(".metro-error").textContent).toBe("nope");
  });

  it("controls have labels, are focusable and are in DOM order", () => {
    rig();
    const order = [".metro-step[aria-label='Decrease tempo']", ".metro-step[aria-label='Increase tempo']", ".metro-slider", ".metro-play"];
    const els = order.map((s) => q<HTMLElement>(s));
    for (const e of els) {
      expect(e.tabIndex).toBeGreaterThanOrEqual(0);
      expect((e as HTMLButtonElement).disabled).toBeFalsy();
    }
    expect(slider().getAttribute("aria-label")).toBe("Tempo");
    expect(slider().type).toBe("range");
    expect(slider().min).toBe(String(config.metronome.minBpm));
    expect(slider().max).toBe(String(config.metronome.maxBpm));
    const doc = [...document.querySelectorAll("button, input")];
    // order: slower, faster, then slider and play
    for (let i = 0; i + 1 < els.length; i++) expect(doc.indexOf(els[i]!)).toBeLessThan(doc.indexOf(els[i + 1]!));
  });

  describe("beat pattern", () => {
    const sig = () => q<HTMLButtonElement>(".metro-sig");
    const beatBtns = () => [...document.querySelectorAll<HTMLButtonElement>(".metro-beat")];
    it("loads the saved pattern; off beats are aria-pressed false with a distinct class", async () => {
      rig(100, [false, true, false, true]);
      await flush();
      expect(sig().getAttribute("aria-label")).toBe("Beats per bar, 4, change");
      const b = beatBtns();
      expect(b.map((x) => x.getAttribute("aria-pressed"))).toEqual(["false", "true", "false", "true"]);
      expect(b.map((x) => x.classList.contains("off"))).toEqual([true, false, true, false]);
    });
    it("[off,on,off,on] clicks only on beats 2 and 4", async () => {
      const r = rig(100, [false, true, false, true]);
      await flush();
      q<HTMLButtonElement>(".metro-play").click();
      for (let i = 0; i < 100; i++) r.advance(25); // 2.5s = 4+ beats at 0.6s
      // Beats fall at 5, 5.6, 6.2, 6.8, 7.4: only beats 2 and 4 (index 1 and 3) sound.
      expect(r.log.clicks.map((t) => Number(t.toFixed(6)))).toEqual([5.6, 6.8]);
    });
    it("toggling while playing neither stops nor creates a context, and saves the pattern", async () => {
      const r = rig();
      await flush();
      q<HTMLButtonElement>(".metro-play").click();
      beatBtns()[1]!.click();
      expect(r.panel.playing()).toBe(true);
      expect(r.log.created).toBe(1);
      expect(r.log.closed).toBe(0);
      expect(beatBtns()[1]!.getAttribute("aria-pressed")).toBe("false");
      expect(r.log.patterns.at(-1)).toEqual({ beats: 4, pattern: [true, false, true, true] });
      // The change is heard from the next beat: beat 1 (at 5.6s) is now silent.
      for (let i = 0; i < 30; i++) r.advance(25);
      expect(r.log.clicks.map((t) => Number(t.toFixed(6)))).toEqual([5]);
    });
    it("cycles 2..7 and back to 2; growing appends clicking beats, shrinking truncates", async () => {
      const r = rig(100, [false, true, false, true]);
      await flush();
      const seen: number[] = [];
      for (let i = 0; i < 6; i++) {
        sig().click();
        seen.push(beatBtns().length);
      }
      expect(seen).toEqual([5, 6, 7, 2, 3, 4]);
      expect(r.log.patterns[0]).toEqual({ beats: 5, pattern: [false, true, false, true, true] });
      expect(r.log.patterns[3]).toEqual({ beats: 2, pattern: [false, true] });
      expect(r.log.patterns.at(-1)).toEqual({ beats: 4, pattern: [false, true, true, true] });
    });
    it("a late getPattern after a touch is ignored", async () => {
      const r = rig(100, [false, false]);
      sig().click(); // default 4 -> 5 before the load resolves
      await flush();
      expect(beatBtns()).toHaveLength(5);
      expect(r.log.patterns).toHaveLength(1);
    });
  });
});
