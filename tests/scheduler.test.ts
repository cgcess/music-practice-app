import { describe, expect, it } from "vitest";
import { config } from "../src/config";
import { addDays } from "../src/dates";
import { validateSong } from "../src/data/schema";
import { fnv1a32 } from "../src/sr/hash";
import {
  applyPicks, byRetrievability, dailySelection, isEligible, newSong, planPicks, planReset, rateSong, round2, retrievability, type Rating,
} from "../src/sr/scheduler";
import { song } from "./helpers";

const sr = config.sr;
const TODAY = "2026-10-23";
const RATINGS: Rating[] = [1, 2, 3, 4, 5];
/** A song last rated `ago` days before TODAY. */
const rated = (id: string, ago: number, o: Partial<ReturnType<typeof song>> = {}) =>
  song({ id, lastReviewed: addDays(TODAY, -ago), stability: 4, ...o });
const ids = (l: { id: string }[]) => l.map((s) => s.id);

describe("hash", () => {
  it("is FNV-1a 32 (known vectors)", () => {
    expect(fnv1a32("")).toBe(0x811c9dc5);
    expect(fnv1a32("a")).toBe(0xe40c292c);
    expect(fnv1a32("foobar")).toBe(0xbf9cf968);
  });
});

describe("rateSong", () => {
  it("is deterministic and keeps stability valid, over a grid", () => {
    for (const ease of [1.3, 2.0, 2.5, 3.0]) {
      for (const stability of [2, 3.5, 10, 90]) {
        for (const ago of [1, 3, 20, 400]) {
          const s = rated("a", ago, { ease, stability });
          const outs = RATINGS.map((x) => rateSong(s, x, TODAY));
          expect(RATINGS.map((x) => rateSong(s, x, TODAY))).toEqual(outs);
          for (const out of outs) {
            validateSong(out);
            expect(out.lastReviewed).toBe(TODAY);
          }
          for (let i = 1; i < outs.length; i++) expect(outs[i - 1]!.stability).toBeLessThanOrEqual(outs[i]!.stability);
          expect(outs[0]!.ease).toBeLessThanOrEqual(ease);
          expect(outs[2]!.ease).toBe(ease);
          expect(outs[4]!.ease).toBeGreaterThanOrEqual(ease);
        }
      }
    }
  });
  it("orders 1 < 2 < 3 < 4 < 5 for the same song on the same day, away from the clamps", () => {
    const s = rated("a", 3, { stability: 10, ease: 1.3 }); // R about 0.969
    const out = RATINGS.map((x) => rateSong(s, x, TODAY).stability);
    expect(out).toEqual([4, 7, 10.93, 12.15, 13.36]);
    for (let i = 1; i < out.length; i++) expect(out[i]!).toBeGreaterThan(out[i - 1]!);
    for (const v of out) {
      expect(v).not.toBe(sr.minStabilityDays);
      expect(v).not.toBe(sr.maxIntervalDays);
    }
  });
  it("orders strictly for a never-rated song too", () => {
    const s = song({ lastReviewed: null, stability: 10, ease: 1.3 });
    const out = RATINGS.map((x) => rateSong(s, x, TODAY).stability);
    for (let i = 1; i < out.length; i++) expect(out[i]!).toBeGreaterThan(out[i - 1]!);
  });
  it("a never-rated song gets on-time growth (R = base)", () => {
    const s = song({ lastReviewed: null, stability: 10, ease: 2.0 });
    expect(rateSong(s, 3, TODAY).stability).toBe(20); // 10 * (1 + (2 - 1) * 1)
    expect(rateSong(s, 3, TODAY).stability).toBe(rateSong(rated("a", 10, { stability: 10, ease: 2.0 }), 3, TODAY).stability);
  });
  it("an early play grows less than an on-time play, and growth rises as R falls", () => {
    const grow = (ago: number) => rateSong(rated("a", ago, { stability: 10, ease: 2.0 }), 4, TODAY).stability;
    expect(grow(2)).toBeLessThan(grow(10));
    expect(grow(1)).toBeLessThan(grow(2));
    expect(grow(5)).toBeLessThan(grow(8));
    expect(grow(8)).toBeLessThanOrEqual(grow(10));
  });
  it("an overdue play is capped at growthCap x the on-time growth", () => {
    const onTime = rateSong(rated("a", 10, { stability: 10, ease: 2.0 }), 3, TODAY).stability; // 20: growth 10
    const late = rateSong(rated("a", 400, { stability: 10, ease: 2.0 }), 3, TODAY).stability;
    expect(late).toBe(10 + (onTime - 10) * sr.growthCap); // 25
  });
  it("1 and 2 multiply stability by ratingFactor, floored at the minimum", () => {
    expect(rateSong(rated("a", 4, { stability: 10 }), 1, TODAY).stability).toBe(4);
    expect(rateSong(rated("a", 4, { stability: 10 }), 2, TODAY).stability).toBe(7);
    expect(rateSong(rated("a", 4, { stability: 3 }), 1, TODAY).stability).toBe(sr.minStabilityDays);
    expect(rateSong(rated("a", 4, { stability: 3 }), 2, TODAY).stability).toBe(2.1);
  });
  it("ease changes by easeDelta[rating] using the ease from before, clamped", () => {
    const base = rated("a", 4, { ease: 2.0 });
    expect(RATINGS.map((r) => rateSong(base, r, TODAY).ease)).toEqual([1.7, 1.85, 2.0, 2.1, 2.15]);
    expect(rateSong(rated("a", 4, { ease: 1.3 }), 1, TODAY).ease).toBe(sr.easeMin);
    expect(rateSong(rated("a", 4, { ease: 3.0 }), 5, TODAY).ease).toBe(sr.easeMax);
  });
  it("clamps stability to the maximum", () => {
    expect(rateSong(rated("a", 400, { stability: 80, ease: 3.0 }), 5, TODAY).stability).toBe(sr.maxIntervalDays);
  });
  it("rounds stability to 2 decimals", () => {
    const out = rateSong(rated("a", 1, { stability: 3, ease: 2.3 }), 3, TODAY);
    expect(Math.round(out.stability * 100) / 100).toBe(out.stability);
  });
  it("does not touch pickedOn or extraOn", () => {
    const out = rateSong(rated("a", 4, { pickedOn: TODAY, extraOn: null }), 3, TODAY);
    expect(out.pickedOn).toBe(TODAY);
  });
});

describe("newSong", () => {
  it("is never rated, at the initial stability clamped to the floor, and not picked", () => {
    const s = newSong({ id: "n", title: "N", createdAt: "2026-10-23T09:00:00-04:00" }, TODAY);
    expect(s).toMatchObject({ stability: sr.minStabilityDays, lastReviewed: null, pickedOn: null, extraOn: null, ease: sr.easeInitial });
    validateSong(s);
  });
});

describe("retrievability and eligibility", () => {
  it("R is base ^ (days / stability), null when never rated, 1 when rated today", () => {
    expect(retrievability(rated("a", 6, { stability: 6 }), TODAY)).toBeCloseTo(0.9, 10);
    expect(retrievability(rated("a", 3, { stability: 6 }), TODAY)).toBeCloseTo(0.9 ** 0.5, 10);
    expect(retrievability(rated("a", 0), TODAY)).toBe(1);
    expect(retrievability(song({ lastReviewed: null }), TODAY)).toBeNull();
  });
  it("cooldown: rated D is out on D (0), out on D+1, in on D+2", () => {
    expect(isEligible(rated("a", 0), TODAY)).toBe(false);
    expect(isEligible(rated("a", 1), TODAY)).toBe(false);
    expect(isEligible(rated("a", 2), TODAY)).toBe(true);
    expect(isEligible(song({ lastReviewed: null }), TODAY)).toBe(true);
  });
  it("orders never-rated first (createdAt, then id hash), then lowest retrievability", () => {
    const l = [
      rated("low", 2, { stability: 20 }),
      song({ id: "newer", lastReviewed: null, createdAt: "2026-10-02T09:00:00-04:00" }),
      rated("high", 8, { stability: 4 }),
      song({ id: "older", lastReviewed: null, createdAt: "2026-10-01T09:00:00-04:00" }),
    ];
    expect(ids([...l].sort(byRetrievability(TODAY)))).toEqual(["older", "newer", "high", "low"]);
  });
  it("breaks never-rated createdAt ties by the id hash", () => {
    const a = song({ id: "a", lastReviewed: null });
    const b = song({ id: "b", lastReviewed: null });
    const want = fnv1a32("a") < fnv1a32("b") ? ["a", "b"] : ["b", "a"];
    expect(ids([b, a].sort(byRetrievability(TODAY)))).toEqual(want);
  });
});

describe("planPicks", () => {
  const pool = () => [rated("a", 10), rated("b", 8), rated("c", 6), rated("d", 5), rated("e", 3)];
  it("picks the perDay lowest-R eligible songs", () => {
    expect(ids(planPicks(pool(), TODAY, 3)).sort()).toEqual(["a", "b", "c"]);
    for (const s of planPicks(pool(), TODAY, 3)) expect(s.pickedOn).toBe(TODAY);
  });
  it("skips songs on cooldown", () => {
    const l = [rated("hot", 1, { stability: 2 }), rated("a", 3), rated("b", 4)];
    expect(ids(planPicks(l, TODAY, 3)).sort()).toEqual(["a", "b"]);
  });
  it("is empty when the picks already match, and ignores a stale pickedOn", () => {
    const l = applyPicks(pool(), planPicks(pool(), TODAY, 3));
    expect(planPicks(l, TODAY, 3)).toEqual([]);
    const stale = pool().map((s) => ({ ...s, pickedOn: "2026-10-22" }));
    expect(planPicks(stale, TODAY, 3)).toHaveLength(3);
  });
  it("raising adds the next-ready songs and keeps the existing picks", () => {
    const l = applyPicks(pool(), planPicks(pool(), TODAY, 2));
    const more = planPicks(l, TODAY, 4);
    expect(ids(more)).toEqual(["c", "d"]);
  });
  it("lowering un-picks the highest-R unrated picks first", () => {
    const l = applyPicks(pool(), planPicks(pool(), TODAY, 4)); // a b c d
    const less = planPicks(l, TODAY, 2);
    expect(ids(less)).toEqual(["d", "c"]);
    for (const s of less) expect(s.pickedOn).toBeNull();
  });
  it("lowering never removes a rated pick", () => {
    let l = applyPicks(pool(), planPicks(pool(), TODAY, 3)); // a b c
    l = l.map((s) => (s.id === "a" ? rateSong(s, 3, TODAY) : s));
    expect(ids(planPicks(l, TODAY, 1))).toEqual(["c", "b"]);
    l = l.map((s) => (s.id === "b" || s.id === "c" ? rateSong(s, 3, TODAY) : s));
    expect(planPicks(l, TODAY, 1)).toEqual([]); // only rated picks remain
    expect(planPicks(l, TODAY, 0)).toEqual([]);
  });
  it("lowering keeps a never-played pick and removes the highest-R played one", () => {
    const l = [
      rated("a", 10, { pickedOn: TODAY }),
      rated("b", 3, { pickedOn: TODAY }),
      song({ id: "n", lastReviewed: null, pickedOn: TODAY }),
    ];
    expect(ids(planPicks(l, TODAY, 2))).toEqual(["b"]);
    expect(ids(planPicks(l, TODAY, 1))).toEqual(["b", "a"]);
  });
  it("perDay 0 picks nothing", () => {
    expect(planPicks(pool(), TODAY, 0)).toEqual([]);
  });
  it("backfills after a pick is deleted", () => {
    const l = applyPicks(pool(), planPicks(pool(), TODAY, 2)).filter((s) => s.id !== "a");
    expect(ids(planPicks(l, TODAY, 2))).toEqual(["c"]);
  });
});

describe("dailySelection", () => {
  it("lists the picks and the extras, rated first, with no perDay argument", () => {
    const l = [
      rated("p1", 6, { pickedOn: TODAY }),
      rated("p2", 9, { pickedOn: TODAY }),
      rated("x", 5, { pickedOn: TODAY, lastReviewed: TODAY }),
      rated("ex", 0, { extraOn: TODAY, lastReviewed: TODAY }),
      rated("other", 7),
      rated("old", 3, { pickedOn: "2026-10-22" }),
    ];
    const sel = ids(dailySelection(l, TODAY));
    expect(sel.slice(0, 2).sort()).toEqual(["ex", "x"]);
    expect(sel.slice(2)).toEqual(["p2", "p1"]);
    expect(sel).not.toContain("other");
    expect(sel).not.toContain("old");
  });
});

describe("planReset", () => {
  const seeded = () => {
    let x = 7;
    return () => ((x = (x * 48271) % 2147483647) / 2147483647);
  };
  const l = ["a", "b", "c", "d", "e", "f"].map((id, i) =>
    rated(id, i, { ease: 1.5 + i * 0.2, pickedOn: TODAY, extraOn: i === 0 ? TODAY : null, lastReviewed: i === 0 ? TODAY : addDays(TODAY, -i) }),
  );
  it("sets stability in the noise band and lastReviewed at least cooldownDays back, keeping the rest", () => {
    const out = planReset(l, TODAY, seeded());
    expect(out).toHaveLength(l.length);
    out.forEach((s, i) => {
      validateSong(s);
      expect(s.stability).toBeGreaterThanOrEqual(round2(sr.resetStabilityDays * (1 - sr.resetStabilityNoise)));
      expect(s.stability).toBeLessThanOrEqual(round2(sr.resetStabilityDays * (1 + sr.resetStabilityNoise)));
      expect(s.lastReviewed! <= addDays(TODAY, -sr.cooldownDays)).toBe(true);
      expect(s.lastReviewed! >= addDays(TODAY, -(sr.cooldownDays + sr.resetSpreadDays))).toBe(true);
      expect([s.pickedOn, s.extraOn]).toEqual([null, null]);
      expect(s).toMatchObject({ id: l[i]!.id, title: l[i]!.title, ease: l[i]!.ease, createdAt: l[i]!.createdAt });
      expect(isEligible(s, TODAY)).toBe(true);
    });
    expect(new Set(out.map((s) => retrievability(s, TODAY))).size).toBeGreaterThan(1);
  });
  it("is deterministic for a given random source and covers the extremes", () => {
    expect(planReset(l, TODAY, seeded())).toEqual(planReset(l, TODAY, seeded()));
    const lo = planReset([l[0]!], TODAY, () => 0)[0]!;
    expect([lo.stability, lo.lastReviewed]).toEqual([5.6, addDays(TODAY, -2)]);
    const hi = planReset([l[0]!], TODAY, () => 0.999999)[0]!;
    expect([hi.stability, hi.lastReviewed]).toEqual([8.4, addDays(TODAY, -8)]);
  });
});
