/** Add `extraOn: null` to one song record (kept if already present). Shared with the on-device IndexedDB upgrade. */
export function addExtraOn<T extends object>(song: T): T & { extraOn: unknown } {
  return "extraOn" in song ? (song as T & { extraOn: unknown }) : { ...song, extraOn: null };
}

/** v2 -> v3: Songs gain `extraOn` (null: no song was rated as an extra before this field existed). */
export function v2ToV3(data: unknown): unknown {
  const d = data as { songs?: unknown };
  if (!d || typeof d !== "object" || !Array.isArray(d.songs)) return data;
  return { ...d, songs: d.songs.map((s) => (s && typeof s === "object" ? addExtraOn(s) : s)) };
}
