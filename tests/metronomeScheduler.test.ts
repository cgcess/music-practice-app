import { describe, expect, it } from "vitest";
import { createScheduler } from "../src/ui/metronomeScheduler";

function rig(bpm = 120, lookaheadMs = 100, tickMs = 25) {
  let now = 10;
  let bp = bpm;
  let bt = 4;
  const times: number[] = [];
  const beats: number[] = [];
  let tick: (() => void) | null = null;
  const s = createScheduler({
    audioNow: () => now,
    schedule: (t, b) => {
      times.push(t);
      beats.push(b);
    },
    every: (fn) => {
      tick = fn;
      return () => {
        tick = null;
      };
    },
    bpm: () => bp,
    beats: () => bt,
    lookaheadMs,
    tickMs,
  });
  return {
    s,
    times,
    beats,
    setBeats: (n: number) => (bt = n),
    setBpm: (b: number) => (bp = b),
    advance: (ms: number) => {
      now += ms / 1000;
      tick?.();
    },
    hasTick: () => tick !== null,
  };
}

describe("metronome scheduler", () => {
  it("schedules the first beat at start and spaces beats 60/bpm", () => {
    const r = rig(120);
    r.s.start();
    expect(r.times).toEqual([10]);
    for (let i = 0; i < 120; i++) r.advance(25);
    expect(r.times.length).toBeGreaterThan(5);
    r.times.forEach((t, i) => expect(t).toBeCloseTo(10 + i * 0.5, 9));
  });
  it("never queues beyond the lookahead and never duplicates a beat", () => {
    const r = rig(600, 100, 25); // 0.1s per beat
    r.s.start();
    for (let i = 0; i < 20; i++) {
      r.advance(25);
      expect(Math.max(...r.times)).toBeLessThan(10 + (i + 1) * 0.025 + 0.1 + 1e-9);
    }
    expect(new Set(r.times).size).toBe(r.times.length);
  });
  it("late tick does not burst", () => {
    const r = rig(120);
    r.s.start();
    r.advance(1000); // now = 11, no intermediate ticks
    expect(r.times).toEqual([10, 11]);
    r.times.slice(1).forEach((t) => expect(t).toBeGreaterThanOrEqual(11));
    expect(new Set(r.times).size).toBe(r.times.length);
  });
  it("late tick at a fast tempo schedules only from now", () => {
    const r = rig(600);
    r.s.start();
    r.advance(5000);
    expect(r.times).toEqual([10, 15]);
  });
  it("applies a tempo change from the next beat", () => {
    const r = rig(60);
    r.s.start(); // beat at 10, next at 11
    r.advance(25);
    r.setBpm(120);
    for (let i = 0; i < 100; i++) r.advance(25);
    expect(r.times[0]).toBe(10);
    expect(r.times[1]).toBeCloseTo(11, 9);
    expect(r.times[2]! - r.times[1]!).toBeCloseTo(0.5, 9);
    expect(r.times[3]! - r.times[2]!).toBeCloseTo(0.5, 9);
  });
  it("stop halts scheduling and start twice is a no-op", () => {
    const r = rig(120);
    r.s.start();
    r.s.start();
    expect(r.s.running()).toBe(true);
    r.s.stop();
    expect(r.hasTick()).toBe(false);
    expect(r.s.running()).toBe(false);
    const n = r.times.length;
    r.advance(1000);
    expect(r.times.length).toBe(n);
  });
  it("counts beats 0..3 in a bar of 4 and wraps", () => {
    const r = rig(120);
    r.s.start();
    for (let i = 0; i < 240; i++) r.advance(25);
    expect(r.beats.slice(0, 9)).toEqual([0, 1, 2, 3, 0, 1, 2, 3, 0]);
  });
  it("shrinking the bar mid-bar wraps at the next beat", () => {
    const r = rig(120);
    r.s.start();
    for (let i = 0; i < 40; i++) r.advance(25); // beats 0..2 queued, counter at 3
    const n = r.beats.length;
    expect(r.beats.slice(0, n)).toEqual([0, 1, 2, 3, 0].slice(0, n));
    r.setBeats(2);
    for (let i = 0; i < 80; i++) r.advance(25);
    const after = r.beats.slice(n);
    expect(after.every((b) => b < 2)).toBe(true);
    expect(after.slice(0, 4)).toEqual([0, 1, 0, 1]);
  });
  it("growing the bar extends it", () => {
    const r = rig(120);
    r.setBeats(2);
    r.s.start();
    for (let i = 0; i < 20; i++) r.advance(25);
    r.setBeats(5);
    for (let i = 0; i < 200; i++) r.advance(25);
    expect(r.beats).toContain(4);
    expect(r.beats.slice(-6)).toEqual([...r.beats.slice(-6)]);
    const k = r.beats.indexOf(4);
    expect(r.beats.slice(k - 4, k + 1)).toEqual([0, 1, 2, 3, 4]);
  });
  it("stop then start begins at beat 0", () => {
    const r = rig(120);
    r.s.start();
    for (let i = 0; i < 30; i++) r.advance(25);
    r.s.stop();
    const n = r.beats.length;
    r.s.start();
    expect(r.beats[n]).toBe(0);
  });
});
