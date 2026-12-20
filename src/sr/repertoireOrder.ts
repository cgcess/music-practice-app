import type { Song } from "../data/schema";
import { config } from "../config";
import { byRetrievability, isEligible } from "./scheduler";

/** "today": one of today's picks. "next": among the next `perDay` songs in line. "queue": the rest (cooldown songs included). */
export type QueueStatus = "today" | "next" | "queue";
export interface QueueEntry<T extends Song = Song> {
  song: T;
  status: QueueStatus;
}

/**
 * Repertoire list order: every song by retrievability, lowest first, never-played songs at the top. Picks keep status
 * "today". The first `perDay` eligible non-picks in that order are "next"; cooldown songs are never marked.
 */
export function queueOrder(
  songs: readonly Song[],
  today: string,
  perDay: number,
  sr: typeof config.sr = config.sr,
): QueueEntry[] {
  let next = Math.max(0, perDay);
  return [...songs].sort(byRetrievability(today, sr)).map((song) => {
    if (song.pickedOn === today) return { song, status: "today" as const };
    if (next > 0 && isEligible(song, today, sr)) {
      next--;
      return { song, status: "next" as const };
    }
    return { song, status: "queue" as const };
  });
}
