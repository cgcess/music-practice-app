import { config } from "../config";
import { h } from "./h";
import type { IconName } from "./icons";
import { isActive } from "../today/timer";
import { browserFeedbackEnv, createFeedback } from "./feedback";
import type { BackupPort, RepertoirePort, TodayPort } from "./ports";
import type { Route } from "./router";
import { repertoireView } from "./repertoire";
import { editTasksView } from "./editTasks";
import { browserSettingsEnv, settingsView } from "./settings";
import { createSharedTimer, defaultTodayEnv, todayView, type TodayEnv } from "./today";

export interface ViewResult {
  el: HTMLElement;
  /** Called by the shell before the view is replaced (clear timers, release locks). */
  dispose?: () => void;
}
export type View = (params: Record<string, string>) => ViewResult;

export interface ViewDeps {
  today: TodayPort;
  repertoire?: RepertoirePort;
  backup?: BackupPort;
  /** Test seam: full Today environment (clock, timers, feedback). */
  todayEnv?: TodayEnv;
}

const emptyPort: TodayPort = {
  listTasks: async () => [],
  addTask: async () => {},
  updateTask: async () => {},
  deleteTask: async (id) => ({ id, name: "", minutes: 1, days: "daily", lastCompletedOn: null, createdAt: "" }),
  restoreTask: async () => {},
  splitTask: async () => {},
  removeDay: async (id) => ({ id, name: "", minutes: 1, days: "daily", lastCompletedOn: null, createdAt: "" }),
  setCompleted: async () => {},
  getTimerPrefs: async () => ({ sound: true, vibrate: true, overtime: true }),
  getTempo: async () => config.metronome.defaultBpm,
  setTempo: async () => {},
  getPattern: async () => ({ beats: config.metronome.defaultBeats, pattern: Array(config.metronome.defaultBeats).fill(true) }),
  setPattern: async () => {},
  listTodaySongs: async () => ({ songsPerDay: config.songsPerDay, songs: [] }),
  rateTodaySong: async (id) => ({ id, title: "", ease: 2.5, stability: 2, lastReviewed: null, extraOn: null, pickedOn: null, createdAt: "" }),
  restoreTodaySong: async () => {},
};

const emptyRepertoire: RepertoirePort = {
  listSongs: async () => [],
  getSongsPerDay: async () => config.songsPerDay,
  setSongsPerDay: async () => {},
  addSong: async () => {},
  addSongs: async () => ({ added: 0, skipped: 0 }),
  renameSong: async () => {},
  deleteSong: async () => {
    throw new Error("No repertoire port");
  },
  restoreSong: async () => {},
  rateSong: async () => {
    throw new Error("No repertoire port");
  },
  restoreRatedSong: async () => {},
  repertoireStrength: async () => ({ well: 0, okay: 0, poorly: 0, fresh: 0 }),
};

const emptyBackup: BackupPort = {
  prepareExport: async () => ({ fileName: "music-practice-backup.json", text: "{}", tasks: 0, songs: 0 }),
  inspect: async () => ({ tasks: 0, songs: 0, hasSettings: false }),
  current: async () => ({ tasks: 0, songs: 0 }),
  importBackup: async () => {
    throw new Error("No backup port");
  },
  resetRepertoire: async () => {
    throw new Error("No backup port");
  },
};

const titled = (title: string, body: string): HTMLElement =>
  h(
    "section",
    { class: "view" },
    h("header", { class: "large-header" }, h("h1", { class: "large-title" }, title)),
    h("div", { class: "empty-note" }, body),
  );

/** `tab: false` routes are reachable by link only and get no tab bar entry. */
export type AppRoute = Route<View> & { label: string; icon: IconName; tab?: boolean };

export function buildRoutes(deps: ViewDeps): AppRoute[] {
  // One timer for the whole session: the shell rebuilds views on navigation, so Today cannot own it.
  const timer = deps.todayEnv?.timer ?? createSharedTimer(deps.todayEnv?.now ?? (() => Date.now()));
  /** All data was replaced: a running or paused timer refers to a task that may be gone, so stop it. */
  const onImported = () => {
    if (!isActive(timer.controller.snapshot())) return;
    timer.controller.stop();
    // No injected env: this instance holds no sentinel; Today's dispose releases the real lock.
    const fb = deps.todayEnv?.feedback ?? createFeedback(browserFeedbackEnv());
    fb.releaseWakeLock();
    if (!deps.todayEnv?.feedback) fb.dispose();
  };
  return [
    { path: "/today", label: "Today", icon: "today", view: () => todayView({ ...(deps.todayEnv ?? defaultTodayEnv(deps.today)), timer }) },
    {
      path: "/edit",
      label: "Edit tasks",
      icon: "today",
      tab: false,
      view: () => editTasksView({ port: deps.today, timer, feedback: deps.todayEnv?.feedback, after: deps.todayEnv?.after, now: deps.todayEnv?.now }),
    },
    { path: "/repertoire", label: "Repertoire", icon: "repertoire", view: () => repertoireView(deps.repertoire ?? emptyRepertoire) },
    { path: "/settings", label: "Settings", icon: "settings", view: () => settingsView(deps.backup ?? emptyBackup, { ...browserSettingsEnv(), onImported }) },
  ];
}

export const defaultDeps: ViewDeps = { today: emptyPort, repertoire: emptyRepertoire };
export const routes = buildRoutes(defaultDeps);

export const defaultPath = "/today";

export const notFound: View = () => ({ el: titled("Not found", "That page does not exist.") });
