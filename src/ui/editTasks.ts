import { config } from "../config";
import { h } from "./h";
import { icon } from "./icons";
import { isActive } from "../today/timer";
import { browserFeedbackEnv, createFeedback, type Feedback } from "./feedback";
import type { TaskItem, TodayPort } from "./ports";
import { DAY_FULL, createTaskForm, formatDays } from "./taskForm";
import { dayOfWeek, todayLocal } from "../dates";
import type { SharedTimer } from "./today";

export interface EditTasksEnv {
  port: TodayPort;
  /** The timer shared with Today; deleting the running task stops it. */
  timer?: SharedTimer;
  /** Used only to release the wake lock when the running task is deleted; absent: made on demand. */
  feedback?: Feedback;
  /** One-shot callback; returns cancel. Defaults to setTimeout. */
  after?: (fn: () => void, ms: number) => () => void;
  /** Clock in ms; defaults to Date.now. Decides which day is "today". */
  now?: () => number;
}

/** Display order: Monday first; stored weekday numbers stay 0=Sunday. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const LETTER = ["S", "M", "T", "W", "T", "F", "S"];
const runsOn = (t: TaskItem, day: number) => t.days === "daily" || t.days.includes(day);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** `#/edit`: the whole week in one scroll, a sticky strip of per-day totals, and a section per day. */
export function editTasksView(env: EditTasksEnv): { el: HTMLElement; dispose: () => void } {
  let tasks: TaskItem[] = [];
  let disposed = false;
  let scrolled = false;
  let stoppedNote = false;
  let cancelToast: (() => void) | null = null;
  let ownFeedback: Feedback | null = null;
  const after =
    env.after ??
    ((fn: () => void, ms: number) => {
      const id = setTimeout(fn, ms);
      return () => clearTimeout(id);
    });
  const now = env.now ?? Date.now;
  const todayDow = () => dayOfWeek(todayLocal(new Date(now())));

  const empty = h("div", { class: "empty-note" }, "No tasks yet. Tap + to add one.");
  const toast = h("div", { class: "toast", role: "status" });
  const addBtn = h("button", { type: "button", class: "add-btn", "aria-label": "Add task", onClick: () => form.open() }, icon("plus"));
  const back = h("a", { class: "back-link", href: "#/today", "aria-label": "Back to Today" }, "Today");

  const stripBtns = new Map<number, HTMLElement>();
  const heads = new Map<number, HTMLElement>();
  const lists = new Map<number, HTMLElement>();
  const notes = new Map<number, HTMLElement>();
  const sectionAdds = new Map<number, HTMLElement>();
  const sections = new Map<number, HTMLElement>();
  const jump = (day: number) => sections.get(day)?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  for (const day of WEEK) {
    const tot = h("span", { class: "tot" });
    stripBtns.set(day, h("button", { type: "button", "data-day": day, onClick: () => jump(day) }, h("span", { class: "dl" }, LETTER[day]!), tot));
    const title = h("h2", null);
    heads.set(day, title);
    const add = h("button", { type: "button", class: "add-btn", "aria-label": `Add task on ${DAY_FULL[day]}`, onClick: () => form.open(undefined, { day }) }, icon("plus"));
    sectionAdds.set(day, add);
    const list = h("ul", { class: "task-list" });
    lists.set(day, list);
    const note = h("p", { class: "day-empty" }, "Nothing planned.");
    notes.set(day, note);
    sections.set(day, h("section", { class: "day-section", "data-day": day, "aria-label": DAY_FULL[day] }, h("div", { class: "day-head" }, title, add), note, list));
  }
  const strip = h("nav", { class: "week-strip", "aria-label": "Week" }, WEEK.map((d) => stripBtns.get(d)!));
  const el = h(
    "section",
    { class: "edit-page" },
    h("header", { class: "large-header" }, back, h("div", { class: "title-row" }, h("h1", { class: "large-title" }, "Edit tasks"), addBtn)),
    strip,
    empty,
    WEEK.map((d) => sections.get(d)!),
    toast,
  );

  const hideToast = () => {
    cancelToast?.();
    cancelToast = null;
    toast.classList.remove("show");
    toast.replaceChildren();
  };
  const showToast = (msg: string, onUndo?: () => void) => {
    cancelToast?.();
    const kids = [h("span", null, onUndo ? `${msg} · ` : msg)];
    if (onUndo) kids.push(h("button", { type: "button", class: "undo", onClick: onUndo }, "Undo"));
    toast.replaceChildren(...kids);
    toast.classList.add("show");
    cancelToast = after(hideToast, config.today.undoMs);
  };

  const rowFor = (id: string, day: number) => el.querySelector<HTMLElement>(`li[data-id="${id}"][data-day="${day}"] [data-edit]`);
  const makeRow = (t: TaskItem, day: number): HTMLElement => {
    const open = () => form.open(t, { day });
    return h(
      "li",
      { class: "task", "data-id": t.id, "data-day": day },
      h(
        "div",
        {
          class: "row-body",
          role: "button",
          tabindex: "0",
          "aria-label": `Edit ${t.name}`,
          "data-edit": t.id,
          onClick: open,
          onKeydown: (ev: Event) => {
            const e = ev as KeyboardEvent;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              open();
            }
          },
        },
        h("span", { class: "name" }, t.name),
        h("span", { class: "mins" }, `${t.minutes} min`),
        h("span", { class: "days" }, formatDays(t.days)),
        h("span", { class: "chev" }, icon("chevron")),
      ),
    );
  };
  const render = () => {
    if (disposed) return;
    const today = todayDow();
    for (const day of WEEK) {
      const rows = tasks.filter((t) => runsOn(t, day)).sort((a, b) => a.name.localeCompare(b.name));
      const total = rows.reduce((sum, t) => sum + t.minutes, 0);
      lists.get(day)!.replaceChildren(...rows.map((t) => makeRow(t, day)));
      lists.get(day)!.hidden = rows.length === 0;
      notes.get(day)!.hidden = rows.length > 0;
      heads.get(day)!.textContent = `${DAY_FULL[day]} · ${plural(rows.length, "task")} · ${total} min`;
      const btn = stripBtns.get(day)!;
      btn.querySelector(".tot")!.textContent = String(total);
      btn.setAttribute("aria-label", `${DAY_FULL[day]}, ${total} min`);
      if (day === today) btn.setAttribute("aria-current", "date");
      else btn.removeAttribute("aria-current");
    }
    empty.hidden = tasks.length > 0;
  };
  /** Returns false when the load failed; `quiet` skips the error toast. */
  const reload = async (quiet = false): Promise<boolean> => {
    let ok = true;
    try {
      tasks = await env.port.listTasks();
    } catch (e) {
      ok = false;
      if (!quiet) showToast(e instanceof Error ? e.message : "Could not load tasks");
    }
    render();
    if (ok && !scrolled) {
      scrolled = true;
      jump(todayDow());
    }
    return ok;
  };

  const releaseWakeLock = () => {
    const fb = env.feedback ?? (ownFeedback ??= createFeedback(browserFeedbackEnv()));
    fb.releaseWakeLock();
  };

  const form = createTaskForm({
    port: env.port,
    onChanged: async () => void (await reload()),
    onDeleting: (task) => {
      const s = env.timer?.controller.snapshot();
      if (s && s.taskId === task.id && isActive(s)) {
        env.timer!.controller.stop();
        releaseWakeLock();
      }
    },
    onSplit: (task, day) => {
      const s = env.timer?.controller.snapshot();
      if (day !== todayDow() || !s || s.taskId !== task.id || !isActive(s)) return;
      env.timer!.controller.stop();
      releaseWakeLock();
      stoppedNote = true;
      showToast("Timer stopped");
    },
    onDeleted: async (snap, day) => {
      const ok = await reload(true);
      if (!ok) {
        tasks = tasks.filter((t) => t.id !== snap.id);
        render();
      }
      const what = day === undefined ? `Deleted ${snap.name}` : `Removed ${snap.name} from ${DAY_FULL[day]}`;
      showToast(stoppedNote ? `${what}, timer stopped` : what, () => {
        hideToast();
        void form.restore(snap);
      });
      stoppedNote = false;
      (day === undefined ? addBtn : sectionAdds.get(day)!).focus();
    },
    returnFocus: (task, ctx) => {
      stoppedNote = false;
      if (!ctx) return addBtn.focus();
      // After a day-only split the original row may be gone from that section; fall back to its + (still in the DOM).
      ((task ? rowFor(task.id, ctx.day) : null) ?? sectionAdds.get(ctx.day))?.focus();
    },
    onError: (m) => showToast(m),
  });

  void reload();

  return {
    el,
    dispose() {
      disposed = true;
      form.dispose();
      cancelToast?.();
      cancelToast = null;
      ownFeedback?.dispose();
    },
  };
}
