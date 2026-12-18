import { describe, expect, it } from "vitest";
import { migrate } from "../src/data/migrate";
import { migrations } from "../src/data/migrations";
import { schemaVersion } from "../src/data/schema";

describe("migrate", () => {
  it("real list has four entries and matches schemaVersion", () => {
    expect(migrations).toHaveLength(4);
    expect(migrations.length + 1).toBe(schemaVersion);
  });
  it("v1 -> v2 adds metronomeBpm 100 to settings and keeps the rest", () => {
    const settings = { songsPerDay: 3, suggestionPeriod: "daily", timerSound: true, timerVibrate: true, timerOvertime: false };
    const d = { tasks: [], songs: [], settings };
    expect(migrate(d, 1, migrations.slice(0, 1))).toEqual({ tasks: [], songs: [], settings: { ...settings, metronomeBpm: 100 } });
    expect(settings).not.toHaveProperty("metronomeBpm");
  });
  it("v1 -> v2 leaves null settings alone", () => {
    const d = { tasks: [], songs: [], settings: null };
    expect(migrate(d, 1, migrations.slice(0, 1))).toEqual(d);
  });
  it("v2 -> v3 adds extraOn null to every song and keeps the rest", () => {
    const songs = [{ id: "a", title: "A" }, { id: "b", title: "B" }];
    const d = { tasks: [], songs, settings: null };
    expect(migrate(d, 2, migrations.slice(0, 2))).toEqual({ tasks: [], songs: songs.map((s) => ({ ...s, extraOn: null })), settings: null });
    expect(songs[0]).not.toHaveProperty("extraOn");
  });
  it("v2 -> v3 keeps an existing extraOn", () => {
    const d = { songs: [{ id: "a", extraOn: "2026-12-16" }] };
    expect(migrate(d, 2, migrations.slice(0, 2))).toEqual(d);
  });
  it("v3 -> v4 adds 4 beats, all on, to settings and keeps the rest", () => {
    const settings = { songsPerDay: 3, metronomeBpm: 90 };
    const d = { tasks: [], songs: [], settings };
    expect(migrate(d, 3, migrations.slice(0, 3))).toEqual({
      tasks: [], songs: [],
      settings: { ...settings, metronomeBeats: 4, metronomePattern: [true, true, true, true] },
    });
    expect(settings).not.toHaveProperty("metronomeBeats");
  });
  it("v3 -> v4 leaves null settings alone", () => {
    const d = { tasks: [], songs: [], settings: null };
    expect(migrate(d, 3, migrations.slice(0, 3))).toEqual(d);
  });
  it("v4 -> v5 turns intervalDays into a clamped stability, drops dueDate and adds pickedOn null", () => {
    const base = { title: "T", ease: 2.5, lastReviewed: null, extraOn: null, createdAt: "2026-10-01T09:00:00-04:00" };
    const songs = [
      { ...base, id: "a", intervalDays: 1, dueDate: "2026-10-02" },
      { ...base, id: "b", intervalDays: 120, dueDate: "2027-02-01" },
      { ...base, id: "c", intervalDays: 7, dueDate: "2026-10-08", lastReviewed: "2026-10-01", extraOn: "2026-10-01" },
    ];
    const out = migrate({ tasks: [], songs, settings: null }, 4) as { songs: Record<string, unknown>[] };
    expect(out.songs.map((s) => s.stability)).toEqual([2, 90, 7]);
    for (const s of out.songs) {
      expect(s).not.toHaveProperty("dueDate");
      expect(s).not.toHaveProperty("intervalDays");
      expect(s.pickedOn).toBeNull();
    }
    expect(out.songs[2]).toMatchObject({ id: "c", ease: 2.5, lastReviewed: "2026-10-01", extraOn: "2026-10-01", createdAt: base.createdAt });
    expect(songs[0]).toHaveProperty("dueDate");
  });
  it("v4 -> v5 leaves data without songs alone", () => {
    const d = { tasks: [], settings: null };
    expect(migrate(d, 4)).toEqual(d);
  });
  it("v5 data is a no-op", () => {
    const d = { tasks: [] };
    expect(migrate(d, 5)).toBe(d);
  });
  it("applies injected migrations in order v1 -> v3", () => {
    const fakes = [
      (d: unknown) => ({ ...(d as object), a: 1 }),
      (d: unknown) => ({ ...(d as object), b: (d as { a: number }).a + 1 }),
    ];
    expect(migrate({}, 1, fakes)).toEqual({ a: 1, b: 2 });
    expect(migrate({ a: 5 }, 2, fakes)).toEqual({ a: 5, b: 6 });
  });
  it("rejects newer or invalid versions", () => {
    expect(() => migrate({}, 6)).toThrow(/newer/);
    expect(() => migrate({}, 0)).toThrow(/invalid/);
  });
});
