// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { config } from "../src/config";
import type { Feedback } from "../src/ui/feedback";
import type { NewTask, TaskItem, TaskSnapshot, TodayPort } from "../src/ui/ports";
import { editTasksView } from "../src/ui/editTasks";
import { mountShell } from "../src/ui/shell";
import { createSharedTimer, type SharedTimer, type TodayEnv } from "../src/ui/today";

const MIN = 60000;
const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

let clock: number;
let tasks: TaskItem[];
let added: NewTask[];
let updated: [string, NewTask][];
let deleted: string[];
let restored: TaskSnapshot[];
let splits: [string, number, NewTask][];
let removedDays: [string, number][];
let addError: Error | null;
let deleteError: Error | null;
let deleteCalls: number;
let timers: { fn: () => void; ms: number; cancelled: boolean }[];
let everyCalls: number;
let tickFn: (() => void) | null;
let chimes: number;
let wake: string[];
let acquires: number;
let disposers: (() => void)[] = [];

const task = (id: string, name: string, minutes: number, days: TaskItem["days"] = "daily"): TaskItem => ({ id, name, minutes, days, lastCompletedOn: null });

function makePort(): TodayPort {
  return {
    listTasks: async () => tasks.map((t) => ({ ...t })),
    addTask: async (t) => {
      if (addError) throw addError;
      added.push(t);
      tasks.push({ id: "n" + added.length, lastCompletedOn: null, ...t });
    },
    updateTask: async (id, patch) => {
      if (addError) throw addError;
      updated.push([id, patch]);
      Object.assign(tasks.find((x) => x.id === id)!, patch);
    },
    deleteTask: async (id) => {
      if (deleteError) throw deleteError;
      deleteCalls++;
      const i = tasks.findIndex((x) => x.id === id);
      const [t] = tasks.splice(i, 1);
      deleted.push(id);
      return { ...t!, createdAt: "2026-10-01T09:00:00+00:00" };
    },
    restoreTask: async (snap) => {
      restored.push(snap);
      const { createdAt: _c, ...item } = snap;
      tasks.push(item);
    },
    splitTask: async (id, day, patch) => {
      if (addError) throw addError;
      const t = tasks.find((x) => x.id === id)!;
      const all = t.days === "daily" ? [0, 1, 2, 3, 4, 5, 6] : [...t.days];
      splits.push([id, day, patch]);
      t.days = all.filter((d) => d !== day);
      tasks.push({ id: "s" + splits.length, lastCompletedOn: null, ...patch });
    },
    removeDay: async (id, day) => {
      if (deleteError) throw deleteError;
      const t = tasks.find((x) => x.id === id)!;
      const snap = { ...t, createdAt: "2026-10-01T09:00:00+00:00" };
      const all = t.days === "daily" ? [0, 1, 2, 3, 4, 5, 6] : [...t.days];
      removedDays.push([id, day]);
      t.days = all.filter((d) => d !== day);
      return snap;
    },
    setCompleted: async () => {},
    getTimerPrefs: async () => ({ sound: true, vibrate: true, overtime: true }),
    getTempo: async () => 100,
    setTempo: async () => {},
    getPattern: async () => ({ beats: 4, pattern: [true, true, true, true] }), setPattern: async () => {},
    listTodaySongs: async () => ({ songsPerDay: 0, songs: [] }),
    rateTodaySong: async (id) => ({ id, title: "", dueDate: "2026-10-21", ease: 2.5, intervalDays: 1, lastReviewed: null, extraOn: null, createdAt: "" }),
    restoreTodaySong: async () => {},
  };
}

const feedback: Feedback = {
  prime() {},
  chime: () => {
    chimes++;
  },
  acquireWakeLock: () => {
    acquires++;
    wake.push("acquire");
  },
  releaseWakeLock: () => {
    wake.push("release");
  },
  dispose() {},
};
const makeEnv = (port: TodayPort, timer: SharedTimer): TodayEnv => ({
  port,
  now: () => clock,
  feedback,
  every: (fn) => {
    everyCalls++;
    tickFn = fn;
    return () => {
      tickFn = null;
    };
  },
  after: (fn, ms) => {
    const rec = { fn, ms, cancelled: false };
    timers.push(rec);
    return () => {
      rec.cancelled = true;
    };
  },
  onVisible: () => () => {},
  timer,
});

beforeEach(() => {
  // Wednesday 2026-10-21, local noon.
  clock = new Date(2026, 9, 21, 12).getTime();
  tasks = [task("a", "Scales", 10), task("b", "Arpeggios", 5, [4]), task("c", "Sight reading", 15, [1]), task("f", "Fri jam", 20, [5])];
  added = [];
  updated = [];
  deleted = [];
  restored = [];
  splits = [];
  removedDays = [];
  addError = null;
  deleteError = null;
  deleteCalls = 0;
  timers = [];
  everyCalls = 0;
  tickFn = null;
  chimes = 0;
  wake = [];
  acquires = 0;
  location.hash = "";
  document.body.replaceChildren();
});
afterEach(() => {
  for (const d of disposers) d();
  disposers = [];
  document.body.replaceChildren();
  location.hash = "";
});

// ---- the page on its own -------------------------------------------------

function mountPage(timer?: SharedTimer) {
  const env = makeEnv(makePort(), timer ?? createSharedTimer(() => clock));
  const v = editTasksView({ port: env.port, timer: env.timer, feedback, after: env.after, now: () => clock });
  disposers.push(v.dispose);
  document.body.replaceChildren(v.el);
  return { v, env };
}
const row = (id: string) => document.querySelector(`li[data-id="${id}"]`) as HTMLElement | null;
const edit = (id: string) => row(id)!.querySelector(".row-body[data-edit]") as HTMLElement;
/** Opens the sheet on a multi-day task and flips the scope switch to "All N days" (the old whole-task edit). */
const editAll = (id: string) => {
  edit(id).click();
  const sw = document.querySelector("#task-scope") as HTMLInputElement;
  if (!sw.closest("label")!.hidden) {
    sw.checked = true;
    sw.dispatchEvent(new Event("change", { bubbles: true }));
  }
};
const field = (sel: string) => document.querySelector(sel) as HTMLInputElement;
const submit = async () => {
  document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await flush();
};
const err = () => document.querySelector("[role=alert]")!.textContent;
const toastText = () => document.querySelector(".toast")!.textContent;
const del = async () => {
  (document.querySelector("button.danger") as HTMLButtonElement).click();
  await flush();
};
const undoBtn = () => document.querySelector(".toast button.undo") as HTMLButtonElement | null;
const addBtn = () => document.querySelector("button.add-btn") as HTMLButtonElement;
const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));

describe("edit page", () => {
  it("lists every task in each day it runs on, sorted by name, with minutes and days", async () => {
    mountPage();
    await flush();
    expect(document.querySelector("h1")?.textContent).toBe("Edit tasks");
    const names = (day: number) => [...document.querySelectorAll(`section[data-day="${day}"] li.task .name`)].map((n) => n.textContent);
    expect(names(1)).toEqual(["Scales", "Sight reading"]);
    expect(names(4)).toEqual(["Arpeggios", "Scales"]);
    expect(names(0)).toEqual(["Scales"]);
    const info = (id: string, day: number) => {
      const li = document.querySelector(`section[data-day="${day}"] li[data-id="${id}"]`)!;
      return [li.querySelector(".days")!.textContent, li.querySelector(".mins")!.textContent];
    };
    expect(info("a", 1)).toEqual(["Daily", "10 min"]);
    expect(info("b", 4)).toEqual(["Thu", "5 min"]);
    expect(info("c", 1)).toEqual(["Mon", "15 min"]);
  });
  it("shows seven sections Monday first with task counts and minute totals, and the same totals in the strip", async () => {
    mountPage();
    await flush();
    const heads = [...document.querySelectorAll(".day-section h2")].map((x) => x.textContent);
    expect(heads).toEqual([
      "Monday · 2 tasks · 25 min",
      "Tuesday · 1 task · 10 min",
      "Wednesday · 1 task · 10 min",
      "Thursday · 2 tasks · 15 min",
      "Friday · 2 tasks · 30 min",
      "Saturday · 1 task · 10 min",
      "Sunday · 1 task · 10 min",
    ]);
    const strip = [...document.querySelectorAll(".week-strip button")];
    expect(strip.map((b) => b.querySelector(".dl")!.textContent)).toEqual(["M", "T", "W", "T", "F", "S", "S"]);
    expect(strip.map((b) => b.querySelector(".tot")!.textContent)).toEqual(["25", "10", "10", "15", "30", "10", "10"]);
    expect(strip.filter((b) => b.hasAttribute("aria-current")).map((b) => b.getAttribute("data-day"))).toEqual(["3"]);
  });
  it("opens scrolled to today's section and a strip tap scrolls to its section", async () => {
    const calls: Element[] = [];
    const proto = Element.prototype as unknown as { scrollIntoView?: unknown };
    const prev = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element) {
      calls.push(this);
    };
    try {
      mountPage();
      await flush();
      expect(calls.map((c) => c.getAttribute("data-day"))).toEqual(["3"]);
      (document.querySelector('.week-strip button[data-day="5"]') as HTMLElement).click();
      expect(calls.map((c) => c.getAttribute("data-day"))).toEqual(["3", "5"]);
      expect(calls[1]!.classList.contains("day-section")).toBe(true);
    } finally {
      proto.scrollIntoView = prev;
    }
  });
  it("shows an empty state", async () => {
    tasks = [];
    mountPage();
    await flush();
    expect(document.querySelector(".empty-note")!.hasAttribute("hidden")).toBe(false);
    expect(document.querySelector("ul.task-list")!.hasAttribute("hidden")).toBe(true);
  });
  it("has a Back link to Today", () => {
    mountPage();
    expect(document.querySelector("a.back-link")!.getAttribute("href")).toBe("#/today");
  });
  it("row opens a pre-filled Edit task sheet and Save updates the list", async () => {
    mountPage();
    await flush();
    expect(edit("a").getAttribute("aria-label")).toBe("Edit Scales");
    edit("b").click();
    expect(document.querySelector(".sheet")!.getAttribute("aria-label")).toBe("Edit task");
    expect(field("#task-name").value).toBe("Arpeggios");
    expect(field("#task-minutes").value).toBe("5");
    expect(field("#task-daily").checked).toBe(false);
    expect([...document.querySelectorAll<HTMLInputElement>("input[name=day]")].map((c) => c.checked)).toEqual([false, false, false, false, true, false, false]);
    expect(document.querySelector("button[type=submit]")!.textContent).toBe("Save");
    field("#task-name").value = "Broken chords";
    field("#task-minutes").value = "7";
    await submit();
    expect(updated).toEqual([["b", { name: "Broken chords", minutes: 7, days: [4] }]]);
    expect(document.querySelector(".sheet")).toBeNull();
    expect(row("b")!.textContent).toContain("Broken chords");
    expect(row("b")!.textContent).toContain("7 min");
    expect(added).toEqual([]);
  });
  it("click, Enter and Space open the sheet", async () => {
    mountPage();
    await flush();
    const cancel = () => (document.querySelector("button.cancel") as HTMLButtonElement).click();
    edit("a").click();
    expect(document.querySelector(".sheet")!.getAttribute("aria-label")).toBe("Edit task");
    cancel();
    key(edit("a"), "Enter");
    expect(document.querySelector(".sheet")).not.toBeNull();
    cancel();
    key(edit("a"), " ");
    expect(document.querySelector(".sheet")).not.toBeNull();
    cancel();
    expect(updated).toEqual([]);
  });
  it("shows validation errors on edit and keeps the sheet open", async () => {
    mountPage();
    await flush();
    editAll("a");
    field("#task-name").value = " ";
    await submit();
    expect(err()).toBe("Name is required");
    field("#task-name").value = "X";
    field("#task-daily").checked = false;
    await submit();
    expect(err()).toBe("Choose Daily or at least one day");
    field("#task-daily").checked = true;
    addError = new Error("Minutes out of range");
    for (const m of ["0", "241"]) {
      field("#task-minutes").value = m;
      await submit();
      expect(err()).toBe("Minutes out of range");
    }
    expect(document.querySelector(".sheet")).not.toBeNull();
    expect(updated).toEqual([]);
  });
  it("Add creates a task and lists it; Add after an edit starts from defaults", async () => {
    mountPage();
    await flush();
    edit("b").click();
    field("#task-name").value = "Zed";
    await submit();
    addBtn().click();
    expect(document.querySelector(".sheet")!.getAttribute("aria-label")).toBe("Add task");
    expect(field("#task-name").value).toBe("");
    expect(field("#task-minutes").value).toBe("10");
    expect(field("#task-daily").checked).toBe(true);
    expect(document.querySelectorAll("input[name=day]:checked").length).toBe(0);
    expect(document.querySelector("button[type=submit]")!.textContent).toBe("Add");
    expect(document.querySelector("button.danger")).toBeNull();
    field("#task-name").value = "Long tones";
    field("#task-minutes").value = "12";
    await submit();
    expect(added).toEqual([{ name: "Long tones", minutes: 12, days: "daily" }]);
    expect(document.body.textContent).toContain("Long tones");
    expect(document.body.textContent).toContain("12 min");
  });
  it("delete removes the task and Undo restores the identical record", async () => {
    mountPage();
    await flush();
    editAll("a");
    await del();
    expect(deleted).toEqual(["a"]);
    expect(row("a")).toBeNull();
    expect(document.querySelector(".sheet")).toBeNull();
    expect(toastText()).toBe("Deleted Scales · Undo");
    expect(document.activeElement).toBe(addBtn());
    undoBtn()!.click();
    await flush();
    expect(restored).toEqual([{ id: "a", name: "Scales", minutes: 10, days: "daily", lastCompletedOn: null, createdAt: "2026-10-01T09:00:00+00:00" }]);
    expect(row("a")).not.toBeNull();
    expect(toastText()).toBe("");
  });
  it("delete toast expires after the undo window without restoring", async () => {
    mountPage();
    await flush();
    editAll("a");
    await del();
    expect(timers[timers.length - 1]!.ms).toBe(config.today.undoMs);
    timers[timers.length - 1]!.fn();
    expect(toastText()).toBe("");
    expect(undoBtn()).toBeNull();
    expect(restored).toEqual([]);
  });
  it("focus returns to the row after Escape/Save and to + after Delete", async () => {
    mountPage();
    await flush();
    edit("a").focus();
    edit("a").click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(edit("a"));
    editAll("a");
    await submit();
    expect(document.activeElement).toBe(edit("a"));
    editAll("a");
    await del();
    expect(document.activeElement).toBe(addBtn());
  });
  it("double-clicking Delete deletes once and disables the button", async () => {
    mountPage();
    await flush();
    editAll("a");
    const b = document.querySelector("button.danger") as HTMLButtonElement;
    b.click();
    b.click();
    expect(b.disabled).toBe(true);
    await flush();
    expect(deleteCalls).toBe(1);
  });
  it("keeps the Undo toast and drops the row when the reload after delete fails", async () => {
    const { env } = mountPage();
    await flush();
    const real = env.port.listTasks;
    let calls = 0;
    env.port.listTasks = async () => {
      calls++;
      if (calls > 0) throw new Error("reload failed");
      return real();
    };
    editAll("a");
    await del();
    await flush();
    expect(undoBtn()).not.toBeNull();
    expect(toastText()).toBe("Deleted Scales · Undo");
    expect(row("a")).toBeNull();
  });
  it("failed delete re-enables the button, allows retry and shows the error", async () => {
    deleteError = new Error("disk full");
    mountPage();
    await flush();
    editAll("a");
    const b = document.querySelector("button.danger") as HTMLButtonElement;
    await del();
    expect(b.disabled).toBe(false);
    expect(err()).toBe("disk full");
    expect(document.querySelector(".sheet")).not.toBeNull();
    deleteError = null;
    await del();
    expect(deleteCalls).toBe(1);
    expect(deleted).toEqual(["a"]);
  });
  it("deleting the running task stops the shared timer and releases the wake lock; Undo does not restart it", async () => {
    const timer = createSharedTimer(() => clock);
    timer.controller.start("a", 10 * MIN);
    mountPage(timer);
    await flush();
    editAll("a");
    await del();
    expect(timer.controller.snapshot().phase).toBe("idle");
    expect(wake).toEqual(["release"]);
    undoBtn()!.click();
    await flush();
    expect(row("a")).not.toBeNull();
    clock += 11 * MIN;
    expect(timer.controller.snapshot().phase).toBe("idle");
  });
  it("deleting a paused task stops the shared timer and releases the wake lock", async () => {
    const timer = createSharedTimer(() => clock);
    timer.controller.start("a", 10 * MIN);
    timer.controller.pause();
    mountPage(timer);
    await flush();
    editAll("a");
    await del();
    expect(timer.controller.snapshot()).toMatchObject({ phase: "idle", paused: false });
    expect(wake).toEqual(["release"]);
  });
  it("deleting another task leaves the running timer alone", async () => {
    const timer = createSharedTimer(() => clock);
    timer.controller.start("a", 10 * MIN);
    mountPage(timer);
    await flush();
    edit("b").click();
    await del();
    expect(timer.controller.snapshot().phase).toBe("running");
    expect(wake).toEqual([]);
  });
  it("dispose closes the sheet and cancels the toast timer", async () => {
    const { v } = mountPage();
    await flush();
    editAll("a");
    await del();
    const t = timers[timers.length - 1]!;
    edit("b").click();
    expect(document.querySelector(".sheet")).not.toBeNull();
    v.dispose();
    expect(document.querySelector(".sheet")).toBeNull();
    expect(t.cancelled).toBe(true);
  });
});

// ---- week editor: per-day edits ------------------------------------------

describe("week editor", () => {
  const inDay = (day: number, id: string) => document.querySelector(`section[data-day="${day}"] li[data-id="${id}"] .row-body`) as HTMLElement;
  const scope = () => document.querySelector("#task-scope") as HTMLInputElement;
  const setScope = (on: boolean) => {
    scope().checked = on;
    scope().dispatchEvent(new Event("change", { bubbles: true }));
  };
  const dayChecks = () => [...document.querySelectorAll<HTMLInputElement>("input[name=day]")].map((c) => c.checked);

  it("a section + opens Add with only that day checked, and several days can still be chosen", async () => {
    mountPage();
    await flush();
    (document.querySelector('section[data-day="2"] .add-btn') as HTMLElement).click();
    expect(document.querySelector(".sheet")!.getAttribute("aria-label")).toBe("Add task");
    expect(field("#task-daily").checked).toBe(false);
    expect(dayChecks()).toEqual([false, false, true, false, false, false, false]);
    field("#task-name").value = "Etude";
    document.querySelectorAll<HTMLInputElement>("input[name=day]")[4]!.checked = true;
    await submit();
    expect(added).toEqual([{ name: "Etude", minutes: config.today.defaultMinutes, days: [2, 4] }]);
  });
  it("the title + still adds with Daily", async () => {
    mountPage();
    await flush();
    (document.querySelector(".title-row .add-btn") as HTMLElement).click();
    expect(field("#task-daily").checked).toBe(true);
  });
  it("editing from a day defaults to '<Day> only'; Save splits the record", async () => {
    mountPage();
    await flush();
    inDay(1, "a").click();
    expect(scope().checked).toBe(false);
    expect(document.querySelector(".scope-switch")!.textContent).toContain("All 7 days");
    expect(document.querySelector(".scope-hint")!.textContent).toBe("Changes apply to Monday only");
    expect((document.querySelector(".chips") as HTMLElement).hidden).toBe(true);
    field("#task-name").value = "Scales Monday";
    field("#task-minutes").value = "30";
    await submit();
    expect(splits).toEqual([["a", 1, { name: "Scales Monday", minutes: 30, days: [1] }]]);
    expect(updated).toEqual([]);
    expect(added).toEqual([]);
    expect(tasks.find((t) => t.id === "a")!.days).toEqual([0, 2, 3, 4, 5, 6]);
    expect(document.querySelector('section[data-day="1"] h2')!.textContent).toBe("Monday · 2 tasks · 45 min");
    expect(document.querySelector('section[data-day="2"] h2')!.textContent).toBe("Tuesday · 1 task · 10 min");
  });
  it("'All N days' Save edits the original and creates nothing", async () => {
    mountPage();
    await flush();
    inDay(1, "a").click();
    setScope(true);
    expect((document.querySelector(".chips") as HTMLElement).hidden).toBe(false);
    expect(field("#task-daily").checked).toBe(true);
    field("#task-minutes").value = "12";
    await submit();
    expect(updated).toEqual([["a", { name: "Scales", minutes: 12, days: "daily" }]]);
    expect(splits).toEqual([]);
    expect(added).toEqual([]);
  });
  it("a failing split keeps the sheet open with the error", async () => {
    addError = new Error("disk full");
    mountPage();
    await flush();
    inDay(1, "a").click();
    await submit();
    expect(err()).toBe("disk full");
    expect(document.querySelector(".sheet")).not.toBeNull();
  });
  it("a single-day task has no switch; Save updates in place and its days never end empty", async () => {
    mountPage();
    await flush();
    inDay(4, "b").click();
    expect(document.querySelector(".scope-switch")!.hasAttribute("hidden")).toBe(true);
    expect((document.querySelector(".chips") as HTMLElement).hidden).toBe(false);
    expect(document.querySelector("button.danger")!.textContent).toBe("Delete");
    field("#task-name").value = "Arps";
    await submit();
    expect(updated).toEqual([["b", { name: "Arps", minutes: 5, days: [4] }]]);
    expect(splits).toEqual([]);
    inDay(4, "b").click();
    await del();
    expect(deleted).toEqual(["b"]);
    expect(removedDays).toEqual([]);
    expect(tasks.every((t) => t.days === "daily" || t.days.length > 0)).toBe(true);
  });
  it("Delete day-only removes just that day and Undo restores the snapshot; All deletes the record", async () => {
    mountPage();
    await flush();
    inDay(1, "a").click();
    expect(document.querySelector("button.danger")!.textContent).toBe("Remove Monday");
    await del();
    expect(removedDays).toEqual([["a", 1]]);
    expect(deleted).toEqual([]);
    expect(tasks.find((t) => t.id === "a")!.days).toEqual([0, 2, 3, 4, 5, 6]);
    expect(toastText()).toBe("Removed Scales from Monday · Undo");
    expect(document.activeElement).toBe(document.querySelector('section[data-day="1"] .add-btn'));
    undoBtn()!.click();
    await flush();
    expect(restored).toEqual([{ id: "a", name: "Scales", minutes: 10, days: "daily", lastCompletedOn: null, createdAt: "2026-10-01T09:00:00+00:00" }]);
    // All N days deletes the record.
    inDay(2, "a").click();
    setScope(true);
    expect(document.querySelector("button.danger")!.textContent).toBe("Delete");
    await del();
    expect(deleted).toEqual(["a"]);
  });
  it("a split on today's weekday stops a running timer, releases the wake lock and says so; another day leaves it", async () => {
    const timer = createSharedTimer(() => clock);
    timer.controller.start("a", 10 * MIN);
    mountPage(timer);
    await flush();
    inDay(1, "a").click();
    await submit();
    expect(timer.controller.snapshot().phase).toBe("running");
    expect(wake).toEqual([]);
    inDay(3, "a").click();
    await submit();
    expect(timer.controller.snapshot().phase).toBe("idle");
    expect(wake).toEqual(["release"]);
    expect(toastText()).toBe("Timer stopped");
  });
  it("a split on today's weekday stops a paused timer", async () => {
    const timer = createSharedTimer(() => clock);
    timer.controller.start("a", 10 * MIN);
    timer.controller.pause();
    mountPage(timer);
    await flush();
    inDay(3, "a").click();
    await submit();
    expect(timer.controller.snapshot()).toMatchObject({ phase: "idle", paused: false });
    expect(wake).toEqual(["release"]);
  });
  it("removing today's weekday stops the timer too", async () => {
    const timer = createSharedTimer(() => clock);
    timer.controller.start("a", 10 * MIN);
    mountPage(timer);
    await flush();
    inDay(3, "a").click();
    await del();
    expect(timer.controller.snapshot().phase).toBe("idle");
    expect(toastText()).toBe("Removed Scales from Wednesday, timer stopped · Undo");
  });
  it("after a split save, focus lands on an element still in the DOM", async () => {
    mountPage();
    await flush();
    inDay(1, "a").click();
    await submit();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement!.isConnected).toBe(true);
  });
});

// ---- through the shell: navigation and the timer -------------------------

const nav = async (hash: string) => {
  const p = new Promise<void>((r) => window.addEventListener("hashchange", () => r(), { once: true }));
  location.hash = hash;
  await p;
  await flush();
};
function mountApp() {
  const port = makePort();
  const timer = createSharedTimer(() => clock);
  const env = makeEnv(port, timer);
  const unsub = mountShell(document.body, { today: port, todayEnv: env });
  disposers.push(unsub);
  return { timer, env };
}
const actBtn = (id: string) => row(id)!.querySelector("button.act") as HTMLButtonElement;
const deckTime = (id: string) => document.querySelector(`.deck .time[data-id="${id}"]`)?.textContent;
const mainText = () => document.querySelector("main")!.textContent!;

describe("edit page in the app", () => {
  it("Edit on Today opens #/edit, which lists tasks Today hides; Back returns", async () => {
    mountApp();
    await flush();
    expect(row("c")).toBeNull(); // Mon-only on a Wednesday
    const p = new Promise<void>((r) => window.addEventListener("hashchange", () => r(), { once: true }));
    (document.querySelector("button.edit-toggle") as HTMLButtonElement).click();
    await p;
    await flush();
    expect(location.hash).toBe("#/edit");
    expect(document.querySelector("h1")?.textContent).toBe("Edit tasks");
    expect(row("c")!.querySelector(".days")!.textContent).toBe("Mon");
    expect(row("f")!.querySelector(".days")!.textContent).toBe("Fri");
    expect(row("a")!.querySelector(".days")!.textContent).toBe("Daily");
    (document.querySelector("a.back-link") as HTMLAnchorElement).click();
    await new Promise((r) => window.addEventListener("hashchange", r, { once: true }));
    await flush();
    expect(document.querySelector("h1")?.textContent).toBe("Today");
  });
  it("tab bar has exactly Today, Repertoire, Settings, also on #/edit", async () => {
    mountApp();
    const hrefs = () => [...document.querySelectorAll("nav a")].map((a) => a.getAttribute("href"));
    expect(hrefs()).toEqual(["#/today", "#/repertoire", "#/settings"]);
    await nav("#/edit");
    expect(hrefs()).toEqual(["#/today", "#/repertoire", "#/settings"]);
  });
  it("renaming on #/edit shows on Today after Back", async () => {
    mountApp();
    await nav("#/edit");
    editAll("a");
    field("#task-name").value = "Renamed scales";
    await submit();
    await nav("#/today");
    expect(mainText()).toContain("Renamed scales");
  });
  it("a running timer survives the round trip: same task, ticking again, away time counted", async () => {
    const { timer } = mountApp();
    await flush();
    actBtn("a").click();
    expect(everyCalls).toBe(1);
    await nav("#/edit");
    clock += 3 * MIN;
    await nav("#/today");
    const s = timer.controller.snapshot();
    expect(s.phase).toBe("running");
    expect(s.taskId).toBe("a");
    expect(s.remainingMs).toBe(7 * MIN);
    expect(everyCalls).toBe(2);
    expect(document.querySelector('.deck[data-state="task"]')).not.toBeNull();
    expect(row("a")).toBeNull(); // the running task lives in the deck
    expect(deckTime("a")).toBe("7:00");
    clock += MIN;
    tickFn!();
    expect(deckTime("a")).toBe("6:00");
  });
  it("editing minutes of the running task keeps it running with the original target", async () => {
    const { timer } = mountApp();
    await flush();
    actBtn("a").click();
    await nav("#/edit");
    editAll("a");
    field("#task-minutes").value = "2";
    await submit();
    await nav("#/today");
    expect(timer.controller.snapshot().phase).toBe("running");
    clock += 5 * MIN;
    tickFn!();
    expect(deckTime("a")).toBe("5:00");
  });
  it("the wake lock is re-acquired on return and a chime after return reaches the new view", async () => {
    mountApp();
    await flush();
    actBtn("a").click();
    expect(acquires).toBe(1);
    await nav("#/edit");
    expect(wake[wake.length - 1]).toBe("release");
    await nav("#/today");
    expect(acquires).toBe(2);
    clock += 10 * MIN + 100;
    tickFn!();
    expect(chimes).toBe(1);
  });
  it("overrun within grace chimes exactly once on return", async () => {
    mountApp();
    await flush();
    actBtn("a").click();
    await nav("#/edit");
    clock += 10 * MIN + config.today.chimeGraceMs - 1;
    await nav("#/today");
    expect(chimes).toBe(1);
    tickFn!();
    expect(chimes).toBe(1);
  });
  it("overrun beyond grace does not chime on return", async () => {
    mountApp();
    await flush();
    actBtn("a").click();
    await nav("#/edit");
    clock += 10 * MIN + config.today.chimeGraceMs + 1;
    await nav("#/today");
    tickFn!();
    expect(chimes).toBe(0);
  });
  it("deleting the running task on #/edit idles the timer and releases the wake lock via the env feedback", async () => {
    const { timer } = mountApp();
    await flush();
    actBtn("a").click();
    await nav("#/edit");
    const releases = () => wake.filter((w) => w === "release").length;
    const before = releases();
    editAll("a");
    await del();
    expect(timer.controller.snapshot().phase).toBe("idle");
    expect(releases()).toBe(before + 1);
    undoBtn()!.click();
    await flush();
    expect(row("a")).not.toBeNull();
    expect(timer.controller.snapshot().phase).toBe("idle");
    await nav("#/today");
    expect(document.querySelector('.deck[data-state="task"]')).toBeNull();
  });
  it("leaving with the sheet open leaves no sheet and no live toast timer", async () => {
    mountApp();
    await nav("#/edit");
    editAll("a");
    await del();
    const t = timers[timers.length - 1]!;
    edit("b").click();
    expect(document.querySelector(".sheet")).not.toBeNull();
    await nav("#/today");
    expect(document.querySelector(".sheet")).toBeNull();
    expect(t.cancelled).toBe(true);
  });
});
