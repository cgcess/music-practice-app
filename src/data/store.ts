import { migrate } from "./migrate";
import { addExtraOn } from "./migrations/v2-to-v3";
import { addBeatPattern } from "./migrations/v3-to-v4";
import { v4ToV5Song } from "./migrations/v4-to-v5";
import {
  schemaVersion,
  validateSettings,
  validateSong,
  validateTask,
  ValidationError,
  type Settings,
  type Song,
  type Task,
} from "./schema";


export const DEFAULT_DB = "music-practice";
const SETTINGS_KEY = "settings";
/** IndexedDB version; independent of schemaVersion. 1 = shipped stores, 2 = songs gain extraOn, 3 = settings gain the beat pattern, 4 = songs trade intervalDays/dueDate for stability and gain pickedOn. */
const IDB_VERSION = 4;

export interface BackupData {
  tasks: Task[];
  songs: Song[];
  settings: Settings | null;
}
export interface Backup {
  app: "music-practice";
  schemaVersion: number;
  exportedAt: string;
  appVersion: string;
  data: BackupData;
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error ?? new Error("transaction aborted"));
  });
}

export function backupFileName(date: string): string {
  return `music-practice-backup-${date}.json`;
}

export class Store {
  private dbp: Promise<IDBDatabase> | null = null;
  constructor(private readonly name: string = DEFAULT_DB) {}

  private db(): Promise<IDBDatabase> {
    if (this.dbp) return this.dbp;
    const p = new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open(this.name, IDB_VERSION);
      let gaveUp = false;
      r.onupgradeneeded = (ev) => {
        const db = r.result;
        if (ev.oldVersion < 1) {
          db.createObjectStore("tasks", { keyPath: "id" });
          db.createObjectStore("songs", { keyPath: "id" });
          db.createObjectStore("settings");
        } else if (ev.oldVersion < 4) {
          // One cursor over the songs (oldVersion 1..3), all inside the versionchange transaction. Version 1 songs are
          // v2-shaped and first gain extraOn: null; every song then moves to the readiness fields.
          const cur = r.transaction!.objectStore("songs").openCursor();
          cur.onsuccess = () => {
            const c = cur.result;
            if (!c) return;
            const v = ev.oldVersion === 1 ? addExtraOn(c.value as object) : (c.value as object);
            c.update(v4ToV5Song(v));
            c.continue();
          };
        }
        if (ev.oldVersion >= 1 && ev.oldVersion < 3) {
          // The settings record (if any) gains the default beat pattern; fresh databases never hold one.
          const st = r.transaction!.objectStore("settings");
          const cur = st.get(SETTINGS_KEY);
          cur.onsuccess = () => {
            if (cur.result && typeof cur.result === "object") st.put(addBeatPattern(cur.result as object), SETTINGS_KEY);
          };
        }
      };
      r.onsuccess = () => {
        const db = r.result;
        // The open was rejected as blocked; do not leave an orphan connection behind.
        if (gaveUp) {
          db.close();
          return;
        }
        // Yield to a newer copy of the app upgrading the database; the next call reopens.
        db.onversionchange = () => {
          db.close();
          this.dbp = null;
        };
        res(db);
      };
      r.onblocked = () => {
        gaveUp = true;
        rej(new Error("Close other open copies of the app, then reload"));
      };
      r.onerror = () => {
        // Only an aborted upgrade is known to leave the stored data as it was.
        const note = r.error?.name === "AbortError" ? " (your data is unchanged)" : "";
        rej(new Error(`Could not open the database${note}: ${r.error?.message || r.error?.name || "unknown error"}`));
      };
    });
    this.dbp = p;
    // A failed open must not be cached, so a later call can retry.
    p.catch(() => {
      if (this.dbp === p) this.dbp = null;
    });
    return p;
  }

  async close(): Promise<void> {
    const p = this.dbp;
    this.dbp = null;
    if (p) (await p.catch(() => null))?.close();
  }

  private async put(store: "tasks" | "songs", rec: Task | Song): Promise<void> {
    const tx = (await this.db()).transaction(store, "readwrite");
    tx.objectStore(store).put(rec);
    await txDone(tx);
  }
  private async get<T>(store: "tasks" | "songs", id: string, v: (x: unknown) => T): Promise<T | undefined> {
    const tx = (await this.db()).transaction(store, "readonly");
    const r = await req(tx.objectStore(store).get(id));
    return r === undefined ? undefined : v(r);
  }
  private async list<T>(store: "tasks" | "songs", v: (x: unknown) => T): Promise<T[]> {
    const tx = (await this.db()).transaction(store, "readonly");
    return (await req(tx.objectStore(store).getAll())).map(v);
  }
  private async del(store: "tasks" | "songs", id: string): Promise<void> {
    const tx = (await this.db()).transaction(store, "readwrite");
    tx.objectStore(store).delete(id);
    await txDone(tx);
  }

  async putTask(t: unknown): Promise<void> {
    return this.put("tasks", validateTask(t));
  }
  getTask(id: string): Promise<Task | undefined> {
    return this.get("tasks", id, validateTask);
  }
  listTasks(): Promise<Task[]> {
    return this.list("tasks", validateTask);
  }
  deleteTask(id: string): Promise<void> {
    return this.del("tasks", id);
  }

  async putSong(s: unknown): Promise<void> {
    return this.put("songs", validateSong(s));
  }
  getSong(id: string): Promise<Song | undefined> {
    return this.get("songs", id, validateSong);
  }
  listSongs(): Promise<Song[]> {
    return this.list("songs", validateSong);
  }
  deleteSong(id: string): Promise<void> {
    return this.del("songs", id);
  }

  async putSettings(s: unknown): Promise<void> {
    const rec = validateSettings(s);
    const tx = (await this.db()).transaction("settings", "readwrite");
    tx.objectStore("settings").put(rec, SETTINGS_KEY);
    await txDone(tx);
  }
  async getSettings(): Promise<Settings | null> {
    const tx = (await this.db()).transaction("settings", "readonly");
    const r = await req(tx.objectStore("settings").get(SETTINGS_KEY));
    return r === undefined ? null : validateSettings(r);
  }

  async exportBackup(now: Date = new Date()): Promise<Backup> {
    return {
      app: "music-practice",
      schemaVersion,
      exportedAt: now.toISOString(),
      appVersion: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev",
      data: {
        tasks: await this.listTasks(),
        songs: await this.listSongs(),
        settings: await this.getSettings(),
      },
    };
  }

  /** Parse, migrate and validate a whole backup file; throws ValidationError, writes nothing. */
  private parseBackup(json: string): BackupData {
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      throw new ValidationError("backup: invalid JSON");
    }
    if (typeof parsed !== "object" || parsed === null) throw new ValidationError("backup: expected object");
    const b = parsed as Record<string, unknown>;
    if (b.app !== "music-practice") throw new ValidationError("backup: wrong app");
    if (typeof b.schemaVersion !== "number") throw new ValidationError("backup: missing schemaVersion");
    let data: unknown;
    try {
      data = migrate(b.data, b.schemaVersion);
    } catch (e) {
      throw new ValidationError(`backup: ${(e as Error).message}`);
    }
    if (typeof data !== "object" || data === null) throw new ValidationError("backup.data: expected object");
    const d = data as Record<string, unknown>;
    for (const k of Object.keys(d)) {
      if (!["tasks", "songs", "settings"].includes(k)) throw new ValidationError(`backup.data: unknown field "${k}"`);
    }
    if (!Array.isArray(d.tasks) || !Array.isArray(d.songs)) throw new ValidationError("backup.data: tasks/songs must be arrays");
    const tasks = d.tasks.map(validateTask);
    const songs = d.songs.map(validateSong);
    const settings = d.settings == null ? null : validateSettings(d.settings);

    return { tasks, songs, settings };
  }

  /** Validate a backup file without writing; returns what it contains. */
  inspectBackup(json: string): { tasks: number; songs: number; hasSettings: boolean } {
    const d = this.parseBackup(json);
    return { tasks: d.tasks.length, songs: d.songs.length, hasSettings: d.settings !== null };
  }

  /** Validate and migrate the whole file first; only then replace data in one transaction. */
  async importBackup(json: string): Promise<void> {
    const { tasks, songs, settings } = this.parseBackup(json);

    const tx = (await this.db()).transaction(["tasks", "songs", "settings"], "readwrite");
    tx.objectStore("tasks").clear();
    tx.objectStore("songs").clear();
    tx.objectStore("settings").clear();
    for (const t of tasks) tx.objectStore("tasks").put(t);
    for (const s of songs) tx.objectStore("songs").put(s);
    if (settings) tx.objectStore("settings").put(settings, SETTINGS_KEY);
    await txDone(tx);
  }
}

export const store = new Store();
export const exportBackup = (now?: Date) => store.exportBackup(now);
export const importBackup = (json: string) => store.importBackup(json);
