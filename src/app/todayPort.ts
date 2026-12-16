import type { Store } from "../data/store";
import type { Config } from "../config";
import { dayOfWeek, todayLocal } from "../dates";
import type { Settings, Task } from "../data/schema";
import { dailySelection } from "../sr/scheduler";
import { rateOnDay } from "./rating";
import { topUpToday } from "./topUp";
import type { TodayPort } from "../ui/ports";

export interface PortDeps {
  newId: () => string;
  nowIso: () => string;
  getEffectiveConfig: (s?: Settings | null) => Config;
  /** Local date "YYYY-MM-DD"; defaults to the device clock. */
  today?: () => string;
}

/** The weekdays left after dropping `day`; throws when the task does not run on `day` or it would be the only one. */
function remainingDays(days: Task["days"], day: number): number[] {
  const all = days === "daily" ? [0, 1, 2, 3, 4, 5, 6] : [...days];
  if (!all.includes(day)) throw new Error("Task does not run on that day");
  if (all.length < 2) throw new Error("A task needs at least one day");
  return all.filter((d) => d !== day);
}

/**
 * Adapter between the Today view and the validated store. Every write goes through
 * store.putTask, which validates and throws ValidationError.
 * Timer prefs mapping: Settings timerSound/timerVibrate/timerOvertime -> {sound, vibrate, overtime}
 * via getEffectiveConfig(...).timer (null settings falls back to config.timer).
 */
export function makeTodayPort(
  store: Pick<Store, "putTask" | "getTask" | "deleteTask" | "listTasks" | "getSettings" | "putSettings" | "listSongs" | "getSong" | "putSong">,
  deps: PortDeps,
): TodayPort {
  const today = () => (deps.today ?? todayLocal)();
  return {
    listTasks: () => store.listTasks(),
    async addTask(t) {
      const task: Task = {
        id: deps.newId(),
        name: t.name,
        minutes: t.minutes,
        days: t.days,
        lastCompletedOn: null,
        createdAt: deps.nowIso(),
      };
      await store.putTask(task);
    },
    async updateTask(id, patch) {
      const old = await store.getTask(id);
      if (!old) throw new Error("Task not found");
      await store.putTask({ ...old, name: patch.name, minutes: patch.minutes, days: patch.days });
    },
    async deleteTask(id) {
      const old = await store.getTask(id);
      if (!old) throw new Error("Task not found");
      await store.deleteTask(id);
      return old;
    },
    async restoreTask(snapshot) {
      await store.putTask(snapshot);
    },
    async splitTask(id, day, patch) {
      const old = await store.getTask(id);
      if (!old) throw new Error("Task not found");
      const rest = remainingDays(old.days, day);
      // The completion belongs to the day it was done on; moving it avoids counting it twice (summary, due).
      const moves = day === dayOfWeek(today());
      const created: Task = {
        id: deps.newId(),
        name: patch.name,
        minutes: patch.minutes,
        days: patch.days,
        lastCompletedOn: moves ? old.lastCompletedOn : null,
        createdAt: deps.nowIso(),
      };
      await store.putTask(created);
      try {
        await store.putTask({ ...old, days: rest, lastCompletedOn: moves ? null : old.lastCompletedOn });
      } catch (e) {
        try {
          await store.deleteTask(created.id);
        } catch {
          // The original error is the one worth reporting.
        }
        throw e;
      }
    },
    async removeDay(id, day) {
      const old = await store.getTask(id);
      if (!old) throw new Error("Task not found");
      await store.putTask({ ...old, days: remainingDays(old.days, day) });
      return old;
    },
    async setCompleted(id, date) {
      const task = await store.getTask(id);
      if (!task) throw new Error("Task not found");
      await store.putTask({ ...task, lastCompletedOn: date });
    },
    async getTimerPrefs() {
      const { sound, vibrate, overtime } = deps.getEffectiveConfig(await store.getSettings()).timer;
      return { sound, vibrate, overtime };
    },
    async getTempo() {
      return deps.getEffectiveConfig(await store.getSettings()).metronome.bpm;
    },
    async setTempo(bpm) {
      const cur = await store.getSettings();
      const eff = deps.getEffectiveConfig(cur);
      const base: Settings = cur ?? {
        songsPerDay: eff.songsPerDay,
        suggestionPeriod: eff.suggestionPeriod,
        timerSound: eff.timer.sound,
        timerVibrate: eff.timer.vibrate,
        timerOvertime: eff.timer.overtime,
        metronomeBpm: eff.metronome.bpm,
        metronomeBeats: eff.metronome.defaultBeats,
        metronomePattern: Array(eff.metronome.defaultBeats).fill(true),
      };
      await store.putSettings({ ...base, metronomeBpm: bpm });
    },
    async getPattern() {
      const cur = await store.getSettings();
      if (!cur) {
        const beats = deps.getEffectiveConfig(null).metronome.defaultBeats;
        return { beats, pattern: Array<boolean>(beats).fill(true) };
      }
      return { beats: cur.metronomeBeats, pattern: [...cur.metronomePattern] };
    },
    async setPattern(beats, pattern) {
      const cur = await store.getSettings();
      const eff = deps.getEffectiveConfig(cur);
      const base: Settings = cur ?? {
        songsPerDay: eff.songsPerDay,
        suggestionPeriod: eff.suggestionPeriod,
        timerSound: eff.timer.sound,
        timerVibrate: eff.timer.vibrate,
        timerOvertime: eff.timer.overtime,
        metronomeBpm: eff.metronome.bpm,
        metronomeBeats: eff.metronome.defaultBeats,
        metronomePattern: Array(eff.metronome.defaultBeats).fill(true),
      };
      await store.putSettings({ ...base, metronomeBeats: beats, metronomePattern: [...pattern] });
    },
    async listTodaySongs() {
      const { songs, songsPerDay, day } = await topUpToday(store, deps);
      return {
        songsPerDay,
        songs: dailySelection(songs, day, songsPerDay).map((s) => ({ id: s.id, title: s.title, ratedToday: s.lastReviewed === day })),
      };
    },
    rateTodaySong: (id, rating) => rateOnDay(store, deps, id, rating),
    async restoreTodaySong(snapshot) {
      await store.putSong(snapshot);
    },
  };
}
