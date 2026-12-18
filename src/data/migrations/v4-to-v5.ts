/** One v4 song to v5 (literals only, independent of config): stability = intervalDays clamped to 2..90, dueDate dropped, pickedOn null. Shared with the on-device IndexedDB upgrade. */
export function v4ToV5Song(song: object): object {
  const { intervalDays, dueDate: _dueDate, ...rest } = song as Record<string, unknown>;
  const n = typeof intervalDays === "number" && Number.isFinite(intervalDays) ? intervalDays : 2;
  return { ...rest, stability: Math.round(Math.min(90, Math.max(2, n)) * 100) / 100, pickedOn: null };
}

/** v4 -> v5: Songs trade intervalDays/dueDate for stability and gain pickedOn (null: no frozen picks yet). */
export function v4ToV5(data: unknown): unknown {
  const d = data as { songs?: unknown };
  if (!d || typeof d !== "object" || !Array.isArray(d.songs)) return data;
  return { ...d, songs: d.songs.map((s) => (s && typeof s === "object" ? v4ToV5Song(s) : s)) };
}
