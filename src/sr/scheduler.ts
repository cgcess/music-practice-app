import { config } from "../config";
import { addDays, diffDays } from "../dates";
import type { Song } from "../data/schema";
import { fnv1a32 } from "./hash";

export type Rating = (typeof config.sr.ratings)[number];
type SrConfig = typeof config.sr;

export const round2 = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const clampStability = (n: number, sr: SrConfig) => round2(clamp(n, sr.minStabilityDays, sr.maxIntervalDays));

/** A song just added: never rated, at the initial stability (clamped), not picked. It ranks first in the queue. */
export function newSong(
  init: { id: string; title: string; createdAt: string },
  _today: string,
  sr: SrConfig = config.sr,
): Song {
  return {
    id: init.id,
    title: init.title,
    ease: sr.easeInitial,
    stability: clampStability(sr.initialIntervalDays, sr),
    lastReviewed: null,
    extraOn: null,
    pickedOn: null,
    createdAt: init.createdAt,
  };
}

/** Whole local days since the song was last rated (0 or more); null when never rated. */
const daysSince = (song: Song, today: string): number | null =>
  song.lastReviewed === null ? null : Math.max(0, diffDays(today, song.lastReviewed));

/**
 * Retrievability R = base ^ (t / stability), t = whole local days since the last rating (0 or more).
 * null when the song was never rated.
 */
export function retrievability(song: Song, today: string, sr: SrConfig = config.sr): number | null {
  const t = daysSince(song, today);
  return t === null ? null : sr.retrievabilityBase ** (t / song.stability);
}

/**
 * Apply a rating on `today` (the same for a pick and an extra). The ease used is the one from BEFORE this rating.
 * 1, 2: stability x ratingFactor[rating]. 3-5: stability x (1 + (ratingMultiplier x ease - 1) x min(growthCap,
 * (1 - R) / (1 - base))), so the lower R was, the more it grows; R = base (on-time growth) when never rated.
 * Ease changes by easeDelta[rating]. Stability is clamped to minStabilityDays..maxIntervalDays and rounded to
 * 2 decimals; there is no randomisation. A song already rated today (t = 0) grows by 0; the "Already rated today"
 * guard stops a second rating, so that state is not ordered.
 */
export function rateSong(song: Song, rating: Rating, today: string, sr: SrConfig = config.sr): Song {
  let stability: number;
  if (rating === 1 || rating === 2) {
    stability = song.stability * sr.ratingFactor[rating];
  } else {
    const r = retrievability(song, today, sr) ?? sr.retrievabilityBase;
    const overdue = Math.min(sr.growthCap, (1 - r) / (1 - sr.retrievabilityBase));
    stability = song.stability * (1 + (sr.ratingMultiplier[rating] * song.ease - 1) * overdue);
  }
  return {
    ...song,
    ease: round2(clamp(song.ease + sr.easeDelta[rating], sr.easeMin, sr.easeMax)),
    stability: clampStability(stability, sr),
    lastReviewed: today,
  };
}

/** Can be picked today: never rated, or rated at least cooldownDays ago (rated D: out on D+1, back on D+2). */
export function isEligible(song: Song, today: string, sr: SrConfig = config.sr): boolean {
  const since = daysSince(song, today);
  return since === null || since >= sr.cooldownDays;
}

const byIdHash = (a: Song, b: Song) => {
  const ha = fnv1a32(a.id);
  const hb = fnv1a32(b.id);
  return ha !== hb ? ha - hb : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

/** Lowest retrievability first. Never-rated songs come first, by createdAt, then the id hash; other ties use the id hash. */
export function byRetrievability(today: string, sr: SrConfig = config.sr): (a: Song, b: Song) => number {
  return (a, b) => {
    if (a.lastReviewed === null && b.lastReviewed === null) {
      if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
      return byIdHash(a, b);
    }
    if (a.lastReviewed === null) return -1;
    if (b.lastReviewed === null) return 1;
    const d = retrievability(a, today, sr)! - retrievability(b, today, sr)!;
    return d !== 0 ? d : byIdHash(a, b);
  };
}

const isPick = (s: Song, today: string) => s.pickedOn === today;

/**
 * The songs whose `pickedOn` must change so today's picks number `perDay` (returned as updated records; picks and other
 * songs that already fit are not returned). Picks are the songs with pickedOn === today; older dates are ignored.
 * Raise (fewer picks than perDay, also after a deletion): pick the lowest-retrievability eligible non-picks.
 * Lower (more picks than perDay): un-pick (pickedOn = null) the highest-retrievability picks that are not yet rated
 * today (never-rated picks are kept longest), until perDay is reached or only rated picks remain. A rated pick is never removed.
 */
export function planPicks(songs: readonly Song[], today: string, perDay: number, sr: SrConfig = config.sr): Song[] {
  const want = Math.max(0, perDay);
  const picks = songs.filter((s) => isPick(s, today));
  if (picks.length < want) {
    return songs
      .filter((s) => !isPick(s, today) && isEligible(s, today, sr))
      .sort(byRetrievability(today, sr))
      .slice(0, want - picks.length)
      .map((s) => ({ ...s, pickedOn: today }));
  }
  if (picks.length > want) {
    return picks
      .filter((s) => s.lastReviewed !== today)
      .sort(byRetrievability(today, sr))
      .reverse()
      .slice(0, picks.length - want)
      .map((s) => ({ ...s, pickedOn: null }));
  }
  return [];
}

/**
 * The day's songs: today's picks plus the songs rated today as extras. Songs rated today come first (id hash, stable),
 * then the unrated picks, lowest retrievability first.
 */
export function dailySelection(songs: readonly Song[], today: string): Song[] {
  const chosen = songs.filter((s) => isPick(s, today) || s.extraOn === today);
  const rated = chosen.filter((s) => s.lastReviewed === today).sort(byIdHash);
  const unrated = chosen.filter((s) => s.lastReviewed !== today).sort(byRetrievability(today));
  return [...rated, ...unrated];
}

/** Apply `changes` (records returned by planPicks) over `songs`. */
export function applyPicks(songs: readonly Song[], changes: readonly Song[]): Song[] {
  const by = new Map(changes.map((s) => [s.id, s]));
  return songs.map((s) => by.get(s.id) ?? s);
}

/**
 * Reset repertoire: every song gets stability resetStabilityDays x (1 +- resetStabilityNoise) (2 decimals, clamped) and
 * lastReviewed = today - (cooldownDays + 0..resetSpreadDays) days, so all are eligible with differing R. pickedOn and
 * extraOn become null; ease, id, title and createdAt are kept. `random` returns [0, 1) (inject a seeded one in tests).
 */
export function planReset(songs: readonly Song[], today: string, random: () => number, sr: SrConfig = config.sr): Song[] {
  return songs.map((s) => ({
    ...s,
    stability: clampStability(sr.resetStabilityDays * (1 + (2 * random() - 1) * sr.resetStabilityNoise), sr),
    lastReviewed: addDays(today, -(sr.cooldownDays + Math.floor(random() * (sr.resetSpreadDays + 1)))),
    extraOn: null,
    pickedOn: null,
  }));
}
