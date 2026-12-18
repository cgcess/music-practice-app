import { describe, expect, it } from "vitest";
import { config } from "../src/config";
import { addDays } from "../src/dates";
import { validateSong } from "../src/data/schema";
import { fnv1a32 } from "../src/sr/hash";
import {
  applyPicks, byReadiness, dailySelection, isEligible, newSong, planPicks, rateSong, readiness, type Rating,
} from "../src/sr/scheduler";
import { song } from "./helpers";

const sr = config.sr;
const TODAY = "2026-10-23";
const RATINGS: Rating[] = ["rough", "ok", "solid"];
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
        for (const ago of [0, 1, 3, 20, 400]) {
          const s = rated("a", ago, { ease, stability });
          const [r, o, so] = RATINGS.map((x) => rateSong(s, x, TODAY));
          expect(rateSong(s, "ok", TODAY)).toEqual(o);
          for (const out of [r!, o!, so!]) {
            validateSong(out);
            expect(out.lastReviewed).toBe(TODAY);
          }
          expect(r!.stability).toBeLessThanOrEqual(o!.stability);
          expect(o!.stability).toBeLessThanOrEqual(so!.stability);
          expect(r!.ease).toBeLessThanOrEqual(ease);
          expect(o!.ease).toBe(ease);
          expect(so!.ease).toBeGreaterThanOrEqual(ease);
        }
      }
    }
  });
  it("ok: stability x (1 + (ease - 1) x frac), with frac = daysSince / stability", () => {
    const s = rated("a", 2, { stability: 4, ease: 2.5 });
    expect(rateSong(s, "ok", TODAY).stability).toBe(7); // 4 * (1 + 1.5 * 0.5)
  });
  it("frac caps at 1 when overdue", () => {
    const s = rated("a", 40, { stability: 4, ease: 2.5 });
    expect(rateSong(s, "ok", TODAY).stability).toBe(10); // 4 * (1 + 1.5)
  });
  it("solid: uses ease x solidMultiplier and raises ease, with the ease from before", () => {
    const s = rated("a", 8, { stability: 4, ease: 2.0 });
    const out = rateSong(s, "solid", TODAY);
    expect(out.stability).toBe(Math.round(4 * (1 + (2.0 * sr.solidMultiplier - 1)) * 100) / 100);
    expect(out.ease).toBe(2.15);
  });
  it("rough halves stability but never below the floor, and lowers ease", () => {
    expect(rateSong(rated("a", 4, { stability: 10 }), "rough", TODAY).stability).toBe(5);
    expect(rateSong(rated("a", 4, { stability: 3 }), "rough", TODAY).stability).toBe(sr.minStabilityDays);
    expect(rateSong(rated("a", 4, { ease: 2.5 }), "rough", TODAY).ease).toBe(2.3);
  });
  it("clamps ease to its bounds and stability to the maximum", () => {
    expect(rateSong(rated("a", 4, { ease: 1.3 }), "rough", TODAY).ease).toBe(sr.easeMin);
    expect(rateSong(rated("a", 4, { ease: 3.0 }), "solid", TODAY).ease).toBe(sr.easeMax);
    expect(rateSong(rated("a", 400, { stability: 80, ease: 3.0 }), "solid", TODAY).stability).toBe(sr.maxIntervalDays);
  });
  it("a never-rated song counts as frac 1", () => {
    const s = song({ lastReviewed: null, stability: 2, ease: 2.5 });
    expect(rateSong(s, "ok", TODAY).stability).toBe(5);
  });
  it("rounds stability to 2 decimals", () => {
    const out = rateSong(rated("a", 1, { stability: 3, ease: 2.3 }), "ok", TODAY);
    expect(Math.round(out.stability * 100) / 100).toBe(out.stability);
  });
  it("does not touch pickedOn or extraOn", () => {
    const out = rateSong(rated("a", 4, { pickedOn: TODAY, extraOn: null }), "ok", TODAY);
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

describe("readiness and eligibility", () => {
  it("readiness is daysSince / stability, Infinity when never rated", () => {
    expect(readiness(rated("a", 3, { stability: 6 }), TODAY)).toBe(0.5);
    expect(readiness(song({ lastReviewed: null }), TODAY)).toBe(Infinity);
  });
  it("cooldown: rated D is out on D (0), out on D+1, in on D+2", () => {
    expect(isEligible(rated("a", 0), TODAY)).toBe(false);
    expect(isEligible(rated("a", 1), TODAY)).toBe(false);
    expect(isEligible(rated("a", 2), TODAY)).toBe(true);
    expect(isEligible(song({ lastReviewed: null }), TODAY)).toBe(true);
  });
  it("orders never-rated first (createdAt, then id hash), then highest readiness", () => {
    const l = [
      rated("low", 2, { stability: 20 }),
      song({ id: "newer", lastReviewed: null, createdAt: "2026-10-02T09:00:00-04:00" }),
      rated("high", 8, { stability: 4 }),
      song({ id: "older", lastReviewed: null, createdAt: "2026-10-01T09:00:00-04:00" }),
    ];
    expect(ids([...l].sort(byReadiness(TODAY)))).toEqual(["older", "newer", "high", "low"]);
  });
  it("breaks never-rated createdAt ties by the id hash", () => {
    const a = song({ id: "a", lastReviewed: null });
    const b = song({ id: "b", lastReviewed: null });
    const want = fnv1a32("a") < fnv1a32("b") ? ["a", "b"] : ["b", "a"];
    expect(ids([b, a].sort(byReadiness(TODAY)))).toEqual(want);
  });
});

describe("planPicks", () => {
  const pool = () => [rated("a", 10), rated("b", 8), rated("c", 6), rated("d", 5), rated("e", 3)];
  it("picks the perDay most ready eligible songs", () => {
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
  it("lowering un-picks the lowest-readiness unrated picks first", () => {
    const l = applyPicks(pool(), planPicks(pool(), TODAY, 4)); // a b c d
    const less = planPicks(l, TODAY, 2);
    expect(ids(less)).toEqual(["d", "c"]);
    for (const s of less) expect(s.pickedOn).toBeNull();
  });
  it("lowering never removes a rated pick", () => {
    let l = applyPicks(pool(), planPicks(pool(), TODAY, 3)); // a b c
    l = l.map((s) => (s.id === "a" ? rateSong(s, "ok", TODAY) : s));
    expect(ids(planPicks(l, TODAY, 1))).toEqual(["c", "b"]);
    l = l.map((s) => (s.id === "b" || s.id === "c" ? rateSong(s, "ok", TODAY) : s));
    expect(planPicks(l, TODAY, 1)).toEqual([]); // only rated picks remain
    expect(planPicks(l, TODAY, 0)).toEqual([]);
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
