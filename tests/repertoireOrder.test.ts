import { describe, expect, it } from "vitest";
import { addDays } from "../src/dates";
import { queueOrder } from "../src/sr/repertoireOrder";
import { song } from "./helpers";

const TODAY = "2026-10-23";
const ago = (id: string, n: number, o: Parameters<typeof song>[0] = {}) =>
  song({ id, lastReviewed: addDays(TODAY, -n), stability: 4, ...o });
const view = (l: ReturnType<typeof queueOrder>) => l.map((e) => `${e.song.id}:${e.status}`);

describe("queueOrder", () => {
  it("puts today's picks first, then the rest by readiness, marking the next perDay eligible songs", () => {
    const l = [
      ago("low", 2, { stability: 20 }),
      ago("pick", 3, { pickedOn: TODAY }),
      ago("high", 9),
      ago("mid", 5),
      ago("fresh", 0, { lastReviewed: null }),
    ];
    expect(view(queueOrder(l, TODAY, 2))).toEqual(["pick:today", "fresh:next", "high:next", "mid:queue", "low:queue"]);
  });
  it("sorts cooldown songs by readiness without marking them", () => {
    const l = [ago("cool", 1, { stability: 2 }), ago("ready", 3), ago("done", 0)];
    expect(view(queueOrder(l, TODAY, 3))).toEqual(["ready:next", "cool:queue", "done:queue"]);
  });
  it("keeps a pick that was rated today in the picks group; an extra is not a pick", () => {
    const l = [ago("p", 0, { pickedOn: TODAY }), ago("x", 0, { extraOn: TODAY }), ago("r", 5)];
    expect(view(queueOrder(l, TODAY, 1))).toEqual(["p:today", "r:next", "x:queue"]);
  });
  it("ignores a stale pickedOn", () => {
    expect(view(queueOrder([ago("a", 5, { pickedOn: "2026-10-22" })], TODAY, 0))).toEqual(["a:queue"]);
  });
});
