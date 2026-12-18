import { describe, expect, it } from "vitest";
import { config } from "../src/config";
import {
  schemaVersion, validateRecord, validateSettings, validateSong, validateTask, ValidationError, newId,
} from "../src/data/schema";
import { settings, song, task } from "./helpers";

describe("task", () => {
  it("accepts valid", () => {
    expect(validateTask(task())).toEqual(task());
    expect(validateTask(task({ days: [0, 6] })).days).toEqual([0, 6]);
  });
  it.each([0, 241, 1.5, "5", NaN])("rejects minutes %s", (m) => {
    expect(() => validateTask(task({ minutes: m as number }))).toThrow(ValidationError);
  });
  it("accepts minutes bounds", () => {
    validateTask(task({ minutes: 1 }));
    validateTask(task({ minutes: 240 }));
  });
  it.each([[[]], [[1, 1]], [[7]], [[-1]], [[1.5]], ["weekly"], [null]])("rejects days %j", (d) => {
    expect(() => validateTask(task({ days: d as never }))).toThrow(ValidationError);
  });
  it("rejects empty name, bad dates, missing and unknown fields", () => {
    expect(() => validateTask(task({ name: "" }))).toThrow(ValidationError);
    expect(() => validateTask(task({ lastCompletedOn: "2026-02-30" }))).toThrow(ValidationError);
    expect(() => validateTask(task({ createdAt: "2026-10-01" }))).toThrow(ValidationError);
    const { name: _n, ...rest } = task();
    expect(() => validateTask(rest)).toThrow(/missing/);
    expect(() => validateTask({ ...task(), extra: 1 })).toThrow(/unknown field/);
  });
});

describe("song", () => {
  it("accepts valid", () => {
    expect(validateSong(song())).toEqual(song());
    validateSong(song({ lastReviewed: null }));
    validateSong(song({ stability: 90 }));
    validateSong(song({ stability: 7.25, pickedOn: "2026-10-22" }));
  });
  it("rejects empty title", () => expect(() => validateSong(song({ title: "" }))).toThrow(ValidationError));
  it.each([1.99, 0, -1, 90.01, 100, 2.005, 3.141, NaN])("rejects stability %s", (n) => {
    expect(() => validateSong(song({ stability: n }))).toThrow(/stability/);
  });
  it("rejects a missing stability or pickedOn, and non-date pickedOn", () => {
    const { stability: _s, ...noStab } = song();
    expect(() => validateSong(noStab)).toThrow(/missing field "stability"/);
    const { pickedOn: _p, ...noPick } = song();
    expect(() => validateSong(noPick)).toThrow(/missing field "pickedOn"/);
    expect(() => validateSong(song({ pickedOn: "2026-02-30" }))).toThrow(/pickedOn/);
    expect(() => validateSong(song({ pickedOn: "nope" }))).toThrow(/pickedOn/);
    expect(() => validateSong({ ...song(), pickedOn: undefined })).toThrow(/pickedOn/);
  });
  it("rejects the removed intervalDays and dueDate fields", () => {
    expect(() => validateSong({ ...song(), intervalDays: 3 })).toThrow(/unknown field "intervalDays"/);
    expect(() => validateSong({ ...song(), dueDate: "2026-10-23" })).toThrow(/unknown field "dueDate"/);
  });
  it("rejects pickedOn equal to extraOn", () => {
    expect(() => validateSong(song({ extraOn: "2026-10-22", pickedOn: "2026-10-22" }))).toThrow(/pickedOn/);
    validateSong(song({ extraOn: "2026-10-22", pickedOn: "2026-10-21" }));
  });
  it.each([1.0, 3.1])("rejects ease %s", (e) => {
    expect(() => validateSong(song({ ease: e }))).toThrow(ValidationError);
  });
  it("accepts extraOn equal to lastReviewed", () => {
    validateSong(song({ extraOn: "2026-10-22" }));
  });
  it("rejects missing, non-date and mismatched extraOn", () => {
    const { extraOn: _x, ...noExtra } = song();
    expect(() => validateSong(noExtra)).toThrow(/missing field "extraOn"/);
    expect(() => validateSong(song({ extraOn: "nope" }))).toThrow(/extraOn/);
    expect(() => validateSong({ ...song(), extraOn: undefined })).toThrow(/extraOn/);
    expect(() => validateSong(song({ extraOn: "2026-10-21" }))).toThrow(/extraOn/);
    expect(() => validateSong(song({ lastReviewed: null, extraOn: "2026-10-22" }))).toThrow(/extraOn/);
  });
  it("rejects unknown field", () => expect(() => validateSong({ ...song(), x: 1 })).toThrow(/unknown field/));
});

describe("settings and records", () => {
  it("accepts and rejects", () => {
    expect(validateSettings(settings())).toEqual(settings());
    expect(() => validateSettings({ ...settings(), suggestionPeriod: "monthly" })).toThrow(ValidationError);
    expect(() => validateSettings({ ...settings(), timerSound: "yes" })).toThrow(ValidationError);
    expect(() => validateSettings({ ...settings(), extra: true })).toThrow(/unknown field/);
  });
  it("has schemaVersion 5", () => expect(schemaVersion).toBe(5));
  it("rejects a bad bar length or pattern", () => {
    const pat = (n: number) => Array(n).fill(true);
    for (const b of [1, 8, 4.5]) {
      expect(() => validateSettings({ ...settings(), metronomeBeats: b, metronomePattern: pat(Math.round(b)) })).toThrow(ValidationError);
    }
    expect(() => validateSettings({ ...settings(), metronomeBeats: 4, metronomePattern: pat(3) })).toThrow(/one entry per beat/);
    expect(() => validateSettings({ ...settings(), metronomePattern: [true, true, true, 1] })).toThrow(ValidationError);
    expect(() => validateSettings({ ...settings(), metronomePattern: "tttt" })).toThrow(ValidationError);
    const { metronomeBeats: _b, ...noBeats } = settings();
    expect(() => validateSettings(noBeats)).toThrow(/missing field "metronomeBeats"/);
    const { metronomePattern: _p, ...noPat } = settings();
    expect(() => validateSettings(noPat)).toThrow(/missing field "metronomePattern"/);
    expect(validateSettings({ ...settings(), metronomeBeats: 7, metronomePattern: pat(7) }).metronomeBeats).toBe(7);
    expect(validateSettings({ ...settings(), metronomeBeats: 2, metronomePattern: pat(2) }).metronomeBeats).toBe(2);
  });
  it("rejects bad metronomeBpm", () => {
    const { metronomeBpm: _drop, ...missing } = settings();
    expect(() => validateSettings(missing)).toThrow(/missing field "metronomeBpm"/);
    expect(() => validateSettings({ ...settings(), metronomeBpm: 100.5 })).toThrow(ValidationError);
    expect(() => validateSettings({ ...settings(), metronomeBpm: "100" })).toThrow(ValidationError);
    expect(() => validateSettings({ ...settings(), metronomeBpm: config.metronome.minBpm - 1 })).toThrow(ValidationError);
    expect(() => validateSettings({ ...settings(), metronomeBpm: config.metronome.maxBpm + 1 })).toThrow(ValidationError);
    expect(validateSettings({ ...settings(), metronomeBpm: config.metronome.minBpm }).metronomeBpm).toBe(config.metronome.minBpm);
    expect(validateSettings({ ...settings(), metronomeBpm: config.metronome.maxBpm }).metronomeBpm).toBe(config.metronome.maxBpm);
  });
  it("rejects unknown record type", () => {
    expect(() => validateRecord("playlist", {})).toThrow(/unknown record type/);
    expect(validateRecord("song", song())).toEqual(song());
  });
  it("newId yields uuids", () => expect(newId()).toMatch(/^[0-9a-f-]{36}$/));
});
