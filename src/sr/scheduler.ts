import { config } from "../config";
import { diffDays } from "../dates";
import type { Song } from "../data/schema";
import { fnv1a32 } from "./hash";

export type Rating = (typeof config.sr.ratingScale)[number];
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
 * Apply a rating on `today` (the same for a pick and an extra). frac = min(1, daysSince / stability), 1 when never
 * rated. The ease used is the one from BEFORE this rating.
 * rough: stability x roughStabilityFactor (floored at minStabilityDays), ease - delta.
 * ok: stability x (1 + (ease - 1) x frac). solid: stability x (1 + (ease x solidMultiplier - 1) x frac), ease + delta.
 * Stability is clamped to minStabilityDays..maxIntervalDays and rounded to 2 decimals; there is no randomisation.
 */
export function rateSong(song: Song, rating: Rating, today: string, sr: SrConfig = config.sr): Song {
  const since = daysSince(song, today);
  const frac = since === null ? 1 : Math.min(1, since / song.stability);
  let stability: number;
  let ease = song.ease;
  if (rating === "rough") {
    stability = song.stability * sr.roughStabilityFactor;
    ease -= sr.easeRoughDelta;
  } else if (rating === "ok") {
    stability = song.stability * (1 + (song.ease - 1) * frac);
  } else {
    stability = song.stability * (1 + (song.ease * sr.solidMultiplier - 1) * frac);
    ease += sr.easeSolidDelta;
  }
  return {
    ...song,
    ease: round2(clamp(ease, sr.easeMin, sr.easeMax)),
    stability: clampStability(stability, sr),
    lastReviewed: today,
  };
}

/** daysSince / stability; Infinity for a never-rated song. */
export function readiness(song: Song, today: string): number {
  const since = daysSince(song, today);
  return since === null ? Infinity : since / song.stability;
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

/** Highest readiness first. Never-rated songs come first, by createdAt, then the id hash; other ties use the id hash. */
export function byReadiness(today: string): (a: Song, b: Song) => number {
  return (a, b) => {
    if (a.lastReviewed === null && b.lastReviewed === null) {
      if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
      return byIdHash(a, b);
    }
    if (a.lastReviewed === null) return -1;
    if (b.lastReviewed === null) return 1;
    const d = readiness(b, today) - readiness(a, today);
    return d !== 0 ? d : byIdHash(a, b);
  };
}

const isPick = (s: Song, today: string) => s.pickedOn === today;

/**
 * The songs whose `pickedOn` must change so today's picks number `perDay` (returned as updated records; picks and other
 * songs that already fit are not returned). Picks are the songs with pickedOn === today; older dates are ignored.
 * Raise (fewer picks than perDay, also after a deletion): pick the highest-readiness eligible non-picks.
 * Lower (more picks than perDay): un-pick (pickedOn = null) the lowest-readiness picks that are not yet rated today,
 * until perDay is reached or only rated picks remain. A rated pick is never removed.
 */
export function planPicks(songs: readonly Song[], today: string, perDay: number, sr: SrConfig = config.sr): Song[] {
  const want = Math.max(0, perDay);
  const picks = songs.filter((s) => isPick(s, today));
  if (picks.length < want) {
    return songs
      .filter((s) => !isPick(s, today) && isEligible(s, today, sr))
      .sort(byReadiness(today))
      .slice(0, want - picks.length)
      .map((s) => ({ ...s, pickedOn: today }));
  }
  if (picks.length > want) {
    return picks
      .filter((s) => s.lastReviewed !== today)
      .sort(byReadiness(today))
      .reverse()
      .slice(0, picks.length - want)
      .map((s) => ({ ...s, pickedOn: null }));
  }
  return [];
}

/**
 * The day's songs: today's picks plus the songs rated today as extras. Songs rated today come first (id hash, stable),
 * then the unrated picks, highest readiness first.
 */
export function dailySelection(songs: readonly Song[], today: string): Song[] {
  const chosen = songs.filter((s) => isPick(s, today) || s.extraOn === today);
  const rated = chosen.filter((s) => s.lastReviewed === today).sort(byIdHash);
  const unrated = chosen.filter((s) => s.lastReviewed !== today).sort(byReadiness(today));
  return [...rated, ...unrated];
}

/** Apply `changes` (records returned by planPicks) over `songs`. */
export function applyPicks(songs: readonly Song[], changes: readonly Song[]): Song[] {
  const by = new Map(changes.map((s) => [s.id, s]));
  return songs.map((s) => by.get(s.id) ?? s);
}
