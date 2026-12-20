import { describe, expect, it } from "vitest";
import { config } from "../src/config";
import type { Song } from "../src/data/schema";
import { addDays, diffDays } from "../src/dates";
import { applyPicks, isEligible, newSong, planPicks, rateSong, type Rating } from "../src/sr/scheduler";

const START = "2026-01-05";
const DAYS = 120;
const PER_DAY = 3;

/** Seeded PRNG (mulberry32) so the runs are deterministic. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Profile {
  kind: string;
  /** Skill 0..1: the chance of a good rating. */
  skill: number;
  /** Skill gained per play. */
  gain: number;
  /** Always rated 1. */
  alwaysRough?: boolean;
}
interface Result {
  plays: Map<string, number>;
  kind: Map<string, string>;
  playsPerDay: number[];
  minPool: number;
  gaps: number[];
}

function simulate(profiles: Profile[], seed: number): Result {
  const rand = rng(seed);
  let songs: Song[] = profiles.map((_, i) =>
    newSong({ id: `song-${String(i).padStart(2, "0")}`, title: `S${i}`, createdAt: `2026-01-01T09:${String(i).padStart(2, "0")}:00+00:00` }, START),
  );
  const skill = new Map(songs.map((s, i) => [s.id, profiles[i]!.skill]));
  const plays = new Map(songs.map((s) => [s.id, 0]));
  const kind = new Map(songs.map((s, i) => [s.id, profiles[i]!.kind]));
  const lastPlayed = new Map<string, string>();
  const res: Result = { plays, kind, playsPerDay: [], minPool: Infinity, gaps: [] };

  for (let d = 0; d < DAYS; d++) {
    const today = addDays(START, d);
    res.minPool = Math.min(res.minPool, songs.filter((s) => isEligible(s, today)).length);
    songs = applyPicks(songs, planPicks(songs, today, PER_DAY));
    const picks = songs.filter((s) => s.pickedOn === today);
    expect(picks.length).toBeLessThanOrEqual(PER_DAY);
    for (const p of picks) {
      const i = songs.findIndex((s) => s.id === p.id);
      const prof = profiles[Number(p.id.slice(5))]!;
      const sk = skill.get(p.id)!;
      let rating: Rating;
      if (prof.alwaysRough) rating = 1;
      else {
        const r = rand();
        const lowCut = (1 - sk) * 0.7;
        const highCut = 1 - sk * 0.6;
        rating = r < lowCut ? (r < lowCut / 2 ? 1 : 2) : r < highCut ? 3 : r < (highCut + 1) / 2 ? 4 : 5;
      }
      songs[i] = rateSong(p, rating, today);
      skill.set(p.id, Math.min(0.95, sk + prof.gain));
      plays.set(p.id, plays.get(p.id)! + 1);
      const prev = lastPlayed.get(p.id);
      if (prev) res.gaps.push(diffDays(today, prev));
      lastPlayed.set(p.id, today);
    }
    res.playsPerDay.push(picks.length);
  }
  return res;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const playsOf = (r: Result, kind: string) => [...r.plays].filter(([id]) => r.kind.get(id) === kind).map(([, n]) => n);

describe("retrievability scheduler simulation (120 days, 15 songs, 3 per day)", () => {
  it("(a) weak, middling and strong songs: no back-to-back plays, every song played, weak played clearly more", () => {
    const profiles: Profile[] = [
      ...Array.from({ length: 5 }, () => ({ kind: "weak", skill: 0.15, gain: 0.004 })),
      ...Array.from({ length: 5 }, () => ({ kind: "mid", skill: 0.5, gain: 0.006 })),
      ...Array.from({ length: 5 }, () => ({ kind: "strong", skill: 0.85, gain: 0.002 })),
    ];
    const r = simulate(profiles, 20261218);
    expect(Math.min(...r.gaps)).toBeGreaterThanOrEqual(config.sr.cooldownDays);
    expect(Math.min(...r.plays.values())).toBeGreaterThan(0);
    expect(mean(playsOf(r, "weak"))).toBeGreaterThanOrEqual(1.5 * mean(playsOf(r, "strong")));
    // Pool of eligible songs never fell below songsPerDay, so every day had a full selection.
    expect(r.minPool).toBeGreaterThanOrEqual(PER_DAY);
    expect(r.playsPerDay.every((n) => n === PER_DAY)).toBe(true);
  });

  it("(b) all rated 1: cooldown bounds every song, no back-to-back plays, at most 3 a day", () => {
    const profiles: Profile[] = Array.from({ length: 15 }, () => ({ kind: "rough", skill: 0, gain: 0, alwaysRough: true }));
    const r = simulate(profiles, 7);
    expect(Math.min(...r.gaps)).toBeGreaterThanOrEqual(config.sr.cooldownDays);
    expect(Math.max(...r.playsPerDay)).toBeLessThanOrEqual(PER_DAY);
    for (const n of r.plays.values()) expect(n).toBeLessThanOrEqual(Math.ceil(DAYS / config.sr.cooldownDays));
    expect(Math.min(...r.plays.values())).toBeGreaterThan(0);
  });

  it("(c) some songs always rated 1, the rest middling: those are capped and the others still rotate in", () => {
    const profiles: Profile[] = [
      ...Array.from({ length: 4 }, () => ({ kind: "rough", skill: 0, gain: 0, alwaysRough: true })),
      ...Array.from({ length: 11 }, () => ({ kind: "mid", skill: 0.5, gain: 0.004 })),
    ];
    const r = simulate(profiles, 99);
    expect(Math.min(...r.gaps)).toBeGreaterThanOrEqual(config.sr.cooldownDays);
    for (const n of playsOf(r, "rough")) expect(n).toBeLessThanOrEqual(Math.ceil(DAYS / config.sr.cooldownDays));
    for (const n of playsOf(r, "mid")) expect(n).toBeGreaterThan(0);
    expect(Math.max(...r.playsPerDay)).toBeLessThanOrEqual(PER_DAY);
    expect(r.playsPerDay.every((n) => n === PER_DAY)).toBe(true);
  });
});
