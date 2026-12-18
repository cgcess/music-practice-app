import { config } from "../config";
import { isLocalDate } from "../dates";

export const schemaVersion = 5;

export interface Task {
  id: string;
  name: string;
  minutes: number;
  days: "daily" | number[];
  lastCompletedOn: string | null;
  createdAt: string;
}
export interface Song {
  id: string;
  title: string;
  ease: number;
  /** Stability in days, 2 decimals, within config.sr.minStabilityDays..maxIntervalDays. */
  stability: number;
  lastReviewed: string | null;
  /** Local date this song was last rated as an extra (not in that day's selection); null otherwise. Equals lastReviewed when set. */
  extraOn: string | null;
  /** Local date this song was picked for; it is one of that day's frozen picks only when this is today. Never equals extraOn. */
  pickedOn: string | null;
  createdAt: string;
}
export interface Settings {
  songsPerDay: number;
  suggestionPeriod: "daily" | "weekly";
  timerSound: boolean;
  timerVibrate: boolean;
  timerOvertime: boolean;
  metronomeBpm: number;
  /** Bar length, config.metronome.beatsMin..beatsMax. */
  metronomeBeats: number;
  /** Per-beat click (true) or silent (false); length === metronomeBeats. */
  metronomePattern: boolean[];
}
export type RecordType = "task" | "song" | "settings";

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export function newId(): string {
  return crypto.randomUUID();
}

function obj(v: unknown, what: string): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) {
    throw new ValidationError(`${what}: expected object`);
  }
  return v as Record<string, unknown>;
}
function exactKeys(o: Record<string, unknown>, keys: string[], what: string): void {
  for (const k of Object.keys(o)) {
    if (!keys.includes(k)) throw new ValidationError(`${what}: unknown field "${k}"`);
  }
  for (const k of keys) {
    if (!(k in o)) throw new ValidationError(`${what}: missing field "${k}"`);
  }
}
function str(v: unknown, f: string, nonEmpty = false): string {
  if (typeof v !== "string") throw new ValidationError(`${f}: expected string`);
  if (nonEmpty && v.trim() === "") throw new ValidationError(`${f}: must be non-empty`);
  return v;
}
function bool(v: unknown, f: string): boolean {
  if (typeof v !== "boolean") throw new ValidationError(`${f}: expected boolean`);
  return v;
}
function num(v: unknown, f: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ValidationError(`${f}: expected finite number`);
  return v;
}
function int(v: unknown, f: string, min: number, max = Infinity): number {
  const n = num(v, f);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ValidationError(`${f}: expected integer in ${min}..${max}`);
  }
  return n;
}
function localDate(v: unknown, f: string): string {
  if (!isLocalDate(v)) throw new ValidationError(`${f}: expected local date YYYY-MM-DD`);
  return v;
}
const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
function timestamp(v: unknown, f: string): string {
  if (typeof v !== "string" || !ISO_TS.test(v) || Number.isNaN(Date.parse(v))) {
    throw new ValidationError(`${f}: expected ISO-8601 timestamp with offset`);
  }
  return v;
}

export function validateTask(v: unknown): Task {
  const o = obj(v, "task");
  exactKeys(o, ["id", "name", "minutes", "days", "lastCompletedOn", "createdAt"], "task");
  let days: "daily" | number[];
  if (o.days === "daily") {
    days = "daily";
  } else if (Array.isArray(o.days) && o.days.length > 0) {
    days = o.days.map((d, i) => int(d, `task.days[${i}]`, 0, 6));
    if (new Set(days).size !== days.length) throw new ValidationError("task.days: duplicates");
  } else {
    throw new ValidationError('task.days: expected "daily" or non-empty array');
  }
  return {
    id: str(o.id, "task.id", true),
    name: str(o.name, "task.name", true),
    minutes: int(o.minutes, "task.minutes", 1, 240),
    days,
    lastCompletedOn: o.lastCompletedOn === null ? null : localDate(o.lastCompletedOn, "task.lastCompletedOn"),
    createdAt: timestamp(o.createdAt, "task.createdAt"),
  };
}

export function validateSong(v: unknown): Song {
  const o = obj(v, "song");
  exactKeys(o, ["id", "title", "ease", "stability", "lastReviewed", "extraOn", "pickedOn", "createdAt"], "song");
  const ease = num(o.ease, "song.ease");
  if (ease < config.sr.easeMin || ease > config.sr.easeMax) {
    throw new ValidationError(`song.ease: must be within ${config.sr.easeMin}..${config.sr.easeMax}`);
  }
  const stability = num(o.stability, "song.stability");
  if (stability < config.sr.minStabilityDays || stability > config.sr.maxIntervalDays || Math.round(stability * 100) / 100 !== stability) {
    throw new ValidationError(
      `song.stability: must be within ${config.sr.minStabilityDays}..${config.sr.maxIntervalDays} with at most 2 decimals`,
    );
  }
  const lastReviewed = o.lastReviewed === null ? null : localDate(o.lastReviewed, "song.lastReviewed");
  const extraOn = o.extraOn === null ? null : localDate(o.extraOn, "song.extraOn");
  if (extraOn !== null && extraOn !== lastReviewed) {
    throw new ValidationError("song.extraOn: must be null or equal lastReviewed");
  }
  const pickedOn = o.pickedOn === null ? null : localDate(o.pickedOn, "song.pickedOn");
  if (extraOn !== null && pickedOn === extraOn) {
    throw new ValidationError("song.pickedOn: must differ from extraOn (a song is a pick or an extra, not both)");
  }
  return {
    id: str(o.id, "song.id", true),
    title: str(o.title, "song.title", true),
    ease,
    stability,
    lastReviewed,
    extraOn,
    pickedOn,
    createdAt: timestamp(o.createdAt, "song.createdAt"),
  };
}

export function validateSettings(v: unknown): Settings {
  const o = obj(v, "settings");
  exactKeys(o, ["songsPerDay", "suggestionPeriod", "timerSound", "timerVibrate", "timerOvertime", "metronomeBpm", "metronomeBeats", "metronomePattern"], "settings");
  const beats = int(o.metronomeBeats, "settings.metronomeBeats", config.metronome.beatsMin, config.metronome.beatsMax);
  if (!Array.isArray(o.metronomePattern) || o.metronomePattern.length !== beats) {
    throw new ValidationError("settings.metronomePattern: expected an array with one entry per beat");
  }
  const pattern = o.metronomePattern.map((b, i) => bool(b, `settings.metronomePattern[${i}]`));
  if (o.suggestionPeriod !== "daily" && o.suggestionPeriod !== "weekly") {
    throw new ValidationError('settings.suggestionPeriod: expected "daily" | "weekly"');
  }
  return {
    songsPerDay: int(o.songsPerDay, "settings.songsPerDay", 0),
    suggestionPeriod: o.suggestionPeriod,
    timerSound: bool(o.timerSound, "settings.timerSound"),
    timerVibrate: bool(o.timerVibrate, "settings.timerVibrate"),
    timerOvertime: bool(o.timerOvertime, "settings.timerOvertime"),
    metronomeBpm: int(o.metronomeBpm, "settings.metronomeBpm", config.metronome.minBpm, config.metronome.maxBpm),
    metronomeBeats: beats,
    metronomePattern: pattern,
  };
}

export function validateRecord(type: string, v: unknown): Task | Song | Settings {
  switch (type) {
    case "task":
      return validateTask(v);
    case "song":
      return validateSong(v);
    case "settings":
      return validateSettings(v);
    default:
      throw new ValidationError(`unknown record type "${type}"`);
  }
}
