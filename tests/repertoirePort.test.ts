import "fake-indexeddb/auto";
// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { makeRepertoirePort } from "../src/app/repertoirePort";
import { config, getEffectiveConfig } from "../src/config";
import { Store } from "../src/data/store";
import { addDays } from "../src/dates";
import { dailySelection, isEligible, rateSong } from "../src/sr/scheduler";
import { makeTodayPort } from "../src/app/todayPort";
import { settings, song } from "./helpers";

let n = 0;
const deps = () => {
  let ids = 0;
  return { newId: () => `id-${++ids}`, nowIso: () => "2026-10-23T12:00:00+00:00", getEffectiveConfig, today: () => "2026-10-23" };
};
const setup = () => {
  const store = new Store(`repport-${++n}-${Math.random()}`);
  return { store, port: makeRepertoirePort(store, deps()) };
};

describe("repertoirePort", () => {
  it("repertoireStrength counts the whole repertoire and writes nothing", async () => {
    const { port, store } = setup();
    await store.putSong(song({ id: "a", ease: 2.8 }));
    await store.putSong(song({ id: "b", ease: 2.5 }));
    await store.putSong(song({ id: "c", ease: 2.0 }));
    await store.putSong(song({ id: "d", ease: 3.0, lastReviewed: null }));
    const before = await store.listSongs();
    expect(await port.repertoireStrength()).toEqual({ well: 1, okay: 1, poorly: 1, fresh: 1 });
    expect(await store.listSongs()).toEqual(before);
  });
  it("adds a trimmed song with new-song scheduling", async () => {
    const { port, store } = setup();
    await port.addSong("  Autumn Leaves  ");
    const [s] = await store.listSongs();
    expect(s).toMatchObject({ id: "id-1", title: "Autumn Leaves", ease: 2.5, stability: 2, lastReviewed: null, extraOn: null, pickedOn: null, createdAt: "2026-10-23T12:00:00+00:00" });
    await expect(port.addSong("   ")).rejects.toThrow();
  });

  it("bulk add: blanks, existing in other case, in-list duplicate give exact counts", async () => {
    const { port } = setup();
    await port.addSong("Blue Bossa");
    const res = await port.addSongs(["  Satin Doll ", "", "   ", "blue bossa", "Satin DOLL", "Misty", "Misty "]);
    expect(res).toEqual({ added: 2, skipped: 3 });
    expect((await port.listSongs()).map((s) => s.title).sort()).toEqual(["Blue Bossa", "Misty", "Satin Doll"]);
  });

  it("renames, and rejects blank or unknown", async () => {
    const { port } = setup();
    await port.addSong("Old");
    await port.renameSong("id-1", " New ");
    expect((await port.listSongs())[0]!.title).toBe("New");
    await expect(port.renameSong("id-1", " ")).rejects.toThrow();
    await expect(port.renameSong("nope", "x")).rejects.toThrow("Song not found");
  });

  it("delete returns the exact record and restore puts it back", async () => {
    const { port, store } = setup();
    await port.addSong("Keep");
    const before = (await store.getSong("id-1"))!;
    const snap = await port.deleteSong("id-1");
    expect(snap).toEqual(before);
    expect(await store.listSongs()).toEqual([]);
    await port.restoreSong(snap);
    expect(await store.getSong("id-1")).toEqual(before);
    await expect(port.deleteSong("nope")).rejects.toThrow("Song not found");
  });

  it("never-rated songs list oldest createdAt first, then by the id hash", async () => {
    const { port, store } = setup();
    await store.putSettings({ ...settings(), songsPerDay: 0 });
    await store.putSong(song({ id: "3", lastReviewed: null, createdAt: "2026-10-03T09:00:00-04:00" }));
    await store.putSong(song({ id: "2", lastReviewed: null, createdAt: "2026-10-01T09:00:00-04:00" }));
    await store.putSong(song({ id: "1", lastReviewed: null, createdAt: "2026-10-02T09:00:00-04:00" }));
    expect((await port.listSongs()).map((s) => s.id)).toEqual(["2", "1", "3"]);
  });

  describe("songsPerDay", () => {
    it("falls back to the config default with no Settings record", async () => {
      const { port } = setup();
      expect(await port.getSongsPerDay()).toBe(config.songsPerDay);
    });
    it("rounds, clamps, rejects non-finite", async () => {
      const { port, store } = setup();
      await port.setSongsPerDay(3.6);
      expect(await port.getSongsPerDay()).toBe(4);
      await port.setSongsPerDay(99);
      expect(await port.getSongsPerDay()).toBe(config.maxSongsPerDay);
      await port.setSongsPerDay(-1);
      expect(await port.getSongsPerDay()).toBe(0);
      await expect(port.setSongsPerDay(NaN)).rejects.toBeInstanceOf(RangeError);
      await expect(port.setSongsPerDay(Infinity)).rejects.toBeInstanceOf(RangeError);
      expect((await store.getSettings())!.songsPerDay).toBe(0);
    });
    it("keeps other settings and persists across a second port on the same store", async () => {
      const { port, store } = setup();
      await store.putSettings({ songsPerDay: 3, suggestionPeriod: "weekly", timerSound: false, timerVibrate: true, timerOvertime: false, metronomeBpm: 80, metronomeBeats: 4, metronomePattern: [true, true, true, true] });
      await port.setSongsPerDay(7);
      expect(await makeRepertoirePort(store, deps()).getSongsPerDay()).toBe(7);
      expect(await store.getSettings()).toMatchObject({ suggestionPeriod: "weekly", timerSound: false, metronomeBpm: 80, songsPerDay: 7 });
    });
  });
});

describe("repertoirePort bulk add partial failure (t019)", () => {
  const failing = (store: Store, failOn: number) => {
    let puts = 0;
    return {
      ...store,
      getSettings: () => store.getSettings(),
      listSongs: () => store.listSongs(),
      getSong: (id: string) => store.getSong(id),
      putSong: async (s: Parameters<Store["putSong"]>[0]) => {
        if (++puts === failOn) throw new Error("disk full");
        return store.putSong(s);
      },
    } as unknown as Store;
  };
  it("a failure after the first write reports the partial result", async () => {
    const { store } = setup();
    const res = await makeRepertoirePort(failing(store, 2), deps()).addSongs(["A", "B", "C"]);
    expect(res).toEqual({ added: 1, skipped: 0, error: "disk full" });
    expect((await store.listSongs()).map((s) => s.title)).toEqual(["A"]);
  });
  it("a failure on the first write still throws; success has no error key", async () => {
    const { store, port } = setup();
    await expect(makeRepertoirePort(failing(store, 1), deps()).addSongs(["A"])).rejects.toThrow("disk full");
    expect(await port.addSongs(["X", "Y"])).toEqual({ added: 2, skipped: 0 });
  });
});

const DAY = "2026-10-23";
/** A song last rated `ago` days before DAY, stability 4 (never rated when `ago` is null). */
const ago = (id: string, n: number | null, o: Partial<ReturnType<typeof song>> = {}) =>
  song({ id, lastReviewed: n === null ? null : addDays(DAY, -n), stability: 4, ...o });

describe("repertoirePort queue (t032)", () => {
  const counting = (store: Store, opts: { failPut?: boolean; onList?: () => Promise<void> } = {}) => {
    const c = { puts: 0 };
    const wrapped = {
      getSettings: () => store.getSettings(),
      getSong: (id: string) => store.getSong(id),
      listSongs: async () => {
        const r = await store.listSongs();
        await opts.onList?.();
        return r;
      },
      putSong: async (s: Parameters<Store["putSong"]>[0]) => {
        c.puts++;
        if (opts.failPut) throw new Error("boom");
        return store.putSong(s);
      },
    };
    return { c, wrapped };
  };
  const seed = async (store: Store, spd = 2) => {
    await store.putSettings({ ...settings(), songsPerDay: spd });
    for (const x of [ago("a", 12), ago("b", 9), ago("c", 6), ago("d", 3), ago("hot", 1, { stability: 2 })]) await store.putSong(x);
  };

  it("lists songs by retrievability (today's picks are the lowest R), with status, last played and strength", async () => {
    const { port, store } = setup();
    await seed(store);
    const rows = await port.listSongs();
    expect(rows.map((r) => `${r.id}:${r.status}`)).toEqual(["a:today", "b:today", "c:next", "d:next", "hot:queue"]);
    expect(rows[0]).toMatchObject({ lastReviewed: addDays(DAY, -12), strength: "okay", ratedToday: false });
  });
  it("a second call makes no writes, and the first writes only the picks", async () => {
    const { store } = setup();
    await seed(store);
    const { c, wrapped } = counting(store);
    const port = makeRepertoirePort({ ...wrapped, deleteSong: (id: string) => store.deleteSong(id), putSettings: (x: Parameters<Store["putSettings"]>[0]) => store.putSettings(x) } as unknown as Store, deps());
    await port.listSongs();
    expect(c.puts).toBe(2);
    await port.listSongs();
    expect(c.puts).toBe(2);
  });
  it("each row carries the song's retrievability, null when never played", async () => {
    const { port, store } = setup();
    await store.putSong(song({ id: "s", stability: 10, lastReviewed: "2026-10-13" })); // 10 days at S=10: R = 0.9
    await store.putSong(song({ id: "n", lastReviewed: null }));
    const rows = await port.listSongs();
    expect(rows.find((r) => r.id === "s")!.recall).toBeCloseTo(0.9, 10);
    expect(rows.find((r) => r.id === "n")!.recall).toBeNull();
  });
  it("a song already rated today is not re-picked", async () => {
    const { port, store } = setup();
    await store.putSettings({ ...settings(), songsPerDay: 1 });
    await store.putSong(ago("r", 0));
    await store.putSong(ago("f", 5));
    const rows = await port.listSongs();
    expect(rows.find((r) => r.id === "r")).toMatchObject({ status: "queue", ratedToday: true });
    expect(rows.find((r) => r.id === "f")!.status).toBe("today");
  });
  it("songsPerDay 0 and an empty repertoire make no writes", async () => {
    const a = setup();
    await a.store.putSettings({ ...settings(), songsPerDay: 0 });
    await a.store.putSong(ago("a", 5));
    const ca = counting(a.store);
    await makeRepertoirePort(ca.wrapped as unknown as Store, deps()).listSongs();
    expect(ca.c.puts).toBe(0);
    const b = setup();
    const cb = counting(b.store);
    expect(await makeRepertoirePort(cb.wrapped as unknown as Store, deps()).listSongs()).toEqual([]);
    expect(cb.c.puts).toBe(0);
  });
  it("a failing write still returns the list without rejecting", async () => {
    const { store } = setup();
    await seed(store);
    const { wrapped } = counting(store, { failPut: true });
    const rows = await makeRepertoirePort(wrapped as unknown as Store, deps()).listSongs();
    expect(rows.map((r) => r.id).sort()).toEqual(["a", "b", "c", "d", "hot"]);
    expect(rows.some((r) => r.status === "today")).toBe(false);
  });
  it("a rename between the read and the write is not overwritten", async () => {
    const { store } = setup();
    await seed(store);
    let done = false;
    const { wrapped } = counting(store, {
      onList: async () => {
        if (done) return;
        done = true;
        await store.putSong({ ...(await store.getSong("b"))!, title: "Renamed" });
      },
    });
    await makeRepertoirePort(wrapped as unknown as Store, deps()).listSongs();
    const b = (await store.getSong("b"))!;
    expect(b.title).toBe("Renamed");
    expect(b.pickedOn).toBe(DAY);
  });
  it("a song rated between the read and the write is not picked", async () => {
    const { store } = setup();
    await seed(store);
    let done = false;
    const { wrapped } = counting(store, {
      onList: async () => {
        if (done) return;
        done = true;
        await store.putSong({ ...(await store.getSong("b"))!, lastReviewed: DAY, extraOn: DAY });
      },
    });
    const rows = await makeRepertoirePort(wrapped as unknown as Store, deps()).listSongs();
    expect((await store.getSong("b"))!.pickedOn).toBeNull();
    expect(rows.find((r) => r.id === "b")!.ratedToday).toBe(true);
  });
  it("a song deleted between the read and the write is absent from the list", async () => {
    const { store } = setup();
    await seed(store);
    let done = false;
    const { wrapped } = counting(store, {
      onList: async () => {
        if (done) return;
        done = true;
        await store.deleteSong("b");
      },
    });
    const rows = await makeRepertoirePort(wrapped as unknown as Store, deps()).listSongs();
    expect(rows.map((r) => r.id)).not.toContain("b");
    expect(await store.getSong("b")).toBeUndefined();
  });
  it("a new song ranks first and joins the picks only while there is room", async () => {
    const { port, store } = setup();
    await store.putSettings({ ...settings(), songsPerDay: 2 });
    await store.putSong(ago("a", 9));
    await port.addSong("New");
    expect((await port.listSongs()).map((r) => `${r.title}:${r.status}`)).toEqual(["New:today", "Etude:today"]);
    await port.addSong("Later");
    const rows = await port.listSongs();
    expect(rows.filter((r) => r.status === "today")).toHaveLength(2);
    expect(rows.find((r) => r.title === "Later")!.status).toBe("next");
  });
  it("changing songsPerDay re-labels the queue on the next list", async () => {
    const { port, store } = setup();
    await seed(store, 2);
    await port.listSongs();
    await port.setSongsPerDay(3);
    expect((await port.listSongs()).filter((r) => r.status === "today").map((r) => r.id).sort()).toEqual(["a", "b", "c"]);
    await port.setSongsPerDay(1);
    expect((await port.listSongs()).filter((r) => r.status === "today").map((r) => r.id)).toEqual(["a"]);
  });
});

describe("repertoirePort rating (t028, t032)", () => {
  const mk = async (spd: number, ...songs: ReturnType<typeof song>[]) => {
    const { store, port } = setup();
    await store.putSettings({ ...settings(), songsPerDay: spd });
    for (const s of songs) await store.putSong(s);
    return { store, port, today: makeTodayPort(store, deps()) };
  };
  const picked = async (store: Store) => (await store.listSongs()).filter((s) => s.pickedOn === DAY).map((s) => s.id).sort();

  it("rates a non-pick from Repertoire as an extra", async () => {
    const { store, port, today } = await mk(2, ago("a", 12), ago("b", 10), ago("x", 5));
    await today.listTodaySongs();
    const picksBefore = await picked(store);
    const others = (await store.listSongs()).filter((s) => s.id !== "x");
    expect(picksBefore).toEqual(["a", "b"]);
    const before = (await store.getSong("x"))!;
    expect(await port.rateSong("x", 3)).toEqual(before);
    const after = (await store.getSong("x"))!;
    expect(after).toEqual({ ...rateSong(before, 3, DAY), extraOn: DAY });
    expect(after.pickedOn).toBeNull();
    expect(after.stability).toBe(rateSong(before, 3, DAY).stability);
    // Cooldown: out tomorrow, back the day after.
    expect(isEligible(after, addDays(DAY, 1))).toBe(false);
    expect(isEligible(after, addDays(DAY, 2))).toBe(true);
    // No slot used, no pick changed.
    expect(await picked(store)).toEqual(picksBefore);
    expect((await store.listSongs()).filter((s) => s.id !== "x")).toEqual(others);
    expect(dailySelection(await store.listSongs(), DAY).map((s) => s.id).sort()).toEqual(["a", "b", "x"]);
    expect((await today.listTodaySongs()).songs.find((s) => s.id === "x")!.ratedToday).toBe(true);
    // A pick can still be rated and the pick count stays songsPerDay.
    await port.rateSong("a", 3);
    expect(await picked(store)).toEqual(picksBefore);
    // Tomorrow the extra is on cooldown.
    const next = makeTodayPort(store, { ...deps(), today: () => addDays(DAY, 1) });
    expect((await next.listTodaySongs()).songs.map((s) => s.id)).not.toContain("x");
  });
  it("rates a pick from Repertoire as that pick", async () => {
    const { store, port, today } = await mk(2, ago("a", 12), ago("b", 10), ago("x", 5));
    await today.listTodaySongs();
    await port.rateSong("a", 5);
    const a = (await store.getSong("a"))!;
    expect(a).toMatchObject({ extraOn: null, pickedOn: DAY, lastReviewed: DAY });
    expect(await picked(store)).toEqual(["a", "b"]);
    expect(dailySelection(await store.listSongs(), DAY).filter((s) => s.id === "a")).toHaveLength(1);
    expect((await today.listTodaySongs()).songs).toHaveLength(2);
  });
  it("rating from Repertoire survives reload and tab switch", async () => {
    const { store, port, today } = await mk(2, ago("a", 12), ago("b", 10), ago("x", 5));
    await today.listTodaySongs();
    await port.rateSong("a", 3);
    await port.rateSong("x", 3);
    const sel = dailySelection(await store.listSongs(), DAY).map((s) => s.id);
    const rows = await port.listSongs();
    const again = makeRepertoirePort(store, deps());
    const todayAgain = makeTodayPort(store, deps());
    expect((await todayAgain.listTodaySongs()).songs.map((s) => s.id)).toEqual(sel);
    expect((await again.listSongs()).map((r) => `${r.id}:${r.status}`)).toEqual(rows.map((r) => `${r.id}:${r.status}`));
    expect(await picked(store)).toEqual(["a", "b"]);
  });
  it("a stale extraOn on the old record never carries forward to a pick", async () => {
    const { store, port } = await mk(1, ago("a", 12, { extraOn: addDays(DAY, -12) }));
    await port.rateSong("a", 3);
    expect((await store.getSong("a"))).toMatchObject({ extraOn: null, pickedOn: DAY });
  });
  it("Today rating flags nothing for a pick", async () => {
    const { store, today } = await mk(1, ago("f", 5));
    await today.rateTodaySong("f", 3);
    expect((await store.getSong("f"))!.extraOn).toBeNull();
  });
  it("a second same-day rating rejects and changes nothing", async () => {
    const { store, port } = await mk(0, ago("x", 5));
    await port.rateSong("x", 3);
    const rated = (await store.getSong("x"))!;
    await expect(port.rateSong("x", 1)).rejects.toThrow("Already rated today");
    expect(await store.getSong("x")).toEqual(rated);
    await expect(port.rateSong("nope", 3)).rejects.toThrow("Song not found");
  });
  it("undo restores the previous record including extraOn and pickedOn", async () => {
    const { store, port } = await mk(0, ago("x", 5));
    const snap = await port.rateSong("x", 3);
    expect((await store.getSong("x"))!.extraOn).toBe(DAY);
    await port.restoreRatedSong(snap);
    expect(await store.getSong("x")).toEqual(snap);
    expect(snap).toMatchObject({ extraOn: null, pickedOn: null });
  });
  it("songsPerDay 0: an extra is listed on Today, ratedToday", async () => {
    const { port, today } = await mk(0, ago("a", 9), ago("x", 5));
    await port.rateSong("x", 3);
    expect((await today.listTodaySongs()).songs).toEqual([{ id: "x", title: "Etude", ratedToday: true }]);
  });
});
