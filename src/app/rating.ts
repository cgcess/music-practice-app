import type { Store } from "../data/store";
import type { Song } from "../data/schema";
import { dailySelection, rateSong, type Rating } from "../sr/scheduler";
import type { PortDeps } from "./todayPort";
import { topUpToday } from "./topUp";

/**
 * Rate one song on today's date, for both Today and Repertoire. The t024 maths is `rateSong`, unchanged.
 * A song that was not in today's selection (after the daily top-up) is an extra: `extraOn` = today, so it never
 * uses up a due pick's room. A pick keeps `extraOn: null`. `extraOn` is always set explicitly, so a stale value
 * on the old record never carries forward. Returns the previous record for Undo; rejects a second rating in a day.
 */
export async function rateOnDay(
  store: Pick<Store, "getSettings" | "listSongs" | "putSong" | "getSong">,
  deps: Pick<PortDeps, "getEffectiveConfig" | "today">,
  id: string,
  rating: Rating,
): Promise<Song> {
  const { songs, songsPerDay, day } = await topUpToday(store, deps);
  const old = await store.getSong(id);
  if (!old) throw new Error("Song not found");
  if (old.lastReviewed === day) throw new Error("Already rated today");
  const inSelection = dailySelection(songs, day, songsPerDay).some((s) => s.id === id);
  await store.putSong({ ...rateSong(old, rating, day), extraOn: inSelection ? null : day });
  return old;
}
