import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Store } from "../src/data/store";
import { ValidationError } from "../src/data/schema";
import { settings, song, task } from "./helpers";

let s: Store;
let n = 0;
beforeEach(() => { s = new Store(`test-store-${n++}`); });
afterEach(async () => { await s.close(); });

describe("store", () => {
  it("round-trips a task", async () => {
    await s.putTask(task());
    expect(await s.getTask("t-1")).toEqual(task());
    expect(await s.listTasks()).toEqual([task()]);
    await s.deleteTask("t-1");
    expect(await s.getTask("t-1")).toBeUndefined();
  });
  it("round-trips a song", async () => {
    await s.putSong(song());
    expect(await s.getSong("s-1")).toEqual(song());
    await s.deleteSong("s-1");
    expect(await s.listSongs()).toEqual([]);
  });
  it("round-trips settings without a key field", async () => {
    expect(await s.getSettings()).toBeNull();
    await s.putSettings(settings());
    expect(await s.getSettings()).toEqual(settings());
    expect(Object.keys((await s.exportBackup()).data.settings!)).toEqual(Object.keys(settings()));
  });
  it("rejects invalid writes and stores nothing", async () => {
    await expect(s.putTask(task({ minutes: 0 }))).rejects.toThrow(ValidationError);
    await expect(s.putTask({ ...task(), extra: 1 })).rejects.toThrow(ValidationError);
    await expect(s.putSong(song({ title: "" }))).rejects.toThrow(ValidationError);
    await expect(s.putSettings({})).rejects.toThrow(ValidationError);
    expect(await s.listTasks()).toEqual([]);
    expect(await s.listSongs()).toEqual([]);
  });
});

describe("store IndexedDB upgrade", () => {
  const v2Song = {
    id: "old-1", title: "Old", ease: 2.5, intervalDays: 3, dueDate: "2026-10-25",
    lastReviewed: "2026-10-22", createdAt: "2026-10-01T09:00:00-04:00",
  };
  /** What the v2 song above looks like after the v4 upgrade: stability = intervalDays (3), no dueDate, pickedOn null. */
  const upgraded = (o: object = {}) => ({
    id: "old-1", title: "Old", ease: 2.5, stability: 3, lastReviewed: "2026-10-22", extraOn: null, pickedOn: null,
    createdAt: "2026-10-01T09:00:00-04:00", ...o,
  });
  const openRaw = (name: string, onVersionChange?: (db: IDBDatabase) => void) =>
    new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore("tasks", { keyPath: "id" });
        r.result.createObjectStore("songs", { keyPath: "id" });
        r.result.createObjectStore("settings");
      };
      r.onsuccess = () => {
        const db = r.result;
        if (onVersionChange) db.onversionchange = () => onVersionChange(db);
        res(db);
      };
      r.onerror = () => rej(r.error);
    });
  const putRaw = (db: IDBDatabase, store: string, v: unknown) =>
    new Promise<void>((res, rej) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).put(v);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  const name = () => `test-upgrade-${n++}`;

  it("upgrades a v1 database in place: songs gain extraOn null, everything else untouched", async () => {
    const nm = name();
    const raw = await openRaw(nm);
    await putRaw(raw, "songs", v2Song);
    await putRaw(raw, "songs", { ...v2Song, id: "old-2", lastReviewed: null, extraOn: null });
    await putRaw(raw, "tasks", task());
    await new Promise<void>((res, rej) => {
      const tx = raw.transaction("settings", "readwrite");
      tx.objectStore("settings").put(settings(), "settings");
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    raw.close();
    const st = new Store(nm);
    expect(await st.getSettings()).toEqual(settings());
    expect(await st.getSong("old-1")).toEqual(upgraded());
    expect((await st.listSongs()).map((x) => x.id).sort()).toEqual(["old-1", "old-2"]);
    expect(await st.listTasks()).toEqual([task()]);
    await st.close();
    const again = new Store(nm);
    expect(await again.getSong("old-1")).toEqual(upgraded());
    await again.close();
  });
  const rawVersion = (name: string, version: number) =>
    new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open(name, version);
      r.onupgradeneeded = () => {
        for (const [n, o] of [["tasks", { keyPath: "id" }], ["songs", { keyPath: "id" }], ["settings", undefined]] as const) {
          if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n, o);
        }
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  const putSettingsRaw = (db: IDBDatabase, v: unknown) =>
    new Promise<void>((res, rej) => {
      const tx = db.transaction("settings", "readwrite");
      tx.objectStore("settings").put(v, "settings");
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  const { metronomeBeats: _mb, metronomePattern: _mp, ...sixField } = settings();

  it("upgrades a v2 database: a 6-field settings record gains the default pattern", async () => {
    const nm = name();
    const raw = await rawVersion(nm, 2);
    await putSettingsRaw(raw, sixField);
    raw.close();
    const st = new Store(nm);
    expect(await st.getSettings()).toEqual(settings());
    await st.close();
  });
  it("upgrades a v1 database: a 6-field settings record gains the default pattern", async () => {
    const nm = name();
    const raw = await openRaw(nm);
    await putSettingsRaw(raw, sixField);
    raw.close();
    const st = new Store(nm);
    expect(await st.getSettings()).toEqual(settings());
    await st.close();
  });
  it("upgrades a v2 database: songs gain extraOn, stability and pickedOn in one pass", async () => {
    const nm = name();
    const raw = await rawVersion(nm, 2);
    await putRaw(raw, "songs", { ...v2Song, extraOn: "2026-10-22", intervalDays: 200 });
    await putRaw(raw, "songs", { ...v2Song, id: "old-2", intervalDays: 1, extraOn: null });
    raw.close();
    const st = new Store(nm);
    expect(await st.getSong("old-1")).toEqual(upgraded({ extraOn: "2026-10-22", stability: 90 }));
    expect(await st.getSong("old-2")).toEqual(upgraded({ id: "old-2", stability: 2 }));
    await st.close();
  });
  it("upgrades a v3 database: songs gain stability and pickedOn, settings are untouched", async () => {
    const nm = name();
    const raw = await rawVersion(nm, 3);
    await putRaw(raw, "songs", { ...v2Song, extraOn: null });
    await putSettingsRaw(raw, settings());
    raw.close();
    const st = new Store(nm);
    expect(await st.getSong("old-1")).toEqual(upgraded());
    expect(await st.getSettings()).toEqual(settings());
    await st.close();
  });
  it("upgrades a v2 database with no settings record", async () => {
    const nm = name();
    (await rawVersion(nm, 2)).close();
    const st = new Store(nm);
    expect(await st.getSettings()).toBeNull();
    await st.close();
  });
  it("keeps an existing extraOn and works on a fresh database", async () => {
    const nm = name();
    const raw = await openRaw(nm);
    await putRaw(raw, "songs", { ...v2Song, extraOn: "2026-10-22" });
    raw.close();
    const st = new Store(nm);
    expect((await st.getSong("old-1"))?.extraOn).toBe("2026-10-22");
    await st.close();
    const fresh = new Store(name());
    await fresh.putSong(song({ extraOn: "2026-10-22" }));
    expect((await fresh.getSong("s-1"))?.extraOn).toBe("2026-10-22");
    await fresh.close();
  });
  it("lets the upgrade finish when the old connection closes on versionchange", async () => {
    const nm = name();
    const raw = await openRaw(nm, (db) => db.close());
    await putRaw(raw, "songs", v2Song);
    const st = new Store(nm);
    expect(await st.getSong("old-1")).toEqual(upgraded());
    await st.close();
  });
  it("rejects instead of hanging when an old connection ignores versionchange, and can retry", async () => {
    const nm = name();
    const raw = await openRaw(nm, () => {});
    await putRaw(raw, "songs", v2Song);
    const st = new Store(nm);
    await expect(st.listSongs()).rejects.toThrow("Close other open copies of the app, then reload");
    raw.close();
    expect(await st.getSong("old-1")).toEqual(upgraded());
    await st.close();
  });
  it("leaves no orphan connection when a blocked open later succeeds", async () => {
    const nm = name();
    const raw = await openRaw(nm, () => {});
    await putRaw(raw, "songs", v2Song);
    const st = new Store(nm);
    await expect(st.listSongs()).rejects.toThrow("Close other open copies of the app, then reload");
    raw.close();
    await new Promise((r) => setTimeout(r, 20));
    // An orphan connection would block a delete (it has no versionchange handler).
    const blocked = await new Promise<boolean>((res, rej) => {
      let b = false;
      const r = indexedDB.deleteDatabase(nm);
      r.onblocked = () => (b = true);
      r.onsuccess = () => res(b);
      r.onerror = () => rej(r.error);
    });
    expect(blocked).toBe(false);
  });
  it("yields to a versionchange (database deleted) and reopens on the next call", async () => {
    const nm = name();
    const st = new Store(nm);
    await st.putSong(song());
    await new Promise<void>((res, rej) => {
      const r = indexedDB.deleteDatabase(nm);
      r.onsuccess = () => res();
      r.onerror = () => rej(r.error);
    });
    expect(await st.listSongs()).toEqual([]);
    await st.putSong(song());
    expect((await st.listSongs()).length).toBe(1);
    await st.close();
  });
});
