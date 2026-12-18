import { describe, expect, it } from "vitest";
import { repertoireOrder } from "../src/sr/repertoireOrder";
import { song } from "./helpers";

const ids = (l: { id: string }[]) => l.map((s) => s.id);

describe("repertoireOrder", () => {
  it("lists songs due soonest first, whatever their ease or rating", () => {
    const l = [
      song({ id: "weak", ease: 1.3, dueDate: "2026-11-05" }),
      song({ id: "new", lastReviewed: null, dueDate: "2026-11-01" }),
      song({ id: "strong", ease: 2.9, dueDate: "2026-11-03" }),
    ];
    expect(ids(repertoireOrder(l))).toEqual(["new", "strong", "weak"]);
  });
  it("breaks due-date ties by lowercase title then id", () => {
    const l = [
      song({ id: "3", title: "beta" }),
      song({ id: "2", title: "Alpha" }),
      song({ id: "1", title: "alpha" }),
    ];
    expect(ids(repertoireOrder(l))).toEqual(["1", "2", "3"]);
  });
  it("does not mutate its input", () => {
    const l = [song({ id: "b", dueDate: "2026-11-02" }), song({ id: "a", dueDate: "2026-11-01" })];
    const copy = [...l];
    expect(ids(repertoireOrder(l))).toEqual(["a", "b"]);
    expect(l).toEqual(copy);
  });
});
