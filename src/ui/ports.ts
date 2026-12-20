/** The only way views reach persisted data. Implemented outside src/ui (see src/app/todayPort.ts). */
import type { StrengthCounts, StrengthKey } from "../sr/strength";

export type { StrengthCounts, StrengthKey };

export interface TaskItem {
  id: string;
  name: string;
  minutes: number;
  days: "daily" | number[];
  lastCompletedOn: string | null;
}
export interface NewTask {
  name: string;
  minutes: number;
  days: "daily" | number[];
}
/** Full stored record of a task, kept for delete-undo. Structural: the data layer's Task is assignable. */
export interface TaskSnapshot extends TaskItem {
  createdAt: string;
}
export interface TimerPrefs {
  sound: boolean;
  vibrate: boolean;
  overtime: boolean;
}
export type SongRating = 1 | 2 | 3 | 4 | 5;
/** One slot of the day's songs. `ratedToday` rows are done for the day. */
export interface TodaySong {
  id: string;
  title: string;
  ratedToday: boolean;
}
export interface TodayPort {
  listTasks(): Promise<TaskItem[]>;
  addTask(t: NewTask): Promise<void>;
  /** Replaces name, minutes and days of an existing task; throws "Task not found" for an unknown id. */
  updateTask(id: string, patch: NewTask): Promise<void>;
  /** Removes the task and returns its full record so it can be restored. */
  deleteTask(id: string): Promise<TaskSnapshot>;
  restoreTask(snapshot: TaskSnapshot): Promise<void>;
  /**
   * Moves one weekday (0=Sun) of a multi-day task into a new single-day record carrying `patch`; the original keeps its id
   * and the other days. Needs the task to run on `day` and on at least one other day. A completion recorded for
   * today moves with the day when `day` is today's weekday. On a failed write nothing is left changed.
   */
  splitTask(id: string, day: number, patch: NewTask): Promise<void>;
  /** Drops one weekday from a multi-day task (never the last one) and returns the previous record for Undo. */
  removeDay(id: string, day: number): Promise<TaskSnapshot>;
  setCompleted(id: string, date: string | null): Promise<void>;
  getTimerPrefs(): Promise<TimerPrefs>;
  /** Saved metronome tempo (config default when nothing is saved). */
  getTempo(): Promise<number>;
  /** Persists the tempo; rejects with a validation error when out of range. */
  setTempo(bpm: number): Promise<void>;
  /** Saved bar pattern: bar length and per-beat click (true) or silent (false); config default (all on) when nothing is saved. */
  getPattern(): Promise<{ beats: number; pattern: boolean[] }>;
  /** Persists the bar pattern; rejects with a validation error when the length is out of range or does not match. */
  setPattern(beats: number, pattern: boolean[]): Promise<void>;
  /** The day's songs (rated today first, then the next to play) and the songsPerDay setting. */
  listTodaySongs(): Promise<{ songsPerDay: number; songs: TodaySong[] }>;
  /** Applies the scheduler and returns the previous record for Undo; rejects when already rated today. */
  rateTodaySong(id: string, rating: SongRating): Promise<SongSnapshot>;
  restoreTodaySong(snapshot: SongSnapshot): Promise<void>;
}

/** Repertoire tab port (see src/app/repertoirePort.ts). */
export interface SongItem {
  id: string;
  title: string;
}
/** Full stored record of a song, kept for delete-undo. Structural: the data layer's Song is assignable. */
export interface SongSnapshot extends SongItem {
  ease: number;
  stability: number;
  lastReviewed: string | null;
  /** Always present on records the app returns; optional so older stubs still type-check. Undo restores it as given. */
  extraOn: string | null;
  pickedOn: string | null;
  createdAt: string;
}
/** Where a row sits in the queue: "today" (one of today's picks), "next" (among the next in line), "queue" (the rest). */
export type QueueStatus = "today" | "next" | "queue";
/** One Repertoire row: the song plus its queue status, last played date, recall, strength group and whether it was already rated today. */
export interface RepertoireRow extends SongItem {
  /** Local date of the last rating; null when never played. */
  lastReviewed: string | null;
  status: QueueStatus;
  /** Retrievability 0..1 (chance of recall now); null when never played. */
  recall: number | null;
  strength: StrengthKey;
  ratedToday: boolean;
}
export interface BulkAddResult {
  added: number;
  skipped: number;
  /** Set only when a write failed after at least one song was added; the rest were not attempted. */
  error?: string;
}
export interface RepertoirePort {
  /** The queue: all songs by retrievability, lowest first; never-played songs at the top. */
  listSongs(): Promise<RepertoireRow[]>;
  /** Rates any song (an extra on Today when not already in today's selection); rejects "Already rated today". Returns the previous record for Undo. */
  rateSong(id: string, rating: SongRating): Promise<SongSnapshot>;
  restoreRatedSong(snapshot: SongSnapshot): Promise<void>;
  getSongsPerDay(): Promise<number>;
  /** Rounds and clamps to 0..max; rejects with RangeError for non-finite input. */
  setSongsPerDay(n: number): Promise<void>;
  /** Adds one song (trimmed title); rejects when the title is blank. */
  addSong(title: string): Promise<void>;
  /** One title per entry: trims, drops blanks, skips case-insensitive duplicates of existing and earlier titles. */
  addSongs(titles: string[]): Promise<BulkAddResult>;
  renameSong(id: string, title: string): Promise<void>;
  /** Removes the song and returns its full record so it can be restored. */
  deleteSong(id: string): Promise<SongSnapshot>;
  restoreSong(snapshot: SongSnapshot): Promise<void>;
  /** Strength buckets for the whole repertoire (read only). */
  repertoireStrength(): Promise<StrengthCounts>;
}

/** Settings tab backup port (see src/app/backupPort.ts). Rejections carry user-ready messages. */
export interface BackupPort {
  /** Serialises all data; `text` is the JSON file body. */
  prepareExport(): Promise<{ fileName: string; text: string; tasks: number; songs: number }>;
  /** Validates a backup file without writing anything. */
  inspect(text: string): Promise<{ tasks: number; songs: number; hasSettings: boolean }>;
  /** Counts of what is on the device now. */
  current(): Promise<{ tasks: number; songs: number }>;
  /** Replaces all data with the file's contents; data is unchanged on failure. */
  importBackup(text: string): Promise<void>;
  /** Gives every song a fresh stability and last-played date (ease kept) and clears picks and extras. No undo. */
  resetRepertoire(): Promise<{ songs: number }>;
}
