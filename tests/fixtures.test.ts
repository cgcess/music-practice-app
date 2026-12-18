import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { Store } from "../src/data/store";

const dir = join(__dirname, "fixtures");
const files = readdirSync(dir).filter((f) => f.endsWith(".json"));

describe("fixtures", () => {
  it("has at least one v1 fixture", () => {
    expect(files.some((f) => f.startsWith("v1-"))).toBe(true);
  });
  it("has a v3 fixture with a set and a null extraOn", () => {
    const d = JSON.parse(readFileSync(join(dir, "v3-extras.json"), "utf8")).data;
    const vals = d.songs.map((x: { extraOn: string | null }) => x.extraOn);
    expect(vals.some((v: string | null) => v !== null)).toBe(true);
    expect(vals).toContain(null);
  });
  it("has a v4 fixture with a non-default pattern", () => {
    const st = JSON.parse(readFileSync(join(dir, "v4-beats.json"), "utf8")).data.settings;
    expect(st.metronomeBeats).toBe(4);
    expect(st.metronomePattern).toEqual([false, true, false, true]);
  });
  it("has a v5 fixture with a pick, an extra and a never-rated song", () => {
    const songs = JSON.parse(readFileSync(join(dir, "v5-readiness.json"), "utf8")).data.songs;
    expect(songs.some((x: { pickedOn: string | null }) => x.pickedOn !== null)).toBe(true);
    expect(songs.some((x: { extraOn: string | null }) => x.extraOn !== null)).toBe(true);
    expect(songs.some((x: { lastReviewed: string | null }) => x.lastReviewed === null)).toBe(true);
  });
  it.each(files)("%s validates and migrates to current", async (f) => {
    const text = readFileSync(join(dir, f), "utf8");
    const s = new Store(`fixture-${f}`);
    await s.importBackup(text);
    const out = await s.exportBackup();
    const expected = JSON.parse(text).data;
    // v1 fixtures predate metronomeBpm: the v1 -> v2 migration adds the literal default 100.
    if (f.startsWith("v1-") && expected.settings) expected.settings.metronomeBpm = 100;
    // v1 and v2 fixtures predate extraOn: the v2 -> v3 migration sets it to null on every song.
    if (f.startsWith("v1-") || f.startsWith("v2-")) {
      expected.songs = expected.songs.map((x: object) => ({ ...x, extraOn: null }));
    }
    // v1..v3 fixtures predate the beat pattern: the v3 -> v4 migration sets 4 beats, all on.
    if (!f.startsWith("v4-") && !f.startsWith("v5-") && expected.settings) {
      expected.settings.metronomeBeats = 4;
      expected.settings.metronomePattern = [true, true, true, true];
    }
    // Fixtures before v5 hold intervalDays/dueDate: the v4 -> v5 migration swaps them for a clamped stability and pickedOn null.
    if (!f.startsWith("v5-")) {
      expected.songs = expected.songs.map(({ intervalDays, dueDate: _d, ...x }: { intervalDays: number; dueDate: string }) => ({
        ...x,
        stability: Math.min(90, Math.max(2, intervalDays)),
        pickedOn: null,
      }));
    }
    expect(out.data).toEqual(expected);
    await s.close();
  });
});
