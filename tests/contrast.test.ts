/**
 * t029 contrast checks, computed from the tokens in base.css (sRGB hex/rgba).
 * Thresholds: 4.5:1 for text, 3:1 for large text and UI parts that identify a state (see the exclusions at the end).
 * Replaces the t017/t026 header-gradient, bloom, card and --label-2 checks: those tokens no longer exist.
 * Set CONTRAST_REPORT=1 to print the worst ratio of each group (recorded in docs/decisions.md).
 */
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";

type RGB = [number, number, number];
type RGBA = [number, number, number, number];

const css = readFileSync("src/ui/base.css", "utf8");
const darkStart = css.indexOf("@media (prefers-color-scheme: dark)");
const blocks = { light: css.slice(css.indexOf(":root"), darkStart), dark: css.slice(darkStart, css.indexOf("/* Reset */")) };

function parse(v: string): RGBA {
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex) {
    const n = parseInt(hex[1]!, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const m = /^rgba?\(([^)]+)\)$/.exec(v);
  if (!m) throw new Error(`unparseable colour: ${v}`);
  const p = m[1]!.split(",").map((x) => parseFloat(x));
  return [p[0]!, p[1]!, p[2]!, p[3] ?? 1];
}
/** Token lookup: dark overrides light. */
const token = (theme: "light" | "dark", name: string): RGBA => {
  const re = new RegExp(`(?:^|[\\s;{])${name}:\\s*([^;]+);`);
  const raw = (theme === "dark" ? re.exec(blocks.dark)?.[1] : undefined) ?? re.exec(blocks.light)?.[1];
  if (!raw) throw new Error(`missing token ${name}`);
  return parse(raw.replace(/\/\*.*?\*\//g, "").trim());
};
const over = (f: RGBA, b: RGB): RGB => [0, 1, 2].map((i) => Math.round(f[i]! * f[3] + b[i]! * (1 - f[3]))) as RGB;
const solid = (c: RGBA): RGB => [c[0], c[1], c[2]];
const lum = (c: RGB) => {
  const f = (v: number) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
};
const ratio = (a: RGB, b: RGB) => {
  const x = lum(a);
  const y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

const todayCss = readFileSync("src/ui/today.css", "utf8");
/** Every rule in a stylesheet whose selector equals `sel` (comma lists are split). */
function rulesFor(src: string, sel: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sels = m[1]!.split(",").map((x) => x.replace(/\/\*.*?\*\//g, "").trim());
    if (sels.includes(sel)) out.push(m[2]!);
  }
  return out;
}
const decl = (body: string, prop: string) => new RegExp(`(?:^|[\\s;])${prop}:\\s*([^;]+)`).exec(body)?.[1]?.trim();

const report: Record<string, number> = {};
function checkIn(theme0: string, group: string, fg: RGB, bg: RGB, min: number) {
  const r = ratio(fg, bg);
  const key = `${theme0} ${group}`;
  report[key] = Math.min(report[key] ?? Infinity, r);
  expect(r, `${group} fg=${fg} bg=${bg}`).toBeGreaterThanOrEqual(min);
}

describe.each(["light", "dark"] as const)("contrast (%s)", (theme) => {
  const check = (group: string, fg: RGB, bg: RGB, min: number) => checkIn(theme, group, fg, bg, min);
  const t = (n: string) => token(theme, n);
  const page = solid(t("--bg"));
  const sheet = solid(t("--sheet-bg"));
  const ink = solid(t("--label"));
  const ink2 = solid(t("--label-2"));

  it("text tokens on paper and on the sheet (4.5:1)", () => {
    for (const [n, bg] of [["page", page], ["sheet and toast", sheet]] as const) {
      for (const k of ["--label", "--label-2", "--accent", "--done", "--over", "--danger"]) check(`${k} on ${n}`, solid(t(k)), bg, 4.5);
    }
  });
  it("solid ink buttons: paper text on ink (Finish, Save, Add, chips, play)", () => {
    check("paper on ink", page, ink, 4.5);
  });
  it("pressed state keeps the label readable", () => {
    const pressed = over(t("--fill"), page);
    check("label on pressed", ink, pressed, 4.5);
    check("label-2 on pressed", ink2, pressed, 4.5);
  });
  it("UI parts that carry state (3:1): day-line fill, key and ring strokes, dots, progress fill", () => {
    check("day-line fill --done", solid(t("--done")), page, 3);
    check("key and ring strokes --label", ink, page, 3);
    check("progress fill --accent", solid(t("--accent")), page, 3);
    check("overtime --over", solid(t("--over")), page, 3);
    check("Day done barline --label", ink, page, 3);
    check("hollow new-song dot --label-2", ink2, page, 3);
  });
  it("tempo, per-day and chip key outlines are drawn in --label (3:1 asserted above)", () => {
    const repertoireCss = readFileSync("src/ui/repertoire.css", "utf8");
    const cases: [string, string, string][] = [
      [todayCss, ".metro-step", ".metro-step"],
      [repertoireCss, ".stepper .step", ".stepper .step"],
      [css, ".chip span", ".chip span"],
    ];
    for (const [src, sel, name] of cases) {
      const rule = rulesFor(src, sel)[0];
      expect(rule, `${name} rule`).toBeDefined();
      expect(decl(rule!, "box-shadow"), name).toMatch(/inset 0 0 0 1\.5px var\(--label\)$/);
    }
    check("key outline --label", ink, page, 3);
  });
  it("secondary label text (--label-2) on every surface that uses it", () => {
    check("label-2 on page", ink2, page, 4.5);
    check("label-2 on sheet", ink2, sheet, 4.5);
    // The footer and rated Today rows read their colours from the real rules.
    const footer = /\nfooter\s*\{([^}]*)\}/.exec(css)?.[1];
    expect(footer, "footer rule found").toBeDefined();
    expect(decl(footer!, "color")).toBe("var(--label-2)");
    const tab = rulesFor(css, ".tabbar a")[0]!;
    expect(decl(tab, "color")).toBe("var(--label-2)");
    for (const sel of [".song.rated .name", ".song .status", ".task.done .name", ".task .mins, .task .status"]) {
      const rules = rulesFor(todayCss, sel.split(",")[0]!.trim());
      expect(rules.length, `${sel} rule`).toBeGreaterThan(0);
      for (const r of rules) expect(r, `${sel} has no opacity`).not.toMatch(/opacity/);
    }
    expect(decl(rulesFor(todayCss, ".song.rated .name")[0]!, "color")).toBe("var(--label-2)");
    expect(decl(rulesFor(todayCss, ".song .status")[0]!, "color")).toBe("var(--label-2)");
    expect(decl(rulesFor(todayCss, ".task.done .name")[0]!, "color")).toBe("var(--label-2)");
    // Hierarchy: secondary stays lighter than primary.
    expect(ratio(ink2, page)).toBeLessThan(ratio(ink, page));
  });
  it("the Day done line and the rate keys use the tokens asserted above", () => {
    expect(decl(rulesFor(todayCss, ".day-line .ln i")[0]!, "background")).toBe("var(--done)");
    expect(decl(rulesFor(todayCss, ".state-daydone .day-line .ln")[0]!, "background")).toBe("var(--label)");
    expect(decl(rulesFor(todayCss, ".song button.rate-rough")[0]!, "color")).toBe("var(--over)");
    expect(decl(rulesFor(todayCss, ".song button.rate-ok")[0]!, "color")).toBe("var(--accent)");
    expect(decl(rulesFor(todayCss, ".song button.rate-solid")[0]!, "color")).toBe("var(--done)");
    // Rate keys sit on the page colour.
    expect(decl(rulesFor(todayCss, ".song-actions")[0]!, "background")).toBe("var(--bg)");
  });
  it("Undo and message on the toast", () => {
    const toast = /\n\.toast\s*\{([^}]*)\}/.exec(css)![1]!;
    expect(decl(toast, "background")).toBe("var(--sheet-bg)");
    expect(/\.toast button\.undo\s*\{[^}]*color:\s*var\(--accent\)/.test(css)).toBe(true);
    check("toast Undo --accent", solid(t("--accent")), sheet, 4.5);
    check("toast message --label", ink, sheet, 4.5);
  });
});

/*
 * Recorded exclusions (docs/decisions.md, t029): the 1px --separator hairlines between rows and around the strip,
 * the --bar-bg progress track, and the --fresh "new" segment are
 * about 1.2-1.6:1 on paper. Key and ring outlines are not excluded: they use --label (asserted above). None of them is needed to identify a control or a state: the label or glyph (ink, asserted
 * above) names the control, and the green fill / ink line carries the progress. They are decoration, like a rule on paper.
 */

afterAll(() => {
  // eslint-disable-next-line no-console
  if (process.env.CONTRAST_REPORT) console.log(Object.entries(report).map(([k, v]) => `${k}: ${v.toFixed(2)}`).join("\n"));
});
