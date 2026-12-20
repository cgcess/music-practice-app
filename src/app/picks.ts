import type { Store } from "../data/store";
import type { Song } from "../data/schema";
import { log } from "../log";
import { todayLocal } from "../dates";
import { applyPicks, planPicks } from "../sr/scheduler";
import type { PortDeps } from "./todayPort";

export interface PicksResult {
  songs: Song[];
  songsPerDay: number;
  day: string;
}

type PicksStore = Pick<Store, "getSettings" | "listSongs" | "putSong" | "getSong">;

/** One module-level queue: every pick change and every rating runs one at a time, in call order. */
let tail: Promise<unknown> = Promise.resolve();

/**
 * Run `fn` after every earlier call has settled. A rejection reaches this caller only; the queue carries on, so one
 * failed call never blocks the next. Do not call `withPicksLock` or `ensurePicks` from inside `fn` (it would wait on itself).
 */
export function withPicksLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = tail.then(fn);
  tail = run.catch(() => undefined);
  return run;
}

/**
 * The picks plan without the lock: for callers that already hold it. Reads settings and songs, plans, and writes only
 * the songs whose pickedOn changes, each re-read just before its write so a concurrent rename is not overwritten.
 * A failed write must not break the view: fall back to the re-listed store.
 */
export async function planAndWritePicks(store: PicksStore, deps: Pick<PortDeps, "getEffectiveConfig" | "today">): Promise<PicksResult> {
  const day = (deps.today ?? todayLocal)();
  const songsPerDay = deps.getEffectiveConfig(await store.getSettings()).songsPerDay;
  let songs = await store.listSongs();
  const changes = planPicks(songs, day, songsPerDay);
  if (changes.length === 0) return { songs, songsPerDay, day };
  try {
    const written: Song[] = [];
    const removed = new Set<string>();
    for (const c of changes) {
      const fresh = await store.getSong(c.id);
      if (!fresh) {
        removed.add(c.id);
        continue;
      }
      // Never pick a song rated today by now, and never un-pick one: only an unrated song changes.
      if (fresh.lastReviewed === day || fresh.pickedOn === c.pickedOn) {
        written.push(fresh);
        continue;
      }
      const next = { ...fresh, pickedOn: c.pickedOn };
      await store.putSong(next);
      written.push(next);
    }
    songs = applyPicks(songs, written).filter((s) => !removed.has(s.id));
  } catch (e) {
    log("planAndWritePicks: write failed, re-listing", e);
    songs = await store.listSongs();
  }
  return { songs, songsPerDay, day };
}

/** Freeze today's picks (idempotent) under the picks lock, and return the songs with the picks applied. */
export function ensurePicks(store: PicksStore, deps: Pick<PortDeps, "getEffectiveConfig" | "today">): Promise<PicksResult> {
  return withPicksLock(() => planAndWritePicks(store, deps));
}
