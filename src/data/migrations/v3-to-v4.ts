/** Add the default bar pattern (4 beats, all on) to a settings record; kept if already present. Shared with the on-device IndexedDB upgrade. */
export function addBeatPattern<T extends object>(settings: T): T & { metronomeBeats: unknown; metronomePattern: unknown } {
  if ("metronomeBeats" in settings && "metronomePattern" in settings) {
    return settings as T & { metronomeBeats: unknown; metronomePattern: unknown };
  }
  return { ...settings, metronomeBeats: 4, metronomePattern: [true, true, true, true] };
}

/** v3 -> v4: Settings gain `metronomeBeats` and `metronomePattern` (literal defaults, independent of config). */
export function v3ToV4(data: unknown): unknown {
  const d = data as { settings?: Record<string, unknown> | null };
  if (!d || typeof d !== "object" || !d.settings || typeof d.settings !== "object") return data;
  return { ...d, settings: addBeatPattern(d.settings) };
}
