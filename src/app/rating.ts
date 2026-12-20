import type { Store } from "../data/store";
import type { Song } from "../data/schema";
import { rateSong, type Rating } from "../sr/scheduler";
import { planAndWritePicks, withPicksLock } from "./picks";
import type { PortDeps } from "./todayPort";

/**
 * Rate one song on today's date, for both Today and Repertoire. The whole body runs under the picks lock: today's picks
 * are fixed first, then the song is re-read and rated, so a concurrent pick change cannot be overwritten by a stale write.
 * One of today's picks keeps `pickedOn` and gets `extraOn: null`; any other song is an extra (`extraOn` = today, `pickedOn`
 * untouched), which uses no pick slot and changes no other song. `extraOn` is always set explicitly, so a stale value on
 * the old record never carries forward. Both get the same stability update (see rateSong). Returns the record as it was just before
 * rating (after the pick plan) for Undo; rejects a second rating in a day.
 */
export function rateOnDay(
  store: Pick<Store, "getSettings" | "listSongs" | "putSong" | "getSong">,
  deps: Pick<PortDeps, "getEffectiveConfig" | "today">,
  id: string,
  rating: Rating,
): Promise<Song> {
  return withPicksLock(async () => {
    const { day } = await planAndWritePicks(store, deps);
    const old = await store.getSong(id);
    if (!old) throw new Error("Song not found");
    if (old.lastReviewed === day) throw new Error("Already rated today");
    await store.putSong({ ...rateSong(old, rating, day), extraOn: old.pickedOn === day ? null : day });
    return old;
  });
}
