import { describe, expect, it } from "vitest";
import { addDays } from "../src/dates";
import { queueOrder } from "../src/sr/repertoireOrder";
import { song } from "./helpers";

const TODAY = "2026-10-23";
const ago = (id: string, n: number, o: Parameters<typeof song>[0] = {}) =>
  song({ id, lastReviewed: addDays(TODAY, -n), stability: 4, ...o });
const view = (l: ReturnType<typeof queueOrder>) => l.map((e) => `${e.song.id}:${e.status}`);

describe("queueOrder", () => {
  it("orders every song by R ascending, never-played first, keeping the today status and marking the next perDay", () => {
    const l = [
      ago("low", 2, { stability: 20 }),
      ago("pick", 3, { pickedOn: TODAY }),
      ago("high", 9),
      ago("mid", 5),
      ago("fresh", 0, { lastReviewed: null }),
    ];
    expect(view(queueOrder(l, TODAY, 2))).toEqual(["fresh:next", "high:next", "mid:queue", "pick:today", "low:queue"]);
  });
  it("a high-stability song sorts by R, not by days: 8 days at S=40 is above 3 days at S=4", () => {
    const l = [ago("long", 8, { stability: 40 }), ago("short", 3, { stability: 4 })];
    expect(view(queueOrder(l, TODAY, 0))).toEqual(["short:queue", "long:queue"]);
  });
  it("sorts cooldown songs by R without marking them", () => {
    const l = [ago("cool", 1, { stability: 2 }), ago("ready", 3), ago("done", 0)];
    expect(view(queueOrder(l, TODAY, 3))).toEqual(["ready:next", "cool:queue", "done:queue"]);
  });
  it("keeps a pick that was rated today as a pick; an extra is not a pick", () => {
    const l = [ago("p", 0, { pickedOn: TODAY }), ago("x", 0, { extraOn: TODAY }), ago("r", 5)];
    expect(view(queueOrder(l, TODAY, 1))).toEqual(["r:next", "p:today", "x:queue"]);
  });
  it("ignores a stale pickedOn", () => {
    expect(view(queueOrder([ago("a", 5, { pickedOn: "2026-10-22" })], TODAY, 0))).toEqual(["a:queue"]);
  });
});
