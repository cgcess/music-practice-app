import { config } from "../config";
import { h } from "./h";
import type { SongRating } from "./ports";
import { attachSwipeReveal } from "./swipeReveal";

export interface RateReveal {
  /** The id of the row whose rate buttons are showing, or null. */
  openId(): string | null;
  /** Opens (or with null closes) a row and calls onChange when that changes the state. */
  set(id: string | null): void;
  /** Closes without calling onChange (the caller re-renders next). */
  clear(): void;
  /** The rate buttons (rough / ok / solid) for a row. */
  actions(id: string, title: string, onRate: (r: SongRating) => void): HTMLElement;
  /** Swipe left opens, swipe right closes, with the live drag offset on `li`. */
  bind(li: HTMLElement, id: string): void;
  /** Drops the swipe listeners of the rows rendered so far; call before re-rendering. */
  unbind(): void;
  dispose(): void;
}

/**
 * Swipe-to-reveal rate buttons shared by the Today and Repertoire song lists: one open row at a time, swipe
 * left to open, swipe right to close, a tap outside the open row closes it. Rows with class "song" that are
 * not "rated" handle their own taps (a pointerdown on them does not close the open row).
 */
export function createRateReveal(onChange: () => void): RateReveal {
  let open: string | null = null;
  let detach: (() => void)[] = [];
  const set = (id: string | null) => {
    if (open === id) return;
    open = id;
    onChange();
  };
  const onDocPointerDown = (e: Event) => {
    if (open === null) return;
    const li = (e.target as Element | null)?.closest?.("li.song");
    if (li && !li.classList.contains("rated")) return;
    set(null);
  };
  document.addEventListener("pointerdown", onDocPointerDown);
  const unbind = () => {
    for (const d of detach) d();
    detach = [];
  };
  return {
    openId: () => open,
    set,
    clear: () => {
      open = null;
    },
    actions: (id, title, onRate) =>
      h(
        "div",
        { class: "song-actions" },
        config.sr.ratingScale.map((r) =>
          h("button", { type: "button", class: `rate rate-${r}`, "aria-label": `Rate ${title} ${r}`, onClick: () => onRate(r) }, r),
        ),
      ),
    bind: (li, id) => {
      detach.push(
        attachSwipeReveal(li, {
          onMove: (dx) => {
            if (open === id) return;
            li.classList.add("dragging");
            li.style.setProperty("--drag", `${Math.min(0, dx)}px`);
          },
          onEnd: () => {
            li.classList.remove("dragging");
            li.style.removeProperty("--drag");
          },
          onOpen: () => set(id),
          onClose: () => {
            if (open === id) set(null);
          },
        }),
      );
    },
    unbind,
    dispose: () => {
      unbind();
      document.removeEventListener("pointerdown", onDocPointerDown);
    },
  };
}
