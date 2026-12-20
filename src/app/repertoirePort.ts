import type { Store } from "../data/store";
import { config } from "../config";
import { todayLocal } from "../dates";
import type { Settings, Song } from "../data/schema";
import { newSong, retrievability } from "../sr/scheduler";
import { queueOrder } from "../sr/repertoireOrder";
import { strengthCounts, strengthOf } from "../sr/strength";
import { rateOnDay } from "./rating";
import type { RepertoirePort } from "../ui/ports";
import type { PortDeps } from "./todayPort";
import { ensurePicks } from "./picks";

const key = (t: string) => t.trim().toLowerCase();

/**
 * Adapter between the Repertoire view and the validated store. Every write goes through
 * store.putSong / store.putSettings, which validate and throw ValidationError.
 */
export function makeRepertoirePort(
  store: Pick<Store, "putSong" | "getSong" | "deleteSong" | "listSongs" | "getSettings" | "putSettings">,
  deps: PortDeps,
): RepertoirePort {
  const today = () => (deps.today ?? todayLocal)();
  const create = (title: string): Song => newSong({ id: deps.newId(), title, createdAt: deps.nowIso() }, today(), config.sr);

  return {
    async listSongs() {
      const { songs, songsPerDay, day } = await ensurePicks(store, deps);
      return queueOrder(songs, day, songsPerDay).map(({ song: s, status }) => ({
        id: s.id,
        title: s.title,
        lastReviewed: s.lastReviewed,
        status,
        recall: retrievability(s, day),
        strength: strengthOf(s),
        ratedToday: s.lastReviewed === day,
      }));
    },
    rateSong: (id, rating) => rateOnDay(store, deps, id, rating),
    async restoreRatedSong(snapshot) {
      await store.putSong(snapshot);
    },
    async getSongsPerDay() {
      return deps.getEffectiveConfig(await store.getSettings()).songsPerDay;
    },
    async setSongsPerDay(n) {
      if (!Number.isFinite(n)) throw new RangeError("songsPerDay must be a finite number");
      const value = Math.min(config.maxSongsPerDay, Math.max(0, Math.round(n)));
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
      await store.putSettings({ ...base, songsPerDay: value });
    },
    async addSong(title) {
      const t = title.trim();
      if (!t) throw new Error("Title is required");
      await store.putSong(create(t));
    },
    async addSongs(titles) {
      const seen = new Set((await store.listSongs()).map((s) => key(s.title)));
      let added = 0;
      let skipped = 0;
      for (const raw of titles) {
        const t = raw.trim();
        if (!t) continue;
        if (seen.has(key(t))) {
          skipped++;
          continue;
        }
        seen.add(key(t));
        try {
          await store.putSong(create(t));
        } catch (e) {
          // Earlier songs are already persisted: report the partial result instead of hiding it behind a throw.
          if (added === 0) throw e;
          return { added, skipped, error: e instanceof Error ? e.message : "Could not add songs" };
        }
        added++;
      }
      return { added, skipped };
    },
    async renameSong(id, title) {
      const t = title.trim();
      if (!t) throw new Error("Title is required");
      const old = await store.getSong(id);
      if (!old) throw new Error("Song not found");
      await store.putSong({ ...old, title: t });
    },
    async deleteSong(id) {
      const old = await store.getSong(id);
      if (!old) throw new Error("Song not found");
      await store.deleteSong(id);
      return old;
    },
    async restoreSong(snapshot) {
      await store.putSong(snapshot);
    },
    async repertoireStrength() {
      return strengthCounts(await store.listSongs());
    },
  };
}
