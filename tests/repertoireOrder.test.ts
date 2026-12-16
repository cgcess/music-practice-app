import { describe, expect, it } from "vitest";
import { repertoireOrder } from "../src/sr/repertoireOrder";
import { song } from "./helpers";

const ids = (l: { id: string }[]) => l.map((s) => s.id);

describe("repertoireOrder", () => {
  it("lists rated songs weakest ease first", () => {
    const l = [song({ id: "a", ease: 2.6 }), song({ id: "b", ease: 1.5 }), song({ id: "c", ease: 2.1 })];
    expect(ids(repertoireOrder(l))).toEqual(["b", "c", "a"]);
  });
  it("puts never-rated songs last, whatever their ease or due date", () => {
    const l = [
      song({ id: "n", ease: 1.3, lastReviewed: null, dueDate: "2026-10-01" }),
      song({ id: "a", ease: 2.9, dueDate: "2026-12-01" }),
    ];
    expect(ids(repertoireOrder(l))).toEqual(["a", "n"]);
  });
  it("breaks ease ties by due date, soonest first", () => {
    const l = [song({ id: "a", dueDate: "2026-11-05" }), song({ id: "b", dueDate: "2026-11-01" })];
    expect(ids(repertoireOrder(l))).toEqual(["b", "a"]);
  });
  it("breaks remaining ties by lowercase title then id", () => {
    const l = [
      song({ id: "3", title: "beta" }),
      song({ id: "2", title: "Alpha" }),
      song({ id: "1", title: "alpha" }),
    ];
    expect(ids(repertoireOrder(l))).toEqual(["1", "2", "3"]);
  });
  it("treats eases equal after rounding to 2 places as a tie", () => {
    const l = [song({ id: "a", ease: 2.304, dueDate: "2026-11-05" }), song({ id: "b", ease: 2.3, dueDate: "2026-11-01" })];
    expect(ids(repertoireOrder(l))).toEqual(["b", "a"]);
  });
  it("orders never-rated songs by due date, title, id and does not mutate its input", () => {
    const l = [
      song({ id: "b", lastReviewed: null, dueDate: "2026-11-02" }),
      song({ id: "a", lastReviewed: null, dueDate: "2026-11-01" }),
    ];
    const copy = [...l];
    expect(ids(repertoireOrder(l))).toEqual(["a", "b"]);
    expect(l).toEqual(copy);
  });
});
