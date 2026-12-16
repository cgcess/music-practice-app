import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const icons: [string, number][] = [
  ["public/icon-192.png", 192],
  ["public/icon-512.png", 512],
  ["public/icon-maskable-512.png", 512],
  ["public/apple-touch-icon.png", 180],
];

describe("icon assets", () => {
  for (const [file, size] of icons) {
    it(`${file} is ${size}x${size} opaque RGB`, () => {
      const b = readFileSync(file);
      expect(b.readUInt32BE(16)).toBe(size);
      expect(b.readUInt32BE(20)).toBe(size);
      expect(b[25]).toBe(2);
    });
  }
  it("icon.svg has bg, art and the accent colour", () => {
    const s = readFileSync("assets/icon.svg", "utf8");
    expect(s).toContain('id="bg"');
    expect(s).toContain('id="art"');
    expect(s).toContain("#5856d6");
  });
});
