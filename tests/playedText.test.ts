import { describe, expect, it } from "vitest";
import { playedText } from "../src/sr/playedText";

describe("playedText", () => {
  it("describes when a song was last played", () => {
    expect(playedText(null, "2026-10-23")).toBe("Not played yet");
    expect(playedText("2026-10-23", "2026-10-23")).toBe("Played today");
    expect(playedText("2026-10-22", "2026-10-23")).toBe("Played yesterday");
    expect(playedText("2026-10-20", "2026-10-23")).toBe("Played 3 days ago");
    expect(playedText("2026-09-23", "2026-10-23")).toBe("Played 30 days ago");
  });
  it("treats a date in the future as today", () => {
    expect(playedText("2026-10-25", "2026-10-23")).toBe("Played today");
  });
});
