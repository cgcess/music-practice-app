import { readFileSync } from "node:fs";
import { config } from "../src/config";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/ui/base.css", "utf8");
const darkStart = css.indexOf("@media (prefers-color-scheme: dark)");
const light = css.slice(css.indexOf(":root"), darkStart);
const dark = css.slice(darkStart, css.indexOf("/* Reset */"));
const val = (block: string, name: string) => new RegExp(`(?:^|[\\s;{])${name}:\\s*([^;]+);`).exec(block)?.[1]?.trim();

describe("base.css", () => {
  it("task palette tokens are gone", () => {
    expect(css).not.toMatch(new RegExp("--task" + "-"));
  });
  it("Airy colour tokens are defined in both themes", () => {
    const names = ["--bg", "--label", "--label-2", "--separator", "--bar-bg", "--fill", "--accent", "--done", "--over", "--danger", "--fresh", "--sheet-bg", "--scrim"];
    for (const block of [light, dark]) for (const n of names) expect(val(block, n), n).toBeTruthy();
    expect(val(light, "--bg")).toBe("#fdfdfc");
    expect(val(light, "--label")).toBe("#1c2030");
  });
  it("t017 and iOS-look tokens are gone", () => {
    for (const n of ["--rest-", "--full-", "--bloom", "--head-", "--glow", "--font-rounded", "--spring", "--bg-elevated", "--row-running", "--row-overtime", "--accent-tint", "--success", "--warning", "--on-accent", "--toast-bg", "--label-3"]) {
      expect(css, n).not.toContain(n);
    }
    expect(css).not.toMatch(/\.empty-card|\.inset-list|\.wash/);
  });
  it("titles use the bundled serif, which starts with Newsreader", () => {
    expect(val(light, "--font-serif")).toMatch(/^Newsreader,/);
    expect(/\.large-title\s*\{[^}]*font-family:\s*var\(--font-serif\)/.test(css)).toBe(true);
    expect(/\.sheet h2\s*\{[^}]*font-family:\s*var\(--font-serif\)/.test(css)).toBe(true);
  });
  it("keys show a focus ring", () => {
    expect(/button:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--accent\)/.test(css)).toBe(true);
  });
  it("keys with their own background still show the pressed wash or dim", () => {
    const wash = [".metro-step", ".stepper .step", ".tctl button:not(.finish)", ".task button.act", ".add-btn", ".settings-btn.file-btn"];
    for (const sel of wash) {
      const re = new RegExp(`${sel.replace(/[.[\]()]/g, "\\$&")}:active:not\\(:disabled\\)[^{]*\\{[^}]*background-color:\\s*var\\(--fill\\)`);
      expect(re.test(css), sel).toBe(true);
    }
    expect(/\.tctl \.finish:active[^{]*\{[^}]*opacity:\s*0\.8/.test(css)).toBe(true);
    expect(/transition:\s*background-color 120ms/.test(css)).toBe(true);
  });
  it("focus view styles are gone", () => {
    expect(css).not.toMatch(/\.focus\b(?!-visible)|\.ring\b|focus-ms/);
  });
  it("has the platform hooks", () => {
    for (const s of [
      "color-scheme: light dark",
      "prefers-color-scheme: dark",
      "prefers-reduced-motion",
      "user-select: none",
      "env(safe-area-inset-bottom)",
      "-webkit-tap-highlight-color: transparent",
      "text-size-adjust",
    ]) {
      expect(css).toContain(s);
    }
  });
  it("the tab bar is flat paper with a hairline, not frosted glass", () => {
    const bar = /\n\.tabbar\s*\{[^}]*\}/.exec(css)![0];
    expect(bar).toContain("border-top: 1px solid var(--separator)");
    expect(bar).not.toContain("backdrop-filter");
  });
  it("snackbar sits above the tab bar", () => {
    const toast = /\.toast\s*\{[^}]*\}/.exec(css)![0];
    expect(toast).toMatch(/bottom:[^;]*--tabbar-h/);
  });
  it("the toast leave clone is its own rule, positioned above the tab bar", () => {
    expect(css).not.toMatch(/\.toast\s*,\s*\.toast-leaving|\.toast-leaving\s*,\s*\.toast\b/);
    const leaving = /\.toast-leaving\s*\{[^}]*\}/.exec(css)![0];
    expect(leaving).toMatch(/bottom:[^;]*--tabbar-h/);
    expect(leaving).toContain("position: fixed");
  });
});

describe("today.css", () => {
  const today = readFileSync("src/ui/today.css", "utf8");
  it("beat buttons keep 44px targets (6-7 beats may shrink: accepted gap)", () => {
    const rule = /\.metro-beat\s*\{[^}]*\}/.exec(today)![0];
    expect(rule).toMatch(/min-height:\s*44px/);
    const sig = /\.metro-sig\s*\{[^}]*\}/.exec(today)![0];
    expect(sig).toMatch(/min-width:\s*44px/);
    expect(sig).toMatch(/min-height:\s*44px/);
    // Up to 5 beats fit 44px each at 320px: 276px row (22px gutters) less the 44px sig key and a 4px gap = 228px / 5 = 45.6px.
    expect((320 - 44 - 44 - 4) / 5).toBeGreaterThanOrEqual(44);
    expect(/\.metro-bar\s*\{[^}]*gap:\s*4px/.test(today)).toBe(true);
    expect(/\.metro-beats\s*\{[^}]*gap:\s*0/.test(today)).toBe(true);
    expect(rule).toMatch(/flex:\s*1 1 0/);
  });
  it("three-digit tempos fit between the 72px keys at 320px, with a fallback-font note", () => {
    const rule = /\.metro-bpm\s*\{[^}]*\}/.exec(today)![0];
    const m = /calc\(\(100vw - (\d+)px\) \/ ([\d.]+)\)/.exec(rule)!;
    const reserved = Number(m[1]);
    const divisor = Number(m[2]);
    expect(rule).toContain("min(var(--fs-bpm)");
    // Cell width at 320px: the page, minus gutters (22px x2), two 72px keys and two 8px gaps.
    expect(reserved).toBe(2 * 22 + 2 * 72 + 2 * 8);
    const cell = 320 - reserved;
    // Measured Newsreader 300: 3 digits 1.70em, "=" and margins 0.31em. The note comes from a system font: allow 0.8em of its 0.5em size.
    const need = 3 * 0.5665 + 0.31 + 0.5 * 0.8;
    const fontPx = cell / divisor;
    expect(fontPx * need).toBeLessThanOrEqual(cell);
    expect(divisor).toBeGreaterThanOrEqual(need * 1.1);
    // maxBpm must stay three digits.
    expect(config.metronome.maxBpm).toBeLessThan(1000);
  });
  it("countdown scales with its length, so long overtime fits at 320px, also in short landscape", () => {
    const rules = [...today.matchAll(/\.countdown \.t \{[^}]*font-size:\s*min\(([^;]*)\);/g)].map((m) => m[1]!);
    expect(rules.length).toBe(2);
    for (const r of rules) expect(r).toContain("calc((100vw - 44px) / (var(--chars, 5) * 0.58))");
    expect(today).not.toMatch(/data-len=/);
    // "+100:00" (7 glyphs, digits 0.567em) must fit the 276px cell at 320px.
    const fontPx = (320 - 44) / (7 * 0.58);
    expect(fontPx * (5 * 0.5665 + 2 * 0.5)).toBeLessThanOrEqual(276);
  });
  it("safe-area side insets are padded once: body keeps them, the deck does not", () => {
    expect(/\.deck\s*\{[^}]*safe-area-inset-(left|right)/.test(today)).toBe(false);
    expect(/body\s*\{[^}]*padding:[^;]*safe-area-inset-left/.test(css)).toBe(true);
  });
  it("the pill radius is a token", () => {
    expect(val(light, "--radius-pill")).toBe("22px");
    expect(css + today).not.toMatch(/border-radius:\s*22px/);
  });
  it("the week editor strip and sections can shrink at 320px and use token colours only", () => {
    const rules = [...today.matchAll(/\.edit-page (?:\.week-strip|\.day-section)[^{]*\{[^}]*\}/g)].map((m) => m[0]);
    expect(rules.length).toBeGreaterThan(3);
    const strip = rules.find((r) => /^\.edit-page \.week-strip \{/.test(r))!;
    const section = rules.find((r) => /^\.edit-page \.day-section \{/.test(r))!;
    for (const r of [strip, section]) {
      expect(r).toContain("min-width: 0");
      expect(r).toContain("overflow-x: hidden");
    }
    for (const r of rules) expect(r).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
  it("keeps the week strip sticky: .edit-page is not a scroll container", () => {
    const page = today.match(/^\.edit-page \{[^}]*\}/m)![0];
    expect(page).not.toMatch(/overflow(-x|-y)?:\s*(hidden|auto|scroll)/);
    const strip = today.match(/^\.edit-page \.week-strip \{[^}]*\}/m)![0];
    expect(strip).toContain("position: sticky");
  });
  it("has no t017 gradient, bloom or touches", () => {
    expect(today).not.toMatch(/bloom|pulse|\.pop\b|\.tick\b|settle|no-anim|--rest-|--full-|--glow|font-rounded|--spring|head-ink|head-accent|head-tint|gradient/);
  });
});

describe("today.css rating reveal", () => {
  it("is wide enough for every rating button at 44px, with the gaps and side padding", () => {
    const today = readFileSync("src/ui/today.css", "utf8");
    const px = (re: RegExp) => Number(re.exec(today)?.[1]);
    const width = px(/--song-actions-w:\s*(\d+)px/);
    const actions = /\.song-actions \{([^}]*)\}/.exec(today)![1]!;
    const gap = Number(/gap:\s*(\d+)px/.exec(actions)![1]);
    const pad = Number(/padding:\s*0 (\d+)px/.exec(actions)![1]);
    const n = config.sr.ratings.length;
    expect(width).toBeGreaterThanOrEqual(n * 44 + (n - 1) * gap + 2 * pad);
  });
});
