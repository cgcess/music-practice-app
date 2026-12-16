// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MetronomeEnv } from "../src/ui/metronome";
import type { RepertoirePort, TaskItem, TodayPort, TodaySong } from "../src/ui/ports";
import { repertoireView } from "../src/ui/repertoire";
import { todayView, type TodayEnv } from "../src/ui/today";

const MIN = 60000;
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

let clock: number;
let tasks: TaskItem[];
let songs: TodaySong[];
let songsPerDay: number;
let tickFn: (() => void) | null = null;
let views: { dispose: () => void }[] = [];

const task = (id: string, name: string, minutes: number, last: string | null = null): TaskItem => ({ id, name, minutes, days: "daily", lastCompletedOn: last });

const metroEnv: MetronomeEnv = {
  createAudioContext: () => ({
    currentTime: 0,
    destination: {},
    createOscillator: () => ({ frequency: { value: 0 }, connect: () => {}, start: () => {}, stop: () => {} }),
    createGain: () => ({ gain: { value: 0 }, connect: () => {} }),
    close: () => {},
  }),
  every: () => () => {},
  onVisible: () => () => {},
};

async function mount() {
  const port: TodayPort = {
    listTasks: async () => tasks.map((t) => ({ ...t })),
    addTask: async () => {},
    updateTask: async () => {},
    deleteTask: async (id) => ({ id, name: "", minutes: 1, days: "daily", lastCompletedOn: null, createdAt: "" }),
    restoreTask: async () => {},
    splitTask: async () => {},
    removeDay: async (id) => ({ id, name: "", minutes: 1, days: "daily", lastCompletedOn: null, createdAt: "" }),
    setCompleted: async (id, d) => {
      tasks.find((t) => t.id === id)!.lastCompletedOn = d;
    },
    getTimerPrefs: async () => ({ sound: false, vibrate: false, overtime: true }),
    getTempo: async () => 92,
    setTempo: async () => {},
    getPattern: async () => ({ beats: 4, pattern: [true, true, true, true] }), setPattern: async () => {},
    listTodaySongs: async () => ({ songsPerDay, songs: songs.map((s) => ({ ...s })) }),
    rateTodaySong: async (id) => ({ id, title: "", dueDate: "2026-10-23", ease: 2.5, intervalDays: 1, lastReviewed: null, extraOn: null, createdAt: "" }),
    restoreTodaySong: async () => {},
  };
  const env: TodayEnv = {
    port,
    now: () => clock,
    feedback: { prime() {}, chime() {}, acquireWakeLock() {}, releaseWakeLock() {}, dispose() {} },
    every: (fn) => {
      tickFn = fn;
      return () => {};
    },
    after: () => () => {},
    onVisible: () => () => {},
    metronome: metroEnv,
  };
  const v = todayView(env);
  views.push(v);
  document.body.replaceChildren(v.el);
  await flush();
  return v;
}

const q = <T extends Element = HTMLElement>(s: string) => document.querySelector(s) as T;
const deck = () => q(".deck");
const groups = () => [...document.querySelectorAll<HTMLElement>("[data-group]")].filter((g) => !g.hidden).map((g) => g.dataset.group);

beforeEach(() => {
  clock = new Date(2026, 9, 23, 12).getTime();
  tasks = [task("a", "Scales", 15), task("b", "Etude", 20), task("d", "Long tones", 10, "2026-10-23")];
  songs = [{ id: "s1", title: "Blue Bossa", ratedToday: false }];
  songsPerDay = 1;
});
afterEach(() => {
  for (const v of views) v.dispose();
  views = [];
  document.body.replaceChildren();
});

describe("practice deck states", () => {
  it("is one strip when nothing runs, the full deck when only the metronome plays, and the task deck while a task runs", async () => {
    await mount();
    expect(deck().dataset.state).toBe("idle");
    expect(q(".metronome").dataset.layout).toBe("strip");
    expect(q(".tpart").hidden).toBe(true);

    q<HTMLButtonElement>(".metro-play").click();
    expect(deck().dataset.state).toBe("metronome");
    expect(q(".metronome").dataset.layout).toBe("deck");
    expect(q(".tpart").hidden).toBe(true);

    q<HTMLButtonElement>('li button[data-act="a"]').click();
    expect(deck().dataset.state).toBe("task");
    expect(q(".tpart").hidden).toBe(false);
    expect(q(".metronome").dataset.layout).toBe("deck");
    expect(q(".deck-task").textContent).toBe("Scales");
    expect(q(".deck .time").textContent).toBe("15:00");
    expect(q(".deck .of").textContent).toBe("left of 15:00");
    expect(q("button.pause").textContent).toBe("Pause");
    expect(q("button.finish").textContent).toBe("Finish");

    // Stopping the metronome while the task runs keeps the task deck; finishing returns to the metronome-only deck.
    q<HTMLButtonElement>(".metro-play").click();
    expect(deck().dataset.state).toBe("task");
    q<HTMLButtonElement>(".metro-play").click();
    q<HTMLButtonElement>("button.finish").click();
    await flush();
    expect(deck().dataset.state).toBe("metronome");
    q<HTMLButtonElement>(".metro-play").click();
    expect(deck().dataset.state).toBe("idle");
    expect(q(".metronome").dataset.layout).toBe("strip");
  });

  it("uses one metronome element across all three states", async () => {
    await mount();
    const el = q(".metronome");
    q<HTMLButtonElement>(".metro-play").click();
    q<HTMLButtonElement>('li button[data-act="a"]').click();
    expect(document.querySelectorAll(".metronome")).toHaveLength(1);
    expect(q(".metronome")).toBe(el);
  });

  it("progress line under the countdown follows elapsed time", async () => {
    await mount();
    q<HTMLButtonElement>('li button[data-act="a"]').click();
    expect(q(".deck-prog i").style.width).toBe("0%");
    clock += 5 * MIN;
    tickFn!();
    expect(q(".deck-prog i").style.width).toBe("33%");
  });
});

describe("list order", () => {
  it("is Up next, Songs, Done", async () => {
    await mount();
    expect(groups()).toEqual(["upnext", "songs", "done"]);
    const order = [...document.querySelectorAll("[data-group]")].map((g) => (g as HTMLElement).dataset.group);
    expect(order).toEqual(["upnext", "songs", "done"]);
  });
  it("does not repeat the running task in the list", async () => {
    await mount();
    expect(document.querySelector('[data-group="upnext"] li[data-id="a"]')).not.toBeNull();
    q<HTMLButtonElement>('li button[data-act="a"]').click();
    expect(document.querySelector('li[data-id="a"]')).toBeNull();
    expect(document.querySelector('[data-group="upnext"] li[data-id="b"]')).not.toBeNull();
    expect(q(".deck-task").textContent).toBe("Scales");
  });
  it("hides Up next when the only unfinished task is running", async () => {
    tasks = [task("a", "Scales", 15)];
    await mount();
    q<HTMLButtonElement>('li button[data-act="a"]').click();
    expect(groups()).toEqual(["songs"]);
  });
});

describe("header and Day done", () => {
  it("has no strength bar on Today, but Repertoire keeps its own", async () => {
    await mount();
    expect(document.querySelector(".strength")).toBeNull();
    const rport: RepertoirePort = {
      repertoireStrength: async () => ({ well: 3, okay: 2, poorly: 1, fresh: 0 }),
      listSongs: async () => [],
      getSongsPerDay: async () => 2,
      setSongsPerDay: async () => {},
      addSong: async () => {},
      addSongs: async () => ({ added: 0, skipped: 0 }),
      renameSong: async () => {},
      deleteSong: async () => {
        throw new Error("x");
      },
      restoreSong: async () => {},
      rateSong: async () => {
        throw new Error("x");
      },
      restoreRatedSong: async () => {},
    };
    const v = repertoireView(rport, { today: () => "2026-10-23", after: () => () => {} });
    views.push(v);
    document.body.replaceChildren(v.el);
    await flush();
    expect(document.querySelector(".strength")).not.toBeNull();
    expect((document.querySelector(".strength") as HTMLElement).hidden).toBe(false);
  });

  it("the day line has a green fill driven by --p and a barline element", async () => {
    await mount();
    expect(q(".day-line .ln i")).not.toBeNull();
    expect(q(".today").style.getPropertyValue("--p")).not.toBe("");
    expect(q(".day-line .barline")).not.toBeNull();
  });

  it("Day done renders the barline state and the words Day done", async () => {
    tasks = [task("d", "Long tones", 10, "2026-10-23")];
    songs = [{ id: "s1", title: "Blue Bossa", ratedToday: true }];
    await mount();
    const t = q(".today");
    expect(t.classList.contains("state-daydone")).toBe(true);
    expect(t.querySelector(".barline")).not.toBeNull();
    expect(t.querySelector(".summary")!.textContent).toBe("Day done");
    expect(t.style.getPropertyValue("--p")).toBe("1");
  });
});

describe("today.css rules", () => {
  const css = readFileSync("src/ui/today.css", "utf8");
  const base = readFileSync("src/ui/base.css", "utf8");
  const rule = (src: string, sel: string) => new RegExp(`(?:^|\\n)${sel.replace(/[.[\]()]/g, "\\$&")}\\s*\\{([^}]*)\\}`).exec(src)?.[1] ?? "";

  it("the Day done moment is animated only under prefers-reduced-motion: no-preference", () => {
    const m = /@media \(prefers-reduced-motion: no-preference\) \{([\s\S]*?)\n\}\n/.exec(css);
    expect(m, "no-preference block").not.toBeNull();
    const inside = m![1]!;
    expect(inside).toContain(".day-line");
    expect(inside).toContain(".barline");
    expect(inside).toContain(".summary");
    const outside = css.replace(m![0], "");
    for (const r of outside.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
      if (/\.day-line|\.barline|\.summary/.test(r[1]!)) expect(r[2], r[1]).not.toMatch(/animation|transition/);
    }
    expect(outside).not.toMatch(/animation:[^;]*(draw|fadein)/);
  });

  it("countdown and tempo scale with the screen; keys are 72px", () => {
    expect(rule(css, ".countdown .t")).toMatch(/font-size:\s*min\(/);
    expect(rule(css, ".metro-bpm")).toMatch(/font-size:\s*min\(/);
    expect(rule(css, ".metro-tempo")).toContain("72px minmax(0, 1fr) 72px");
    expect(rule(css, ".metro-step")).toContain("height: 72px");
    expect(rule(css, ".metro-bpm")).toContain("min-width: 0");
    expect(base).toContain("--fs-countdown: 124px");
    expect(base).toContain("--fs-bpm: 80px");
  });

  it("short screens tighten the deck", () => {
    expect(css).toMatch(/@media \(max-height: 700px\)[\s\S]*17vh/);
  });

  it("numerals are tabular and lining", () => {
    expect(rule(css, ".countdown .t")).toContain("tabular-nums lining-nums");
    expect(rule(css, ".metro-bpm")).toContain("tabular-nums lining-nums");
  });
});
