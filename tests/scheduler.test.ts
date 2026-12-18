import { describe, expect, it } from "vitest";
import { config } from "../src/config";
import { addDays, diffDays } from "../src/dates";
import { validateSong } from "../src/data/schema";
import { fnv1a32, rand01 } from "../src/sr/hash";
import { dailySelection, newSong, pickOrder, planTopUp, rateSong, type Rating } from "../src/sr/scheduler";
import { song } from "./helpers";

const sr = config.sr;
const TODAY = "2026-10-23";
const RATINGS: Rating[] = ["rough", "ok", "solid"];
const mk = (o: { ease?: number; intervalDays?: number; late?: number; id?: string } = {}) => {
  const interval = o.intervalDays ?? 5;
  const last = addDays(TODAY, -(interval + (o.late ?? 0)));
  return song({ id: o.id ?? "s-1", ease: o.ease ?? 2.5, intervalDays: interval, lastReviewed: last, dueDate: addDays(last, interval) });
};

describe("hash", () => {
  it("is FNV-1a 32 (known vectors) and deterministic", () => {
    expect(fnv1a32("")).toBe(0x811c9dc5);
    expect(fnv1a32("a")).toBe(0xe40c292c);
    expect(fnv1a32("foobar")).toBe(0xbf9cf968);
    expect(rand01("x")).toBe(rand01("x"));
    expect(rand01("x")).toBeGreaterThanOrEqual(0);
    expect(rand01("x")).toBeLessThan(1);
  });
});

describe("rateSong", () => {
  it("is deterministic", () => {
    const s = mk();
    for (const r of RATINGS) expect(rateSong(s, r, TODAY)).toEqual(rateSong(s, r, TODAY));
  });

  it("monotone: rough <= ok <= solid interval; ease down/same/up, over a grid", () => {
    for (const ease of [1.3, 1.5, 2.0, 2.5, 2.9, 3.0]) {
      for (const intervalDays of [1, 2, 3, 4, 5, 6, 7, 10, 30, 200, 365]) {
        for (const late of [0, 1, 3, 20]) {
          for (const id of ["a", "b", "c", "d", "e", "f", "g", "h"]) {
            const s = mk({ ease, intervalDays, late, id });
            const [r, o, so] = RATINGS.map((x) => rateSong(s, x, TODAY));
            expect(r!.intervalDays).toBeLessThanOrEqual(o!.intervalDays);
            expect(o!.intervalDays).toBeLessThanOrEqual(so!.intervalDays);
            expect(r!.ease).toBeLessThanOrEqual(s.ease);
            expect(o!.ease).toBe(s.ease);
            expect(so!.ease).toBeGreaterThanOrEqual(s.ease);
          }
        }
      }
    }
  });

  it("threshold cases: intervalDays 5, 6, 7 around the 3-day fuzz threshold", () => {
    // rough base = 2.5 -> 3 (fuzzed), 3 (fuzzed), 3.5 -> 4 (fuzzed)
    for (const [intervalDays, base] of [[5, 3], [6, 3], [7, 4]] as const) {
      for (const id of ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"]) {
        const s = mk({ intervalDays, id });
        const r = rateSong(s, "rough", TODAY).intervalDays;
        const o = rateSong(s, "ok", TODAY).intervalDays;
        const f = 1 + (2 * rand01(`${id}|${TODAY}`) - 1) * sr.fuzzPct;
        expect(r).toBe(Math.round(base * f));
        expect(r).toBeLessThanOrEqual(o);
      }
    }
  });

  it("pins ok and solid to the pre-rating ease (fuzz factor computed from rand01)", () => {
    const s = mk({ ease: 2.5, intervalDays: 10, late: 0, id: "pin" });
    const f = 1 + (2 * rand01(`pin|${TODAY}`) - 1) * sr.fuzzPct;
    expect(rateSong(s, "ok", TODAY).intervalDays).toBe(Math.round(Math.round(10 * 2.5) * f));
    const solid = rateSong(s, "solid", TODAY);
    expect(solid.intervalDays).toBe(Math.round(Math.round(10 * 2.5 * 1.3) * f)); // 33 base, old ease 2.5, not 2.65
    expect(solid.ease).toBe(2.65);
    expect(rateSong(s, "rough", TODAY).ease).toBe(2.3);
  });

  it("lateness: ok and solid grow from the actual gap, rough halves the scheduled interval", () => {
    const s = mk({ intervalDays: 10, late: 10, id: "late" }); // gap 20
    const f = 1 + (2 * rand01(`late|${TODAY}`) - 1) * sr.fuzzPct;
    expect(rateSong(s, "ok", TODAY).intervalDays).toBe(Math.round(50 * f));
    expect(rateSong(s, "solid", TODAY).intervalDays).toBe(Math.round(Math.round(20 * 2.5 * 1.3) * f));
    expect(rateSong(s, "rough", TODAY).intervalDays).toBe(Math.round(5 * f));
  });

  it("never-rated song uses max(intervalDays, days since createdAt)", () => {
    const base = song({ id: "nr", ease: 2.0, intervalDays: 1, lastReviewed: null, dueDate: "2026-10-15", createdAt: "2026-10-13T09:00:00-04:00" });
    const f = 1 + (2 * rand01(`nr|${TODAY}`) - 1) * sr.fuzzPct;
    expect(diffDays(TODAY, "2026-10-13")).toBe(10);
    expect(rateSong(base, "ok", TODAY).intervalDays).toBe(Math.round(20 * f));
    // createdAt later than today: daysSince is negative, the song is early, so gap = 1 (base round(1 * 2.0) = 2)
    const future = { ...base, intervalDays: 4, createdAt: "2026-11-01T09:00:00-04:00" };
    expect(rateSong(future, "ok", TODAY).intervalDays).toBe(2);
  });

  it("gap is DST safe (spans the Nov 1 2026 fall-back)", () => {
    const s = song({ id: "dst", ease: 2.0, intervalDays: 1, lastReviewed: "2026-10-25", dueDate: "2026-10-26" });
    const today = "2026-11-05";
    const f = 1 + (2 * rand01(`dst|${today}`) - 1) * sr.fuzzPct;
    expect(rateSong(s, "ok", today).intervalDays).toBe(Math.round(22 * f)); // gap 11 days across DST * ease 2.0
  });

  it("clamps interval to 1..90 and ease to 1.3..3.0", () => {
    const tiny = mk({ intervalDays: 1, ease: 1.3 });
    expect(rateSong(tiny, "rough", TODAY).intervalDays).toBe(1);
    expect(rateSong(tiny, "rough", TODAY).ease).toBe(1.3);
    const huge = mk({ intervalDays: 90, ease: 3.0, late: 100 });
    for (const id of ["a", "b", "c", "d", "e", "f"]) {
      const r = rateSong({ ...huge, id }, "solid", TODAY);
      expect(r.intervalDays).toBe(90);
      expect(r.ease).toBe(3.0);
    }
  });

  it("fuzz bounds: within 10% (+0.5 rounding) for raw >= 3; exact rounded raw below", () => {
    for (let i = 0; i < 300; i++) {
      for (const [intervalDays, ease] of [[1, 2.5], [2, 1.3], [3, 2.0], [10, 2.5], [50, 1.7]] as const) {
        const s = mk({ intervalDays, ease, id: `id-${i}` });
        const raw = intervalDays * ease;
        const got = rateSong(s, "ok", TODAY).intervalDays;
        if (Math.round(raw) < sr.fuzzMinIntervalDays) expect(got).toBe(Math.max(1, Math.round(raw)));
        else expect(Math.abs(got - raw)).toBeLessThanOrEqual(sr.fuzzPct * raw + 0.5);
      }
    }
  });

  it("sets lastReviewed=today, dueDate=today+interval, and validates", () => {
    for (const r of RATINGS) {
      for (let i = 0; i < 50; i++) {
        const out = rateSong(mk({ id: `v-${i}`, late: i % 7 }), r, TODAY);
        expect(out.lastReviewed).toBe(TODAY);
        expect(out.dueDate).toBe(addDays(TODAY, out.intervalDays));
        expect(out.dueDate >= out.lastReviewed!).toBe(true);
        expect(() => validateSong(out)).not.toThrow();
      }
    }
  });
});

describe("early ratings (t024)", () => {
  const F = (id: string) => 1 + (2 * rand01(`${id}|${TODAY}`) - 1) * sr.fuzzPct;
  const early = (o: Record<string, unknown> = {}) =>
    song({ id: "e1", ease: 2.5, intervalDays: 14, lastReviewed: addDays(TODAY, -3), dueDate: addDays(TODAY, 11), ...o });

  it("early ok grows from days since, not the interval", () => {
    // Early credit is the 3 days since the last review, not the 14-day interval.
    const r = rateSong(early(), "ok", TODAY).intervalDays;
    expect(r).toBe(Math.round(Math.round(3 * 2.5) * F("e1")));
    expect(r).toBeGreaterThanOrEqual(1);
    expect(r).toBeLessThan(Math.round(14 * 2.5)); // old full credit
  });
  it("early solid on a top-up-shaped song (dueDate = today) is about 3 x ease x 1.3, not 51", () => {
    const s = early({ ease: 2.8, dueDate: TODAY });
    const r = rateSong(s, "solid", TODAY);
    expect(r.intervalDays).toBe(Math.round(Math.round(3 * 2.8 * 1.3) * F("e1")));
    expect(r.intervalDays).toBeLessThan(15);
    expect(r.ease).toBe(2.95);
  });
  it("an early rating can shorten an inflated interval", () => {
    const s = early({ id: "inf", intervalDays: 80, lastReviewed: addDays(TODAY, -10), dueDate: addDays(TODAY, 70) });
    const r = rateSong(s, "ok", TODAY);
    expect(r.intervalDays).toBe(Math.round(25 * F("inf")));
    expect(r.intervalDays).toBeLessThan(80);
  });
  it("never-rated early: gap is days since createdAt (interval 14 and interval 1)", () => {
    const nr = (intervalDays: number, createdAt: string) =>
      song({ id: "nr2", ease: 2.0, intervalDays, lastReviewed: null, dueDate: addDays(TODAY, 5), createdAt });
    expect(rateSong(nr(14, "2026-10-20T09:00:00-04:00"), "ok", TODAY).intervalDays).toBe(Math.round(6 * F("nr2")));
    expect(rateSong(nr(1, "2026-10-20T09:00:00-04:00"), "ok", TODAY).intervalDays).toBe(Math.round(6 * F("nr2")));
    expect(rateSong(nr(14, "2026-10-23T09:00:00-04:00"), "ok", TODAY).intervalDays).toBe(2);
  });
  it("on time and late keep the old formula", () => {
    const onTime = mk({ intervalDays: 10, id: "ot" });
    expect(rateSong(onTime, "ok", TODAY).intervalDays).toBe(Math.round(25 * F("ot")));
    const late = mk({ intervalDays: 10, late: 10, id: "lt" });
    expect(rateSong(late, "ok", TODAY).intervalDays).toBe(Math.round(50 * F("lt")));
    const past = song({ id: "pd", ease: 2.5, intervalDays: 5, lastReviewed: addDays(TODAY, -12), dueDate: addDays(TODAY, -7) });
    expect(rateSong(past, "ok", TODAY).intervalDays).toBe(Math.round(30 * F("pd")));
  });
  it("mismatched record (dueDate = today, daysSince < interval) counts as early: gap 10", () => {
    const s = song({ id: "mm", ease: 2.5, intervalDays: 30, lastReviewed: addDays(TODAY, -10), dueDate: TODAY });
    expect(rateSong(s, "ok", TODAY).intervalDays).toBe(Math.round(25 * F("mm")));
  });
  it("early rough is capped at ok; uncapped early rough is interval / 2", () => {
    const s = early({ id: "rc", intervalDays: 80, lastReviewed: addDays(TODAY, -10), dueDate: addDays(TODAY, 70) });
    const rough = rateSong(s, "rough", TODAY).intervalDays;
    expect(rough).toBe(rateSong(s, "ok", TODAY).intervalDays);
    const u = early({ id: "ru", intervalDays: 14, lastReviewed: addDays(TODAY, -13), dueDate: addDays(TODAY, 1) });
    expect(rateSong(u, "rough", TODAY).intervalDays).toBe(Math.round(7 * F("ru")));
  });
  it("rough <= ok <= solid for early songs over a grid", () => {
    for (const ease of [1.3, 2.0, 2.5, 3.0]) for (const intervalDays of [2, 14, 80]) for (const since of [0, 1, 3, 10]) for (const id of ["a", "b", "c", "d"]) {
      if (since >= intervalDays) continue;
      const s = song({ id, ease, intervalDays, lastReviewed: addDays(TODAY, -since), dueDate: TODAY });
      const [r, o, so] = RATINGS.map((x) => rateSong(s, x, TODAY).intervalDays);
      expect(r).toBeLessThanOrEqual(o!);
      expect(o).toBeLessThanOrEqual(so!);
    }
  });
  it("never exceeds maxIntervalDays (90)", () => {
    expect(sr.maxIntervalDays).toBe(90);
    for (const ease of [2.5, 3.0]) for (const intervalDays of [1, 30, 90, 200, 365]) for (const late of [0, 100]) for (const id of ["a", "b"]) {
      for (const rt of RATINGS) {
        expect(rateSong(mk({ ease, intervalDays, late, id }), rt, TODAY).intervalDays).toBeLessThanOrEqual(90);
        const e = song({ id, ease, intervalDays, lastReviewed: addDays(TODAY, -40), dueDate: TODAY });
        expect(rateSong(e, rt, TODAY).intervalDays).toBeLessThanOrEqual(90);
      }
    }
  });
});

describe("newSong", () => {
  it("starts at initial ease/interval, never reviewed, due within 0..7 days, all offsets seen", () => {
    const seen = new Set<number>();
    for (let i = 0; i < 500; i++) {
      const s = newSong({ id: `n-${i}`, title: "T", createdAt: "2026-10-23T09:00:00-04:00" }, TODAY);
      expect(s.ease).toBe(sr.easeInitial);
      expect(s.intervalDays).toBe(sr.initialIntervalDays);
      expect(s.lastReviewed).toBeNull();
      const off = diffDays(s.dueDate, TODAY);
      expect(off).toBeGreaterThanOrEqual(0);
      expect(off).toBeLessThanOrEqual(7);
      seen.add(off);
      expect(() => validateSong(s)).not.toThrow();
    }
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
  it("is deterministic", () => {
    const a = newSong({ id: "x", title: "T", createdAt: "2026-10-23T09:00:00-04:00" }, TODAY);
    expect(newSong({ id: "x", title: "T", createdAt: "2026-10-23T09:00:00-04:00" }, TODAY)).toEqual(a);
  });
});

describe("pickOrder and dailySelection", () => {
  const due = (id: string, dueDate: string, extra = {}) => song({ id, dueDate, lastReviewed: null, ...extra });
  it("oldest due first, excludes future, same order on two days for equal due dates", () => {
    const songs = [due("c", "2026-10-20"), due("a", "2026-10-22"), due("b", "2026-10-20"), due("z", "2026-10-24"), due("d", "2026-10-22")];
    const ids = (t: string) => pickOrder(songs, t).map((s) => s.id);
    const day1 = ids(TODAY);
    expect(day1).not.toContain("z");
    expect(day1.slice(0, 2).sort()).toEqual(["b", "c"]);
    expect(day1.slice(2).sort()).toEqual(["a", "d"]);
    const day2 = ids("2026-10-24").filter((x) => x !== "z");
    expect(day2).toEqual(day1);
    expect(pickOrder([...songs].reverse(), TODAY).map((s) => s.id)).toEqual(day1);
  });
  it("caps at songsPerDay, 0 gives empty", () => {
    const songs = ["a", "b", "c", "d", "e"].map((id) => due(id, "2026-10-20"));
    expect(dailySelection(songs, TODAY, 3)).toHaveLength(3);
    expect(dailySelection(songs, TODAY, 0)).toEqual([]);
    expect(dailySelection(songs, TODAY, 99)).toHaveLength(5);
  });
  it("an extra rated today does not shrink the room: every due pick stays", () => {
    const due5 = ["a", "b", "c", "d", "e"].map((id) => due(id, "2026-10-20"));
    const base = dailySelection(due5, TODAY, 3).map((s) => s.id);
    const extra = song({ id: "x", dueDate: "2026-10-30", intervalDays: 7, lastReviewed: TODAY, extraOn: TODAY });
    const sel = dailySelection([...due5, extra], TODAY, 3).map((s) => s.id);
    expect(sel).toHaveLength(4);
    expect(sel).toContain("x");
    for (const id of base) expect(sel).toContain(id);
  });
  it("a due pick that was rated stays a pick: it uses room", () => {
    const due5 = ["a", "b", "c", "d", "e"].map((id) => due(id, "2026-10-20"));
    const sel = dailySelection(due5, TODAY, 3);
    const rated = due5.map((s) => (s.id === sel[0]!.id ? { ...rateSong(s, "ok", TODAY), extraOn: null } : s));
    expect(dailySelection(rated, TODAY, 3)).toHaveLength(3);
  });
  it("songsPerDay 0 lists rated extras and no due songs", () => {
    const due2 = ["a", "b"].map((id) => due(id, "2026-10-20"));
    const extra = song({ id: "x", dueDate: "2026-10-30", intervalDays: 7, lastReviewed: TODAY, extraOn: TODAY });
    expect(dailySelection([...due2, extra], TODAY, 0).map((s) => s.id)).toEqual(["x"]);
  });

  it("no refill after rating: rated songs stay and count toward the cap", () => {
    const songs = ["a", "b", "c", "d", "e"].map((id) => due(id, "2026-10-20"));
    const sel = dailySelection(songs, TODAY, 3);
    const rated = songs.map((s) => (s.id === sel[0]!.id ? rateSong(s, "ok", TODAY) : s));
    const after = dailySelection(rated, TODAY, 3);
    expect(after.map((s) => s.id).sort()).toEqual(sel.map((s) => s.id).sort());
    expect(after).toHaveLength(3);
  });
  it("a shown but unrated song is still shown the next day", () => {
    const songs = ["a", "b", "c", "d", "e"].map((id) => due(id, "2026-10-20"));
    const day1 = dailySelection(songs, TODAY, 2).map((s) => s.id);
    const rated = songs.map((s) => (s.id === day1[0] ? rateSong(s, "solid", TODAY) : s));
    const day2 = dailySelection(rated, "2026-10-24", 2).map((s) => s.id);
    expect(day2).toContain(day1[1]);
  });
  it("lowering songsPerDay drops from the end only", () => {
    const songs = ["a", "b", "c", "d"].map((id) => due(id, "2026-10-20"));
    expect(dailySelection(songs, TODAY, 3).slice(0, 2)).toEqual(dailySelection(songs, TODAY, 2));
  });
});

describe("planTopUp and cap rule (t014)", () => {
  const ids = (l: { id: string }[]) => l.map((s) => s.id);
  const fut = (id: string, dueDate: string, extra = {}) => song({ id, dueDate, lastReviewed: null, createdAt: "2026-10-01T09:00:00+00:00", ...extra });
  it("extras never trigger or block a top-up; an extras-only day pulls a song created today", () => {
    const extra = song({ id: "x", dueDate: "2026-10-30", intervalDays: 7, lastReviewed: TODAY, extraOn: TODAY });
    const later = fut("l", "2026-10-28");
    expect(planTopUp([extra, later], TODAY, 1).map((s) => s.id)).toEqual(["l"]);
    const newToday = fut("n", "2026-10-27", { createdAt: "2026-10-23T09:00:00" });
    expect(planTopUp([extra, newToday], TODAY, 1).map((s) => s.id)).toEqual(["n"]);
    // a rated pick (extraOn null) still fills its slot and keeps the created-today skip
    const pick = { ...extra, id: "p", extraOn: null };
    const lastPlan = planTopUp([pick, fut("d", "2026-10-25"), newToday], TODAY, 2).map((s) => s.id);
    expect(lastPlan).toEqual(["d"]);
  });  it("pulls the soonest-due future songs, only as many as are missing", () => {
    const songs = [fut("a", "2026-10-28"), fut("b", "2026-10-25"), fut("c", "2026-10-26"), fut("d", "2026-10-23")];
    expect(ids(planTopUp(songs, TODAY, 3))).toEqual(["b", "c"]);
    expect(ids(planTopUp(songs, TODAY, 1))).toEqual([]);
  });
  it("pulls the least recently practised first (never rated, then oldest review), ties by soonest due", () => {
    const songs = [
      fut("recent", "2026-10-24", { lastReviewed: "2026-10-22" }),
      fut("old", "2026-10-30", { lastReviewed: "2026-10-01" }),
      fut("never", "2026-11-05"),
      fut("old2", "2026-10-26", { lastReviewed: "2026-10-01" }),
    ];
    expect(ids(planTopUp(songs, TODAY, 3))).toEqual(["never", "old2", "old"]);
  });
  it("rotates through the whole repertoire instead of re-pulling the songs just rated early", () => {
    let day = "2026-11-01";
    let songs = Array.from({ length: 15 }, (_, i) =>
      newSong({ id: `id-${i}`, title: `S${i}`, createdAt: "2026-10-01T10:00:00+00:00" }, "2026-10-01"),
    );
    const played = new Map<string, number>();
    for (let d = 0; d < 30; d++) {
      const pulled = new Set(planTopUp(songs, day, 3).map((s) => s.id));
      songs = songs.map((s) => (pulled.has(s.id) ? { ...s, dueDate: day } : s));
      const picks = new Set(dailySelection(songs, day, 3).map((s) => s.id));
      songs = songs.map((s) => (picks.has(s.id) ? rateSong(s, d % 2 ? "ok" : "solid", day) : s));
      for (const id of picks) played.set(id, (played.get(id) ?? 0) + 1);
      day = addDays(day, 1);
    }
    expect(played.size).toBe(15);
    expect(Math.max(...played.values())).toBeLessThanOrEqual(8);
  });
  it("is a no-op when rated + due already fill songsPerDay, or songsPerDay is 0", () => {
    const songs = [fut("a", "2026-10-20"), fut("b", "2026-10-21"), fut("c", "2026-10-30")];
    expect(planTopUp(songs, TODAY, 2)).toEqual([]);
    expect(planTopUp(songs, TODAY, 0)).toEqual([]);
  });
  it("counts songs rated today and never pulls them", () => {
    const rated = fut("r", "2026-10-29", { lastReviewed: TODAY });
    const songs = [rated, fut("a", "2026-10-25"), fut("b", "2026-10-26")];
    expect(ids(planTopUp(songs, TODAY, 2))).toEqual(["a"]);
  });
  it("skips songs created today when something is due, includes them when nothing is", () => {
    const fresh = fut("n", "2026-10-24", { createdAt: "2026-10-23T09:00:00+00:00" });
    const old = fut("o", "2026-10-27");
    const dueOne = fut("d", "2026-10-22");
    expect(ids(planTopUp([fresh, old, dueOne], TODAY, 3))).toEqual(["o"]);
    expect(ids(planTopUp([fresh, old], TODAY, 2))).toEqual(["n", "o"]);
  });
  it("created-today uses the local date of createdAt, not a string slice", () => {
    const offset = (-new Date("2026-10-23T12:00:00").getTimezoneOffset());
    const sign = offset >= 0 ? "+" : "-";
    const hh = String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0");
    const mm = String(Math.abs(offset) % 60).padStart(2, "0");
    const local = `2026-10-23T00:30:00${sign}${hh}:${mm}`;
    const fresh = fut("n", "2026-10-24", { createdAt: local });
    expect(ids(planTopUp([fresh, fut("d", "2026-10-22")], TODAY, 2))).toEqual([]);
  });
  it("keeps every rated row when songsPerDay drops below the rated count; unrated fill max(0, spd - rated)", () => {
    const rated = ["r1", "r2", "r3"].map((id) => fut(id, "2026-10-29", { lastReviewed: TODAY }));
    const due = ["a", "b"].map((id) => fut(id, "2026-10-20"));
    const songs = [...rated, ...due];
    expect(dailySelection(songs, TODAY, 2)).toHaveLength(3);
    expect(dailySelection(songs, TODAY, 2).every((s) => s.lastReviewed === TODAY)).toBe(true);
    expect(dailySelection(songs, TODAY, 4)).toHaveLength(4);
    expect(dailySelection(songs, TODAY, 99)).toHaveLength(5);
    // spd 0: no room for due songs, but rated songs are still listed.
    expect(dailySelection(songs, TODAY, 0)).toEqual(dailySelection(rated, TODAY, 0));
    expect(dailySelection(songs, TODAY, 0).map((s) => s.id).sort()).toEqual(["r1", "r2", "r3"]);
  });
  it("newSong minOffset: default range unchanged, minOffset 1 never gives today", () => {
    for (let i = 0; i < 200; i++) {
      const init = { id: `x${i}`, title: "T", createdAt: "2026-10-23T09:00:00+00:00" };
      const d = diffDays(newSong(init, TODAY, sr, { minOffset: 1 }).dueDate, TODAY);
      expect(d >= 1 && d <= sr.newSongSpreadDays).toBe(true);
    }
    const init = { id: "y", title: "T", createdAt: "2026-10-23T09:00:00+00:00" };
    expect(newSong(init, TODAY)).toEqual(newSong(init, TODAY, sr, { minOffset: 0 }));
  });
});
