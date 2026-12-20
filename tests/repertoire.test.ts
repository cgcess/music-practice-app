// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { config } from "../src/config";
import type { BulkAddResult, RepertoirePort, RepertoireRow, SongRating, SongSnapshot, StrengthCounts } from "../src/ui/ports";
import { repertoireView, type RepertoireEnv } from "../src/ui/repertoire";
import { buildRoutes, defaultDeps } from "../src/ui/views";

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

let songs: RepertoireRow[];
let rateError: Error | null = null;
let rateSnap: SongSnapshot;
let strengthNow: StrengthCounts;
let perDay: number;
let calls: string[];
let afterMs: number[];
let toastFn: (() => void) | null = null;
let restored: SongSnapshot[];
let bulkRes: BulkAddResult;
let saved: number[];
let view: { dispose: () => void } | null = null;

const snap: SongSnapshot = { id: "b", title: "Blue Bossa", ease: 2.2, stability: 9, lastReviewed: "2026-10-16", extraOn: null, pickedOn: null, createdAt: "2026-10-01T09:00:00-04:00" };

const port = (): RepertoirePort => ({
  listSongs: async () => songs.map((s) => ({ ...s })),
  getSongsPerDay: async () => perDay,
  repertoireStrength: async () => ({ ...strengthNow }),
  setSongsPerDay: async (n) => {
    saved.push(n);
    perDay = n;
  },
  addSong: async (t) => void calls.push(`add:${t}`),
  addSongs: async (ts) => {
    calls.push(`bulk:${JSON.stringify(ts)}`);
    return bulkRes;
  },
  renameSong: async (id, t) => void calls.push(`rename:${id}:${t}`),
  deleteSong: async () => snap,
  restoreSong: async (s) => void restored.push(s),
  rateSong: async (id: string, r: SongRating) => {
    if (rateError) throw rateError;
    calls.push(`rate:${id}:${r}`);
    return rateSnap;
  },
  restoreRatedSong: async (s) => void restored.push(s),
});
const env: RepertoireEnv = { after: (fn, ms) => ((toastFn = fn), afterMs.push(ms), () => {}) };

const mount = async () => {
  const v = repertoireView(port(), env);
  view = v;
  document.body.replaceChildren(v.el);
  await flush();
  return v.el;
};
const click = async (el: Element | null) => {
  (el as HTMLElement).click();
  await flush();
};
const submit = async (form: Element | null) => {
  form!.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
  await flush();
};
const rows = () => [...document.querySelectorAll(".song")].map((r) => r.querySelector(".name")!.textContent);

beforeEach(() => {
  songs = [
    { id: "a", title: "Autumn Leaves", lastReviewed: "2026-10-13", status: "today", recall: 0.78, strength: "poorly", ratedToday: false },
    { id: "b", title: "Blue Bossa", lastReviewed: "2026-10-22", status: "next", recall: 0.92, strength: "okay", ratedToday: false },
    { id: "c", title: "Misty", lastReviewed: null, status: "queue", recall: null, strength: "well", ratedToday: false },
  ];
  rateError = null;
  rateSnap = { ...snap, id: "a" };
  perDay = 3;
  strengthNow = { well: 1, okay: 1, poorly: 1, fresh: 0 };
  calls = [];
  afterMs = [];
  restored = [];
  saved = [];
  bulkRes = { added: 2, skipped: 1 };
  document.body.replaceChildren();
});
afterEach(() => {
  view?.dispose();
  view = null;
  document.body.replaceChildren();
});

describe("repertoire view", () => {
  it("renders queue order with only the title and strength dot: no labels, played text or due text", async () => {
    await mount();
    expect(rows()).toEqual(["Autumn Leaves", "Blue Bossa", "Misty"]);
    expect(document.querySelector(".song .tag, .song .played")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Today|Up next|Played|Not played|in \d+ days|overdue|due/i);
  });
  it("shows each song's recall as a whole percentage after the title, a dash when never played", async () => {
    await mount();
    const stab = [...document.querySelectorAll(".song")].map((r) => r.querySelector(".stability")!.textContent);
    expect(stab).toEqual(["78%", "92%", "–"]);
    expect(document.body.textContent).not.toMatch(/\d+d\b/);
  });
  it("the accessible name carries recall, and omits it for a never-played song", async () => {
    await mount();
    const name = (id: string) => li(id).querySelector(".row-body")!.getAttribute("aria-label");
    expect(name("a")).toBe("Autumn Leaves, poorly, recall 78%");
    expect(name("c")).toBe("Misty, well");
    expect(name("c")).not.toContain("recall");
  });
  it("every unrated row has a rate control that rates that song", async () => {
    await mount();
    for (const id of ["a", "b", "c"]) expect(li(id).querySelector("button.rate-open")).not.toBeNull();
    await click(li("c").querySelector("button.rate-open"));
    await click(li("c").querySelector("button.rate-3"));
    expect(calls).toContain("rate:c:3");
  });
  it("shows the empty card when there are no songs", async () => {
    songs = [];
    const el = await mount();
    expect(el.querySelector(".empty-note")!.hasAttribute("hidden")).toBe(false);
    expect(el.querySelector("ul")!.hasAttribute("hidden")).toBe(true);
  });
  it("adds a single song and refreshes", async () => {
    await mount();
    await click(document.querySelector('button[aria-label="Add song"]'));
    (document.querySelector(".sheet input") as HTMLInputElement).value = "Satin Doll";
    songs.push({ id: "d", title: "Satin Doll", lastReviewed: null, status: "queue", recall: null, strength: "fresh", ratedToday: false });
    await submit(document.querySelector(".sheet form"));
    expect(calls).toEqual(["add:Satin Doll"]);
    expect(document.querySelector(".sheet")).toBeNull();
    expect(rows()).toHaveLength(4);
  });
  it("blank single add shows an error and stays open", async () => {
    await mount();
    await click(document.querySelector('button[aria-label="Add song"]'));
    await submit(document.querySelector(".sheet form"));
    expect(calls).toEqual([]);
    expect(document.querySelector(".sheet .error")!.textContent).toBe("Title is required");
  });
  it("bulk add sends the lines and reports added and skipped", async () => {
    await mount();
    await click(document.querySelector(".bulk-btn"));
    (document.querySelector(".sheet textarea") as HTMLTextAreaElement).value = "One\n\nTwo\nOne";
    await submit(document.querySelector(".sheet form"));
    expect(calls).toEqual([`bulk:${JSON.stringify(["One", "", "Two", "One"])}`]);
    expect(document.querySelector(".toast")!.textContent).toBe("Added 2, skipped 1");
    expect(document.querySelector(".sheet")).toBeNull();
  });
  it("bulk add partial failure closes the sheet, reloads and toasts the error (t019)", async () => {
    bulkRes = { added: 1, skipped: 0, error: "disk full" };
    await mount();
    await click(document.querySelector(".bulk-btn"));
    (document.querySelector(".sheet textarea") as HTMLTextAreaElement).value = "One\nTwo";
    songs = [...songs, { id: "new", title: "One", lastReviewed: null, status: "queue", recall: null, strength: "fresh", ratedToday: false }];
    await submit(document.querySelector(".sheet form"));
    expect(document.querySelector(".toast")!.textContent).toBe("Added 1 before an error: disk full");
    expect(document.querySelector(".sheet")).toBeNull();
    expect(rows()).toContain("One");
  });
  it("the default (empty) port rejects deleteSong instead of faking a snapshot (t019)", async () => {
    await expect(defaultDeps.repertoire!.deleteSong("x")).rejects.toThrow("No repertoire port");
  });
  it("toast gets .show (slide-in), loses it when hidden; the header has no gradient wash", async () => {
    await mount();
    expect(document.querySelector(".large-header")!.classList.contains("wash")).toBe(false);
    await click(document.querySelector(".bulk-btn"));
    (document.querySelector(".sheet textarea") as HTMLTextAreaElement).value = "One";
    await submit(document.querySelector(".sheet form"));
    const toast = document.querySelector(".toast")!;
    expect(toast.classList.contains("show")).toBe(true);
    toastFn!();
    expect(toast.classList.contains("show")).toBe(false);
  });
  it("renames via the edit sheet", async () => {
    await mount();
    await click(document.querySelector('[data-id="b"] .row-body'));
    const input = document.querySelector(".sheet input") as HTMLInputElement;
    expect(input.value).toBe("Blue Bossa");
    input.value = "Blue Bossa 2";
    await submit(document.querySelector(".sheet form"));
    expect(calls).toEqual(["rename:b:Blue Bossa 2"]);
  });
  it("delete shows Undo that restores the snapshot", async () => {
    await mount();
    await click(document.querySelector('[data-id="b"] .row-body'));
    await click(document.querySelector(".sheet button.danger"));
    const toast = document.querySelector(".toast")!;
    expect(toast.textContent).toContain("Deleted Blue Bossa");
    expect(afterMs).toContain(config.today.undoMs);
    await click(toast.querySelector("button.undo"));
    expect(restored).toEqual([snap]);
    expect(toast.textContent).toBe("");
  });
  it("stepper saves, and + / - are disabled at the bounds", async () => {
    perDay = 0;
    await mount();
    const minus = document.querySelector('button[aria-label="Fewer songs per day"]') as HTMLButtonElement;
    const plus = document.querySelector('button[aria-label="More songs per day"]') as HTMLButtonElement;
    expect(minus.disabled).toBe(true);
    await click(plus);
    expect(saved).toEqual([1]);
    expect(document.querySelector(".stepper-value")!.textContent).toBe("1");
    expect(minus.disabled).toBe(false);
    view!.dispose();
    perDay = config.maxSongsPerDay;
    await mount();
    const plus2 = document.querySelector('button[aria-label="More songs per day"]') as HTMLButtonElement;
    expect(plus2.disabled).toBe(true);
    await click(plus2);
    expect(saved).toEqual([1]);
  });
  it("is the /repertoire route and falls back to an empty port by default", () => {
    const r = buildRoutes(defaultDeps).find((x) => x.path === "/repertoire")!;
    const v = r.view({});
    expect(v.el.querySelector("h1")!.textContent).toBe("Repertoire");
    v.dispose?.();
  });
});

const ev = (type: string, x: number, y: number) => {
  const e = new Event(type, { bubbles: true });
  Object.assign(e, { clientX: x, clientY: y });
  return e;
};
const swipe = (el: Element, dx: number) => {
  el.dispatchEvent(ev("pointerdown", 0, 0));
  el.dispatchEvent(ev("pointerup", dx, 0));
};
const li = (id: string) => document.querySelector(`li.song[data-id="${id}"]`) as HTMLElement;

describe("repertoire dots and rating (t028)", () => {
  it("each row has a dot class per group, hollow for new, and the group in its accessible name", async () => {
    songs.push({ id: "n", title: "Newbie", lastReviewed: null, status: "queue", recall: null, strength: "fresh", ratedToday: false });
    await mount();
    const dot = (id: string) => li(id).querySelector(".dot")!;
    expect(dot("a").className).toBe("dot dot-poorly");
    expect(dot("b").className).toBe("dot dot-ok");
    expect(dot("c").className).toBe("dot dot-well");
    expect(dot("n").className).toBe("dot dot-new hollow");
    expect(document.querySelectorAll(".dot.hollow")).toHaveLength(1);
    expect(dot("a").getAttribute("aria-hidden")).toBe("true");
    const name = (id: string) => li(id).querySelector(".row-body")!.getAttribute("aria-label");
    expect(name("a")).toBe("Autumn Leaves, poorly, recall 78%");
    expect(name("b")).toBe("Blue Bossa, ok, recall 92%");
    expect(name("c")).toBe("Misty, well");
    expect(name("n")).toBe("Newbie, new");
    expect(rows()[0]).toBe("Autumn Leaves");
  });
  it("swipe left reveals the rate buttons, swipe right closes", async () => {
    await mount();
    expect(li("a").classList.contains("open")).toBe(false);
    swipe(li("a"), -120);
    expect(li("a").classList.contains("open")).toBe(true);
    const btns = [1, 2, 3, 4, 5].map((r) => li("a").querySelector(`button.rate-${r}`)!);
    expect(btns.map((b) => b.textContent)).toEqual(["1", "2", "3", "4", "5"]);
    expect(btns.map((b) => b.getAttribute("aria-label"))).toEqual(["Rate 1", "Rate 2", "Rate 3", "Rate 4", "Rate 5"]);
    swipe(li("a"), 120);
    expect(li("a").classList.contains("open")).toBe(false);
  });
  it("tapping a rate button calls the port, toasts with Undo, and Undo restores the snapshot", async () => {
    await mount();
    swipe(li("a"), -120);
    await click(li("a").querySelector("button.rate-5"));
    expect(calls).toEqual(["rate:a:5"]);
    expect(li("a").classList.contains("open")).toBe(false);
    const toast = document.querySelector(".toast")!;
    expect(toast.textContent).toContain("Rated Autumn Leaves 5");
    await click(toast.querySelector("button.undo"));
    expect(restored).toEqual([rateSnap]);
  });
  it("a rejected rating toasts the message and keeps the list", async () => {
    rateError = new Error("Already rated today");
    await mount();
    swipe(li("a"), -120);
    await click(li("a").querySelector("button.rate-3"));
    expect(document.querySelector(".toast")!.textContent).toBe("Already rated today");
    expect(rows()).toHaveLength(3);
  });
  it("tapping a closed row opens Edit; tapping the open row only closes it", async () => {
    await mount();
    swipe(li("a"), -120);
    await click(li("a").querySelector(".row-body"));
    expect(li("a").classList.contains("open")).toBe(false);
    expect(document.querySelector(".sheet")).toBeNull();
    await click(li("a").querySelector(".row-body"));
    expect(document.querySelector(".sheet")).not.toBeNull();
  });
  it("a keyboard-reachable Rate control opens the reveal and focuses a rate button; rows rated today have none", async () => {
    songs[1] = { ...songs[1]!, ratedToday: true };
    await mount();
    expect(li("b").querySelector("button.rate-open")).toBeNull();
    const ctl = li("a").querySelector<HTMLButtonElement>("button.rate-open")!;
    expect(ctl.getAttribute("aria-label")).toBe("Rate Autumn Leaves");
    ctl.click();
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    expect(li("a").classList.contains("open")).toBe(true);
    expect(document.activeElement).toBe(li("a").querySelector("button.rate-1"));
    expect(document.querySelector(".sheet")).toBeNull();
  });
  it("a row rated today has no rate buttons and cannot be revealed", async () => {
    songs[0] = { ...songs[0]!, ratedToday: true };
    await mount();
    expect(li("a").querySelector(".song-actions")).toBeNull();
    expect(li("a").querySelector("button.rate")).toBeNull();
    swipe(li("a"), -120);
    expect(li("a").classList.contains("open")).toBe(false);
    expect(li("b").querySelectorAll("button.rate")).toHaveLength(5);
  });
});

describe("repertoire strength bar", () => {
  const label = () => document.querySelector('.repertoire [role="img"]')?.getAttribute("aria-label");
  const bar = () => document.querySelector(".repertoire .strength") as HTMLElement;
  it("shows after the title row and before the stepper, correct straight after load, no animation", async () => {
    await mount();
    expect(bar().hidden).toBe(false);
    expect(label()).toBe("Repertoire: 1 well, 1 ok, 1 poorly");
    expect(bar().classList.contains("animate")).toBe(false);
    const kids = [...document.querySelector("header")!.children];
    expect(kids.map((k) => k.className.split(" ")[0])).toEqual(["title-row", "strength", "stepper"]);
  });
  it("is hidden with no songs", async () => {
    songs = [];
    strengthNow = { well: 0, okay: 0, poorly: 0, fresh: 0 };
    await mount();
    expect(bar().hidden).toBe(true);
  });
  it("updates after add", async () => {
    await mount();
    await click(document.querySelector('button[aria-label="Add song"]'));
    (document.querySelector(".sheet input") as HTMLInputElement).value = "Satin Doll";
    strengthNow = { well: 1, okay: 1, poorly: 1, fresh: 1 };
    await submit(document.querySelector(".sheet form"));
    expect(label()).toBe("Repertoire: 1 well, 1 ok, 1 poorly, 1 new");
    expect(bar().classList.contains("animate")).toBe(true);
  });
  it("updates after bulk add", async () => {
    await mount();
    await click(document.querySelector(".bulk-btn"));
    (document.querySelector(".sheet textarea") as HTMLTextAreaElement).value = "One\nTwo";
    strengthNow = { well: 1, okay: 1, poorly: 1, fresh: 2 };
    await submit(document.querySelector(".sheet form"));
    expect(label()).toBe("Repertoire: 1 well, 1 ok, 1 poorly, 2 new");
  });
  it("updates after edit", async () => {
    await mount();
    await click(document.querySelector('[data-id="b"] .row-body'));
    (document.querySelector(".sheet input") as HTMLInputElement).value = "Blue Bossa 2";
    strengthNow = { well: 2, okay: 0, poorly: 1, fresh: 0 };
    await submit(document.querySelector(".sheet form"));
    expect(label()).toBe("Repertoire: 2 well, 1 poorly");
  });
  it("updates after delete and after restore (Undo)", async () => {
    await mount();
    await click(document.querySelector('[data-id="b"] .row-body'));
    strengthNow = { well: 1, okay: 0, poorly: 1, fresh: 0 };
    await click(document.querySelector(".sheet button.danger"));
    expect(label()).toBe("Repertoire: 1 well, 1 poorly");
    strengthNow = { well: 1, okay: 1, poorly: 1, fresh: 0 };
    await click(document.querySelector(".toast button.undo"));
    expect(label()).toBe("Repertoire: 1 well, 1 ok, 1 poorly");
  });
});
