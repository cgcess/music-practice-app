import { describe, expect, it } from "vitest";
import { migrate } from "../src/data/migrate";
import { migrations } from "../src/data/migrations";
import { schemaVersion } from "../src/data/schema";

describe("migrate", () => {
  it("real list has three entries and matches schemaVersion", () => {
    expect(migrations).toHaveLength(3);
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
    expect(migrate(d, 2)).toEqual({ tasks: [], songs: songs.map((s) => ({ ...s, extraOn: null })), settings: null });
    expect(songs[0]).not.toHaveProperty("extraOn");
  });
  it("v2 -> v3 keeps an existing extraOn", () => {
    const d = { songs: [{ id: "a", extraOn: "2026-12-16" }] };
    expect(migrate(d, 2)).toEqual(d);
  });
  it("v3 -> v4 adds 4 beats, all on, to settings and keeps the rest", () => {
    const settings = { songsPerDay: 3, metronomeBpm: 90 };
    const d = { tasks: [], songs: [], settings };
    expect(migrate(d, 3)).toEqual({
      tasks: [], songs: [],
      settings: { ...settings, metronomeBeats: 4, metronomePattern: [true, true, true, true] },
    });
    expect(settings).not.toHaveProperty("metronomeBeats");
  });
  it("v3 -> v4 leaves null settings alone", () => {
    const d = { tasks: [], songs: [], settings: null };
    expect(migrate(d, 3)).toEqual(d);
  });
  it("v4 data is a no-op", () => {
    const d = { tasks: [] };
    expect(migrate(d, 4)).toBe(d);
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
    expect(() => migrate({}, 5)).toThrow(/newer/);
    expect(() => migrate({}, 0)).toThrow(/invalid/);
  });
});
