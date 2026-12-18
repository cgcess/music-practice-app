import { diffDays } from "../dates";

/** When a song was last played, in words: "Played today", "Played yesterday", "Played N days ago", "Not played yet". */
export function playedText(lastReviewed: string | null, today: string): string {
  if (lastReviewed === null) return "Not played yet";
  const n = Math.max(0, diffDays(today, lastReviewed));
  if (n === 0) return "Played today";
  if (n === 1) return "Played yesterday";
  return `Played ${n} days ago`;
}
