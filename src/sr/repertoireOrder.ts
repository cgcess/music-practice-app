import type { Song } from "../data/schema";
import { config } from "../config";
import { byReadiness, dailySelection, isEligible } from "./scheduler";

/** "today": one of today's picks. "next": among the next `perDay` songs in line. "queue": the rest (cooldown songs included). */
export type QueueStatus = "today" | "next" | "queue";
export interface QueueEntry<T extends Song = Song> {
  song: T;
  status: QueueStatus;
}

/**
 * Repertoire list order: today's picks first (in the order Today shows them), then every other song by readiness.
 * The first `perDay` eligible non-picks are "next"; songs on cooldown sort by readiness but are never marked.
 */
export function queueOrder(
  songs: readonly Song[],
  today: string,
  perDay: number,
  sr: typeof config.sr = config.sr,
): QueueEntry[] {
  const picks = dailySelection(songs, today).filter((s) => s.pickedOn === today);
  const pickIds = new Set(picks.map((s) => s.id));
  const rest = songs.filter((s) => !pickIds.has(s.id)).sort(byReadiness(today));
  let next = Math.max(0, perDay);
  return [
    ...picks.map((song) => ({ song, status: "today" as const })),
    ...rest.map((song) => {
      if (next > 0 && isEligible(song, today, sr)) {
        next--;
        return { song, status: "next" as const };
      }
      return { song, status: "queue" as const };
    }),
  ];
}
