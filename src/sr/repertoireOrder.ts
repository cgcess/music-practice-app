import type { Song } from "../data/schema";
import { round2 } from "./scheduler";

type Orderable = Pick<Song, "id" | "title" | "ease" | "dueDate" | "lastReviewed">;

const cmp = (a: string | number, b: string | number) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Repertoire list order: rated songs weakest first (ease rounded to 2 places, as the strength groups do), then
 * never-rated songs. Ties go to the song due soonest, then lowercase title, then id (a stable last tiebreak).
 */
export function repertoireOrder<T extends Orderable>(songs: readonly T[]): T[] {
  return [...songs].sort((a, b) => {
    const na = a.lastReviewed === null;
    const nb = b.lastReviewed === null;
    if (na !== nb) return na ? 1 : -1;
    if (!na) {
      const c = cmp(round2(a.ease), round2(b.ease));
      if (c) return c;
    }
    return cmp(a.dueDate, b.dueDate) || cmp(a.title.toLowerCase(), b.title.toLowerCase()) || cmp(a.id, b.id);
  });
}
