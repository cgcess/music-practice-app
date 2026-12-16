import { config } from "../config";
import { round2 } from "./scheduler";

/** Whole-repertoire split for the strength bar. `fresh` = not yet practiced. */
export interface StrengthCounts {
  well: number;
  okay: number;
  poorly: number;
  fresh: number;
}

export type StrengthKey = keyof StrengthCounts;

/** One song's bucket. Unreviewed songs are "fresh" whatever their ease. */
export function strengthOf(
  song: { ease: number; lastReviewed: string | null },
  sr: Pick<typeof config.sr, "wellEase" | "poorEase"> = config.sr,
): StrengthKey {
  if (!song.lastReviewed) return "fresh";
  const e = round2(song.ease);
  if (e >= sr.wellEase) return "well";
  if (e < sr.poorEase) return "poorly";
  return "okay";
}

/** Bucket a repertoire for the strength bar. */
export function strengthCounts(
  songs: ReadonlyArray<{ ease: number; lastReviewed: string | null }>,
  sr: Pick<typeof config.sr, "wellEase" | "poorEase"> = config.sr,
): StrengthCounts {
  const c: StrengthCounts = { well: 0, okay: 0, poorly: 0, fresh: 0 };
  for (const s of songs) c[strengthOf(s, sr)]++;
  return c;
}
