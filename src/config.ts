import type { Settings } from "./data/schema";

const DEFAULT_METRONOME_BPM = 100;

export const config = {
  sr: {
    /** Stability of a song never rated, before the clamp. */
    initialIntervalDays: 1,
    easeMin: 1.3,
    easeMax: 3.0,
    easeInitial: 2.5,
    /** Stability ceiling, in days. */
    maxIntervalDays: 90,
    /** Retrievability R = retrievabilityBase ^ (daysSince / stability): stability is the days until R falls to this. */
    retrievabilityBase: 0.9,
    ratings: [1, 2, 3, 4, 5] as const,
    /** Ratings 1 and 2 multiply stability by this (then clamp to the stability range). */
    ratingFactor: { 1: 0.4, 2: 0.7 } as Record<1 | 2, number>,
    /** Ratings 3-5: growth multiplier on the ease. */
    ratingMultiplier: { 3: 1.0, 4: 1.3, 5: 1.6 } as Record<3 | 4 | 5, number>,
    /** An overdue play earns at most this many times the on-time growth. */
    growthCap: 1.5,
    /** Ease change per rating (added, then clamped to easeMin..easeMax). */
    easeDelta: { 1: -0.3, 2: -0.15, 3: 0, 4: 0.1, 5: 0.15 } as Record<1 | 2 | 3 | 4 | 5, number>,
    /** Reset repertoire: stability given to every song, before noise. */
    resetStabilityDays: 7,
    /** Reset repertoire: stability noise as a fraction (0.2 = +-20%). */
    resetStabilityNoise: 0.2,
    /** Reset repertoire: lastReviewed is today - (cooldownDays + 0..resetSpreadDays) days. */
    resetSpreadDays: 6,
    /** Stability floor, in days. */
    minStabilityDays: 2,
    /** A song rated on day D is not eligible on D+1, and is eligible again on D+cooldownDays. */
    cooldownDays: 2,
    /** Repertoire strength bar: ease at or above this counts as "well". */
    wellEase: 2.6,
    /** Repertoire strength bar: ease below this counts as "poorly". */
    poorEase: 2.4,
  },
  /** Upper bound of the songs-per-day stepper on the Repertoire tab. */
  maxSongsPerDay: 10,
  songsPerDay: 3,
  suggestionPeriod: "daily" as "daily" | "weekly",
  timer: {
    sound: true,
    vibrate: true,
    overtime: true,
    minMinutes: 1,
    maxMinutes: 240,
  },
  metronome: {
    defaultBpm: DEFAULT_METRONOME_BPM,
    minBpm: 30,
    maxBpm: 240,
    /** Bar length bounds and default (beats per bar). */
    beatsMin: 2,
    beatsMax: 7,
    defaultBeats: 4,
    step: 1,
    /** How far ahead of the audio clock clicks are queued, in ms. */
    lookaheadMs: 100,
    /** Scheduler wake-up interval, in ms. */
    tickMs: 25,
    clickHz: 1000,
    clickMs: 30,
    /** Tempo from the Settings record (defaults to defaultBpm). */
    bpm: DEFAULT_METRONOME_BPM,
  },
  today: {
    /** How long the "Done - Undo" toast stays. */
    undoMs: 5000,
    /** A chime later than this after the target is dropped (returning from background). */
    chimeGraceMs: 2000,
    /** Minimum horizontal drag for a swipe, in px. */
    swipeMinPx: 60,
    /** |dx| must exceed swipeRatio * |dy| for a swipe. */
    swipeRatio: 2,
    tickMs: 250,
    chimeHz: 880,
    chimeMs: 300,
    chimeBeeps: 3,
    /** Chime volume (0..1). */
    chimeGain: 0.3,
    /** Default length for a new task, in minutes. */
    defaultMinutes: 10,
    vibrateMs: 300,
    /** Fade/collapse when a row moves between To do and Done. */
    moveMs: 250,
    /** Add-task sheet slide/fade. */
    sheetMs: 250,
    /** Fallback removal of the leaving-toast ghost if animationend never fires. */
    toastLeaveMs: 400,
    /** Horizontal movement before a swipe captures the pointer so the row follows the finger, in px. */
    capturePx: 10,
  },
};

export type Config = typeof config;

/** Defaults overridden by the user-facing fields of the Settings record. */
export function getEffectiveConfig(settings?: Settings | null): Config {
  if (!settings) return config;
  return {
    ...config,
    metronome: { ...config.metronome, bpm: settings.metronomeBpm },
    songsPerDay: settings.songsPerDay,
    suggestionPeriod: settings.suggestionPeriod,
    timer: {
      ...config.timer,
      sound: settings.timerSound,
      vibrate: settings.timerVibrate,
      overtime: settings.timerOvertime,
    },
  };
}
