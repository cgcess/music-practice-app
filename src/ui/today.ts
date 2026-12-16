import { config } from "../config";
import { todayLocal } from "../dates";
import { isDoneToday, isDueToday } from "../today/due";
import { dayProgress, type DayState } from "../today/progress";
import { formatDate, formatSummary, summarize } from "../today/summary";
import { TimerController, formatOvertime, formatRemaining, isActive } from "../today/timer";
import { applyUndo, prepareUndo, type Undo } from "../today/undo";
import { browserFeedbackEnv, createFeedback, type Feedback } from "./feedback";
import { h } from "./h";
import { browserMetronomeEnv, createMetronomePanel, type MetronomeEnv } from "./metronome";
import { icon } from "./icons";
import type { SongRating, SongSnapshot, TaskItem, TimerPrefs, TodayPort, TodaySong } from "./ports";
import { attachSwipe } from "./swipe";
import { createRateReveal } from "./rateReveal";
import { createTaskForm } from "./taskForm";

export interface TodayEnv {
  port: TodayPort;
  /** Wall clock in ms. */
  now: () => number;
  feedback: Feedback;
  /** Repeating callback; returns cancel. */
  every: (fn: () => void, ms: number) => () => void;
  /** One-shot callback; returns cancel. */
  after: (fn: () => void, ms: number) => () => void;
  onVisible: (fn: () => void) => () => void;
  /** Metronome audio/timer/visibility seam; defaults to the browser. */
  metronome?: MetronomeEnv;
  /** Timer that outlives this view (the shell rebuilds views on navigation); absent: the view makes its own. */
  timer?: SharedTimer;
}

/** A TimerController whose chime and overtime callbacks are rebound by whichever Today view is mounted. */
export interface SharedTimer {
  controller: TimerController;
  hooks: { onChime: (taskId: string) => void; overtime: () => boolean };
}

export function createSharedTimer(now: () => number): SharedTimer {
  const hooks: SharedTimer["hooks"] = { onChime: () => {}, overtime: () => config.timer.overtime };
  const controller = new TimerController({
    now,
    graceMs: config.today.chimeGraceMs,
    overtime: () => hooks.overtime(),
    onChime: (id) => hooks.onChime(id),
  });
  return { controller, hooks };
}

export function defaultTodayEnv(port: TodayPort): TodayEnv {
  const fenv = browserFeedbackEnv();
  return {
    port,
    now: () => Date.now(),
    feedback: createFeedback(fenv),
    every: (fn, ms) => {
      const id = setInterval(fn, ms);
      return () => clearInterval(id);
    },
    after: (fn, ms) => {
      const id = setTimeout(fn, ms);
      return () => clearTimeout(id);
    },
    onVisible: fenv.onVisible,
  };
}

export function todayView(env: TodayEnv): { el: HTMLElement; dispose: () => void } {
  let tasks: TaskItem[] = [];
  let prefs: TimerPrefs = { sound: config.timer.sound, vibrate: config.timer.vibrate, overtime: config.timer.overtime };
  let undo: Undo | null = null;
  let cancelToast: (() => void) | null = null;
  let cancelTick: (() => void) | null = null;
  let disposed = false;
  let songs: TodaySong[] = [];
  let songsPerDay = 0;
  /** Rating labels live in memory only; after a reload a rated row reads "Rated". */
  const songRatings = new Map<string, SongRating>();
  const reveal = createRateReveal(() => renderSongs());
  let tasksLoaded = false;
  let songsLoaded = false;
  let prevState: DayState | null = null;
  let prevLoaded = false;
  /** The task shown in the deck (the running one), or null. */
  let deckTask: TaskItem | null = null;

  const shared = env.timer ?? createSharedTimer(env.now);
  const timer = shared.controller;
  shared.hooks.overtime = () => prefs.overtime;
  shared.hooks.onChime = () => env.feedback.chime(prefs);

  const reduceMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const entering = new Set<string>();
  let doneOpen = true;

  const todoList = h("ul", { class: "task-list" });
  const doneList = h("ul", { class: "task-list" });
  const toast = h("div", { class: "toast", role: "status" });
  const dateEl = h("p", { class: "date" });
  const summaryEl = h("p", { class: "summary" });
  const dayLine = h("div", { class: "day-line", "aria-hidden": "true" }, h("div", { class: "ln" }, h("i")), h("span", { class: "barline" }));
  const addBtn = h("button", { type: "button", class: "add-btn", "aria-label": "Add task", onClick: () => form.open() }, icon("plus"));
  const editToggle = h("button", { type: "button", class: "edit-toggle", onClick: () => {
    location.hash = "#/edit";
  } }, "Edit");
  const metronome = createMetronomePanel({ port: env.port, env: env.metronome ?? browserMetronomeEnv(), layout: "strip", onChange: () => renderDeck() });

  // Practice deck: the running task's countdown above the metronome; folds to the metronome strip when idle.
  const deckName = h("p", { class: "deck-task" });
  const deckTime = h("span", { class: "time t" });
  const deckOf = h("span", { class: "of" });
  const deckFill = h("i");
  const pauseBtn = h("button", { type: "button", class: "pause", onClick: () => togglePause() });
  const finishBtn = h("button", { type: "button", class: "act finish", onClick: () => deckTask && void finish(deckTask) }, "Finish");
  const taskPart = h(
    "div",
    { class: "tpart" },
    deckName,
    h("p", { class: "countdown" }, deckTime, deckOf),
    h("div", { class: "deck-prog", "aria-hidden": "true" }, deckFill),
    h("div", { class: "tctl" }, pauseBtn, finishBtn),
  );
  taskPart.hidden = true;
  const deck = h("section", { class: "deck", "data-state": "idle", "aria-label": "Practice deck" }, taskPart, metronome.el);

  const todoEmpty = h("div", { class: "empty-note" });
  const emptyDue = h("div", { class: "empty-note" }, "No tasks due today. Tap + to add one.");
  const todoGroup = h("section", { class: "group todo", "data-group": "upnext" }, h("h2", { class: "group-title" }, "Up next"), todoEmpty, todoList);
  const doneToggle = h("button", { type: "button", class: "group-toggle", "aria-expanded": "true", onClick: () => toggleDone() });
  const doneGroup = h("section", { class: "group done-group", "data-group": "done" }, h("h2", { class: "group-title" }, doneToggle), doneList);
  const songList = h("ul", { class: "song-list" });
  const songEmpty = h("div", { class: "empty-note" }, "Nothing to play today");
  const songDone = h("p", { class: "songs-done" }, "All done for today");
  const songSection = h("section", { class: "group songs", "data-group": "songs" }, h("h2", { class: "group-title" }, "Songs"), songDone, songEmpty, songList);
  songSection.hidden = true;
  const el = h(
    "section",
    { class: "today state-rest" },
    h("header", { class: "large-header" }, dateEl, h("div", { class: "title-row" }, h("h1", { class: "large-title" }, "Today"), editToggle, addBtn), summaryEl, dayLine),
    deck,
    emptyDue,
    todoGroup,
    songSection,
    doneGroup,
    toast,
  );
  el.style.setProperty("--move-ms", `${config.today.moveMs}ms`);
  const detach: (() => void)[] = [];

  let rowDetach: (() => void)[] = [];

  const toggleDone = () => {
    doneOpen = !doneOpen;
    render();
  };

  const isRunning = (id: string) => {
    const s = timer.snapshot();
    return s.taskId === id && isActive(s);
  };

  const overtimeNow = () => {
    const sn = timer.snapshot();
    return !sn.paused && (sn.phase === "overtime" || sn.phase === "timesup");
  };

  /** Big countdown text and its caption for the deck. */
  const deckTexts = (t: TaskItem): { t: string; of: string } => {
    const s = timer.snapshot();
    const pre = s.paused ? "Paused \u00b7 " : "";
    const total = formatRemaining(t.minutes * 60000);
    if (s.phase === "overtime") return { t: formatOvertime(s.overtimeMs), of: `${pre}over ${total}` };
    if (s.phase === "timesup") return { t: "0:00", of: `${pre}time is up` };
    return { t: formatRemaining(s.remainingMs), of: `${pre}left of ${total}` };
  };

  const renderDeckTime = () => {
    const t = deckTask;
    if (!t) return;
    const s = timer.snapshot();
    const texts = deckTexts(t);
    deckTime.textContent = texts.t;
    deckTime.dataset.len = String(texts.t.length);
    deckTime.style.setProperty("--chars", String(texts.t.length));
    deckOf.textContent = texts.of;
    const total = t.minutes * 60000;
    const frac = s.phase === "running" ? 1 - s.remainingMs / total : 1;
    deckFill.style.width = `${Math.round(Math.min(1, Math.max(0, frac)) * 100)}%`;
    deck.classList.toggle("overtime", overtimeNow());
  };

  /** Chooses the deck state (task, metronome only, idle) from the timer and the metronome. */
  const renderDeck = () => {
    if (disposed) return;
    const s = timer.snapshot();
    deckTask = isActive(s) ? (tasks.find((t) => t.id === s.taskId) ?? null) : null;
    const state = deckTask ? "task" : metronome.playing() ? "metronome" : "idle";
    deck.dataset.state = state;
    taskPart.hidden = !deckTask;
    metronome.setLayout(state === "idle" ? "strip" : "deck");
    if (deckTask) {
      const paused = s.paused;
      deckTime.dataset.id = deckTask.id;
      deckName.textContent = deckTask.name;
      pauseBtn.dataset.pause = deckTask.id;
      pauseBtn.setAttribute("aria-label", (paused ? "Resume " : "Pause ") + deckTask.name);
      pauseBtn.textContent = paused ? "Resume" : "Pause";
      finishBtn.dataset.act = deckTask.id;
      finishBtn.setAttribute("aria-label", "Finish " + deckTask.name);
      deck.classList.toggle("paused", paused);
      renderDeckTime();
    } else {
      deck.classList.remove("paused", "overtime");
      for (const b of [pauseBtn, finishBtn]) {
        delete b.dataset.pause;
        delete b.dataset.act;
      }
      delete deckTime.dataset.id;
    }
  };

  const updateTimes = () => {
    timer.tick();
    renderDeckTime();
  };

  const startTick = () => {
    if (!cancelTick) cancelTick = env.every(updateTimes, config.today.tickMs);
  };
  const stopTick = () => {
    cancelTick?.();
    cancelTick = null;
  };

  const act = (task: TaskItem) => {
    if (isRunning(task.id)) void finish(task);
    else if (!isDoneToday(task, todayLocal(new Date(env.now())))) start(task);
  };

  const togglePause = () => {
    if (timer.snapshot().paused) {
      timer.resume();
      startTick();
      env.feedback.acquireWakeLock();
    } else {
      timer.pause();
      stopTick();
      env.feedback.releaseWakeLock();
    }
    renderDeck();
  };

  const start = (task: TaskItem) => {
    timer.start(task.id, task.minutes * 60000);
    env.feedback.prime();
    env.feedback.acquireWakeLock();
    startTick();
    render();
  };

  const finish = async (task: TaskItem) => {
    timer.done();
    stopTick();
    env.feedback.releaseWakeLock();
    const prev = task.lastCompletedOn;
    const date = todayLocal(new Date(env.now()));
    try {
      await env.port.setCompleted(task.id, date);
    } catch (e) {
      if (disposed) return;
      showToast(e instanceof Error ? e.message : "Could not save");
      render();
      return;
    }
    task.lastCompletedOn = date;
    if (disposed) return;
    if (!reduceMotion()) entering.add(task.id);
    undo = prepareUndo(task.id, prev, env.now());
    showToast("Done", () => void doUndo());
    render();
  };

  const hideToast = () => {
    cancelToast?.();
    cancelToast = null;
    undo = null;
    const text = toast.textContent ?? "";
    toast.classList.remove("show");
    toast.replaceChildren();
    if (text && !reduceMotion()) {
      // The live toast empties at once (it is `display: none` when empty); a text-only clone plays the slide-out.
      const ghost = h("div", { class: "toast-leaving", "aria-hidden": "true", inert: true }, text);
      const remove = () => ghost.remove();
      ghost.addEventListener("animationend", remove);
      setTimeout(remove, config.today.toastLeaveMs);
      el.appendChild(ghost);
    }
  };

  /** One toast element: a new toast replaces the previous one (and its Undo). */
  const showToast = (msg: string, onUndo?: () => void) => {
    cancelToast?.();
    const kids = [h("span", null, onUndo ? `${msg} · ` : msg)];
    if (onUndo) kids.push(h("button", { type: "button", class: "undo", onClick: onUndo }, "Undo"));
    toast.replaceChildren(...kids);
    toast.classList.add("show");
    cancelToast = env.after(hideToast, config.today.undoMs);
  };

  const doUndo = async () => {
    const u = undo;
    if (!u) return;
    const res = applyUndo(u, env.now(), config.today.undoMs);
    hideToast();
    if (!res) return;
    await env.port.setCompleted(u.taskId, res.value);
    const t = tasks.find((x) => x.id === u.taskId);
    if (t) t.lastCompletedOn = res.value;
    if (t && !reduceMotion()) entering.add(t.id);
    if (!disposed) render();
  };

  const makeRow = (t: TaskItem, today: string): HTMLElement => {
    const done = isDoneToday(t, today);
    const cls = "task" + (done ? " done" : "") + (entering.has(t.id) ? " entering" : "");
    const bg = h("div", { class: "swipe-bg start", "aria-hidden": "true" }, icon("play"));
    const body = h(
      "div",
      { class: "row-body" },
      h("span", { class: "rtext" }, h("span", { class: "name" }, t.name), h("span", { class: "mins" }, `${t.minutes} min`)),
      done
        ? h("span", { class: "status" }, "\u2713 done")
        : h(
            "button",
            {
              type: "button",
              class: "act",
              "data-act": t.id,
              "aria-label": "Start " + t.name,
              onClick: () => act(t),
            },
            icon("play"),
          ),
    );
    const li = h("li", { class: cls, "data-id": t.id }, done ? null : bg, body);
    if (!done) {
      rowDetach.push(
        attachSwipe(li, () => act(t), {
          onMove: (dx) => {
            li.classList.add("dragging");
            if (dx > 0) body.style.transform = `translateX(${dx}px)`;
            else body.style.removeProperty("transform");
            li.style.setProperty("--reveal", String(Math.min(1, dx / config.today.swipeMinPx)));
          },
          onEnd: () => {
            li.classList.remove("dragging");
            body.style.removeProperty("transform");
            li.style.removeProperty("--reveal");
          },
        }),
      );
    }
    return li;
  };

  const render = () => {
    if (disposed) return;
    const activeEl = (document.activeElement as HTMLElement | null)?.dataset;
    const focusSel = activeEl?.act ? `[data-act="${activeEl.act}"]` : activeEl?.pause ? `[data-pause="${activeEl.pause}"]` : "";
    const now = new Date(env.now());
    const today = todayLocal(now);
    for (const d of rowDetach) d();
    rowDetach = [];
    renderDeck();
    const due = tasks.filter((t) => isDueToday(t, now));
    const todo = due.filter((t) => !isDoneToday(t, today));
    const done = due.filter((t) => isDoneToday(t, today));
    // The running task lives in the deck, not in the list.
    const upNext = todo.filter((t) => t.id !== deckTask?.id);
    dateEl.textContent = formatDate(now);
    todoList.replaceChildren(...upNext.map((t) => makeRow(t, today)));
    doneList.replaceChildren(...done.map((t) => makeRow(t, today)));
    entering.clear();
    todoGroup.hidden = due.length === 0 || (upNext.length === 0 && deckTask !== null);
    todoList.hidden = upNext.length === 0;
    todoEmpty.hidden = upNext.length > 0;
    todoEmpty.textContent = "All done for today";
    doneGroup.hidden = done.length === 0;
    doneList.hidden = !doneOpen;
    doneToggle.setAttribute("aria-expanded", String(doneOpen));
    doneToggle.replaceChildren(`Done (${done.length})`, icon("chevron"));
    emptyDue.hidden = due.length > 0;
    if (focusSel) el.querySelector<HTMLElement>(focusSel)?.focus();
    renderSongs();
  };

  /** Day line, state classes and summary, all derived from the same data as the lists (so a reload is correct). */
  const renderHeader = () => {
    const now = new Date(env.now());
    const today = todayLocal(now);
    const loaded = songsLoaded && tasksLoaded;
    const prog = dayProgress({ tasks, songs, songsPerDay, songsLoaded: loaded, now, today });
    el.style.setProperty("--p", String(prog.state === "done" ? 1 : prog.fraction));
    el.classList.toggle("state-rest", prog.state === "rest");
    el.classList.toggle("state-partial", prog.state === "partial");
    el.classList.toggle("state-daydone", prog.state === "done");
    // The Day done moment plays only when the day completes while this view is open, never on a plain load.
    el.classList.toggle("play-done", prog.state === "done" && prevState !== null && prevState !== "done" && prevLoaded);
    prevState = prog.state;
    prevLoaded = loaded;
    const sum = summarize(
      tasks.filter((t) => isDueToday(t, now)),
      today,
    );
    if (prog.state === "done") {
      summaryEl.textContent = "Day done";
    } else {
      const text = formatSummary(sum);
      if (sum.due > 0) {
        const n = String(sum.done);
        summaryEl.replaceChildren(h("span", { class: "n" }, n), text.slice(n.length));
      } else {
        summaryEl.textContent = text;
      }
    }
  };

  const makeSongRow = (s: TodaySong): HTMLElement => {
    const interactive = !s.ratedToday;
    const open = interactive && reveal.openId() === s.id;
    const label = songRatings.get(s.id) ?? "Rated";
    const cls = "song" + (s.ratedToday ? " rated" : "") + (open ? " open" : "");
    const toggle = () => reveal.set(reveal.openId() === s.id ? null : s.id);
    const bodyAttrs = interactive
      ? {
          class: "row-body",
          role: "button",
          tabindex: "0",
          "aria-expanded": String(open),
          "data-song-body": s.id,
          onClick: toggle,
          onKeydown: (ev: Event) => {
            const e = ev as KeyboardEvent;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              toggle();
            }
          },
        }
      : s.ratedToday
        ? { class: "row-body", role: "button", "aria-disabled": "true" }
        : { class: "row-body" };
    const body = h("div", bodyAttrs, h("span", { class: "name" }, s.title), s.ratedToday ? h("span", { class: "status" }, label) : null);
    if (!interactive) return h("li", { class: cls, "data-song": s.id }, body);
    const actions = reveal.actions(s.id, s.title, (r) => void rateSongRow(s.id, r));
    const li = h("li", { class: cls, "data-song": s.id }, actions, body);
    reveal.bind(li, s.id);
    return li;
  };

  const renderSongs = () => {
    if (disposed) return;
    const focusId = (document.activeElement as HTMLElement | null)?.dataset?.songBody;
    reveal.unbind();
    songSection.hidden = songsPerDay <= 0 && !songs.some((x) => x.ratedToday);
    songEmpty.hidden = songs.length > 0;
    songDone.hidden = !(songs.length > 0 && songs.every((x) => x.ratedToday));
    songList.hidden = songs.length === 0;
    songList.replaceChildren(...songs.map(makeSongRow));
    renderHeader();
    if (focusId) el.querySelector<HTMLElement>(`[data-song-body="${focusId}"]`)?.focus();
  };

  const loadSongs = async () => {
    try {
      const r = await env.port.listTodaySongs();
      songs = r.songs;
      songsPerDay = r.songsPerDay;
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not load songs");
    } finally {
      songsLoaded = true;
    }
    renderSongs();
  };

  const rateSongRow = async (id: string, rating: SongRating) => {
    const s = songs.find((x) => x.id === id);
    if (!s || s.ratedToday) return;
    const hadRateFocus = !!(document.activeElement as HTMLElement | null)?.closest?.(".rate");
    let snap: SongSnapshot;
    try {
      snap = await env.port.rateTodaySong(id, rating);
    } catch (e) {
      reveal.clear();
      showToast(e instanceof Error ? e.message : "Could not save rating");
      await loadSongs();
      return;
    }
    songRatings.set(id, rating);
    s.ratedToday = true;
    reveal.clear();
    // One toast: this replaces a pending task toast (and its Undo button).
    showToast(`Rated ${s.title} ${rating}`, () => void undoRating(id, snap));
    renderSongs();
    // The focused rate button was just replaced; keep keyboard users in place by moving to Undo.
    if (hadRateFocus) el.querySelector<HTMLElement>(".toast .undo")?.focus();
  };

  const undoRating = async (id: string, snap: SongSnapshot) => {
    hideToast();
    try {
      await env.port.restoreTodaySong(snap);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not restore");
      return;
    }
    songRatings.delete(id);
    const s = songs.find((x) => x.id === id);
    if (s) s.ratedToday = false;
    renderSongs();
  };

  let resumed = false;
  const load = async () => {
    try {
      [tasks, prefs] = await Promise.all([env.port.listTasks(), env.port.getTimerPrefs()]);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not load tasks");
    } finally {
      tasksLoaded = true;
    }
    // Chime (within grace) only once the user's sound/vibrate prefs are known.
    if (resumed && !disposed) timer.tick();
    render();
  };

  const reloadTasks = async () => {
    tasks = await env.port.listTasks();
    render();
  };
  // Today only adds; editing, deleting and Undo live on the edit page.
  const form = createTaskForm({ port: env.port, onChanged: reloadTasks });

  detach.push(env.onVisible(updateTimes));
  // Back from the edit page with a timer still running: resume ticking and the wake lock; a due chime fires only within grace.
  if (["running", "overtime", "timesup"].includes(timer.snapshot().phase)) {
    if (!timer.snapshot().paused) {
      startTick();
      env.feedback.acquireWakeLock();
    }
    resumed = true;
  }
  detach.push(() => reveal.dispose());
  void load();
  void loadSongs();

  return {
    el,
    dispose() {
      disposed = true;
      metronome.dispose();
      form.dispose();
      stopTick();
      cancelToast?.();
      for (const d of detach) d();
      for (const d of rowDetach) d();
      env.feedback.releaseWakeLock();
      env.feedback.dispose();
    },
  };
}
