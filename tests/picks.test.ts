import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { ensurePicks, withPicksLock } from "../src/app/picks";
import { rateOnDay } from "../src/app/rating";
import { makeRepertoirePort } from "../src/app/repertoirePort";
import { makeTodayPort } from "../src/app/todayPort";
import { getEffectiveConfig } from "../src/config";
import { Store } from "../src/data/store";
import { addDays } from "../src/dates";
import { dailySelection } from "../src/sr/scheduler";
import { settings, song } from "./helpers";

const DAY = "2026-10-23";
let n = 0;
const deps = (today = DAY) => ({ newId: () => "x", nowIso: () => "2026-10-23T12:00:00+00:00", getEffectiveConfig, today: () => today });
const ago = (id: string, k: number | null, o: Partial<ReturnType<typeof song>> = {}) =>
  song({ id, lastReviewed: k === null ? null : addDays(DAY, -k), stability: 4, ...o });
const seed = async (spd: number, count = 6) => {
  const store = new Store(`picks-${++n}-${Math.random()}`);
  await store.putSettings({ ...settings(), songsPerDay: spd });
  for (let i = 0; i < count; i++) await store.putSong(ago(`s${i}`, 12 - i));
  return store;
};
const picked = async (store: Store, day = DAY) => (await store.listSongs()).filter((s) => s.pickedOn === day).map((s) => s.id).sort();
const setPerDay = (store: Store, v: number) => store.putSettings({ ...settings(), songsPerDay: v });

describe("ensurePicks", () => {
  it("two concurrent calls from an empty start give exactly songsPerDay picks", async () => {
    const store = await seed(3);
    const [a, b] = await Promise.all([ensurePicks(store, deps()), ensurePicks(store, deps())]);
    expect(await picked(store)).toEqual(["s0", "s1", "s2"]);
    expect(a.songs.filter((s) => s.pickedOn === DAY)).toHaveLength(3);
    expect(b.songs).toEqual(a.songs);
  });
  it("a repeat call with picks present changes nothing", async () => {
    const store = await seed(3);
    await ensurePicks(store, deps());
    const before = await store.listSongs();
    let puts = 0;
    const spy = Object.create(store) as Store;
    spy.putSong = async (s) => {
      puts++;
      return store.putSong(s);
    };
    await ensurePicks(spy, deps());
    expect(puts).toBe(0);
    expect(await store.listSongs()).toEqual(before);
  });
  it("a rejected call does not wedge the queue", async () => {
    const store = await seed(2);
    const broken = Object.create(store) as Store;
    broken.listSongs = async () => {
      throw new Error("db gone");
    };
    const bad = ensurePicks(broken, deps());
    const good = ensurePicks(store, deps());
    await expect(bad).rejects.toThrow("db gone");
    expect((await good).songs.filter((s) => s.pickedOn === DAY)).toHaveLength(2);
    await expect(withPicksLock(async () => 7)).resolves.toBe(7);
  });
  it("raising songsPerDay mid-day adds the next-ready songs and keeps the picks", async () => {
    const store = await seed(2);
    await ensurePicks(store, deps());
    await setPerDay(store, 4);
    await ensurePicks(store, deps());
    expect(await picked(store)).toEqual(["s0", "s1", "s2", "s3"]);
  });
  it("lowering un-picks surplus unrated picks and never a rated one", async () => {
    const store = await seed(4);
    await ensurePicks(store, deps());
    await rateOnDay(store, deps(), "s3", "ok"); // a low-readiness pick, rated
    await setPerDay(store, 2);
    await ensurePicks(store, deps());
    expect(await picked(store)).toEqual(["s0", "s3"]);
  });
  it("lowering below the rated picks removes only unrated ones", async () => {
    const store = await seed(3);
    await ensurePicks(store, deps());
    await rateOnDay(store, deps(), "s0", "ok");
    await rateOnDay(store, deps(), "s1", "ok");
    await setPerDay(store, 1);
    await ensurePicks(store, deps());
    expect(await picked(store)).toEqual(["s0", "s1"]);
    expect(dailySelection(await store.listSongs(), DAY)).toHaveLength(2);
  });
  it("a stale pickedOn from an earlier day is ignored on the next day", async () => {
    const store = await seed(2);
    await ensurePicks(store, deps());
    const next = addDays(DAY, 1);
    const r = await ensurePicks(store, deps(next));
    expect(r.songs.filter((s) => s.pickedOn === next)).toHaveLength(2);
    expect(await picked(store, next)).toHaveLength(2);
  });
});

describe("rating and the picks lock", () => {
  it("rating a pick, then re-creating the ports, leaves today's picks unchanged", async () => {
    const store = await seed(3);
    const port = makeTodayPort(store, deps());
    const first = (await port.listTodaySongs()).songs.map((s) => s.id);
    await port.rateTodaySong(first[0]!, "ok");
    const sel = dailySelection(await store.listSongs(), DAY).map((s) => s.id);
    for (let i = 0; i < 2; i++) {
      expect((await makeTodayPort(store, deps()).listTodaySongs()).songs.map((s) => s.id).sort()).toEqual([...first].sort());
      await makeRepertoirePort(store, deps()).listSongs();
    }
    expect(dailySelection(await store.listSongs(), DAY).map((s) => s.id)).toEqual(sel);
    expect(await picked(store)).toEqual([...first].sort());
  });
  it("a rate run together with an ensurePicks after songsPerDay is lowered keeps the un-pick", async () => {
    const store = await seed(3);
    await ensurePicks(store, deps()); // s0 s1 s2
    await setPerDay(store, 1);
    // s2 is the lowest-readiness unrated pick. Rating s0 runs first and must not write a stale pickedOn for s2.
    await Promise.all([rateOnDay(store, deps(), "s0", "ok"), ensurePicks(store, deps())]);
    expect(await picked(store)).toEqual(["s0"]);
    expect((await store.getSong("s0"))).toMatchObject({ lastReviewed: DAY, extraOn: null, pickedOn: DAY });
  });
  it("rating a song that lowering un-picks in the same run rates it as an extra", async () => {
    const store = await seed(3);
    await ensurePicks(store, deps());
    await setPerDay(store, 1);
    await rateOnDay(store, deps(), "s2", "ok"); // plan runs first: s2 is un-picked, so this is an extra
    expect(await store.getSong("s2")).toMatchObject({ extraOn: DAY, pickedOn: null });
    expect(await picked(store)).toEqual(["s0"]);
  });
  it("Undo restores the post-pick record", async () => {
    const store = await seed(2);
    const snap = await rateOnDay(store, deps(), "s0", "ok");
    expect(snap.pickedOn).toBe(DAY);
    await store.putSong(snap);
    expect(await store.getSong("s0")).toEqual(snap);
  });
  it("a second rating the same day throws Already rated today", async () => {
    const store = await seed(2);
    await rateOnDay(store, deps(), "s0", "ok");
    await expect(rateOnDay(store, deps(), "s0", "rough")).rejects.toThrow("Already rated today");
  });
  it("rating a pick on the next day uses that day's picks, not the stale ones", async () => {
    const store = await seed(2);
    await ensurePicks(store, deps());
    const next = addDays(DAY, 1);
    // s0 and s1 were picked on DAY. On `next` the plan picks afresh; s0 was never rated, so it is a pick again and not an extra.
    await rateOnDay(store, deps(next), "s0", "ok");
    expect(await store.getSong("s0")).toMatchObject({ pickedOn: next, extraOn: null });
    expect(await picked(store, next)).toHaveLength(2);
  });
});
