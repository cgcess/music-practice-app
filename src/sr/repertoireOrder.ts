import type { Song } from "../data/schema";

type Orderable = Pick<Song, "id" | "title" | "dueDate">;

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Repertoire list order: due soonest first, then lowercase title, then id (a stable last tiebreak). */
export function repertoireOrder<T extends Orderable>(songs: readonly T[]): T[] {
  return [...songs].sort(
    (a, b) => cmp(a.dueDate, b.dueDate) || cmp(a.title.toLowerCase(), b.title.toLowerCase()) || cmp(a.id, b.id),
  );
}
