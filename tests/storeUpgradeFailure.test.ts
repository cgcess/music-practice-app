import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/data/migrations/v2-to-v3", async (orig) => {
  const actual = await orig<typeof import("../src/data/migrations/v2-to-v3")>();
  return {
    ...actual,
    addExtraOn: (s: object) => {
      if ((s as { id?: string }).id === "boom") throw new Error("cannot upgrade this song");
      return actual.addExtraOn(s);
    },
  };
});
import { Store } from "../src/data/store";

const ok = {
  id: "a-ok", title: "Fine", ease: 2.5, intervalDays: 3, dueDate: "2026-10-25",
  lastReviewed: "2026-10-22", createdAt: "2026-10-01T09:00:00-04:00",
};
const boom = { ...ok, id: "boom", title: "Boom" };

describe("store upgrade failure", () => {
  it("aborts: v1 stays at version 1 with its data intact, and the open rejects with a clear error", async () => {
    const nm = "test-upgrade-fail";
    const raw = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open(nm, 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore("tasks", { keyPath: "id" });
        const songs = r.result.createObjectStore("songs", { keyPath: "id" });
        songs.put(ok);
        songs.put(boom);
        r.result.createObjectStore("settings");
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    raw.close();
    const st = new Store(nm);
    await expect(st.listSongs()).rejects.toThrow(/Could not open the database \(your data is unchanged\)/);
    const probe = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open(nm);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    expect(probe.version).toBe(1);
    const got = await new Promise<unknown[]>((res, rej) => {
      const q = probe.transaction("songs").objectStore("songs").getAll();
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
    expect(got).toEqual([ok, boom]);
    probe.close();
    await st.close();
  });
});
