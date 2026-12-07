import { expect, test } from "bun:test";
import { StreetTerrainScheduler } from "../src/explore/terrain/street-terrain-scheduler";
import { streetTexturePlanning } from "../src/explore/streaming/street-streaming-constants";

test("ready pages shade by priority while other inputs are still waiting", async () => {
  const scheduler = new StreetTerrainScheduler();
  const heldInput = Promise.withResolvers<void>();
  const heldShade = Promise.withResolvers<void>();
  const firstShade = Promise.withResolvers<void>();
  const order: string[] = [];
  const page = (id: string, priority: number, input?: Promise<void>, shading?: Promise<void>) =>
    scheduler.run(id, priority, async (acquireShade) => {
      if (input) await input;
      const release = await acquireShade();
      try {
        order.push(id);
        if (shading) {
          firstShade.resolve();
          await shading;
        }
      } finally {
        release();
      }
    });

  const waiting = page("waiting for input", -1, heldInput.promise);
  const edge = page("edge", 5);
  const center = page("center", 0, undefined, heldShade.promise);
  await firstShade.promise;
  expect(order).toEqual(["center"]);
  heldShade.resolve();
  await Promise.all([edge, center]);
  expect(order).toEqual(["center", "edge"]);
  heldInput.resolve();
  await waiting;
  expect(order).toEqual(["center", "edge", "waiting for input"]);
});

test("the next input can start while a ready page is still shading", async () => {
  const scheduler = new StreetTerrainScheduler();
  const gate = Promise.withResolvers<void>();
  const otherInputs = Promise.withResolvers<void>();
  const nextStarted = Promise.withResolvers<void>();
  const heldShade = Promise.withResolvers<void>();
  const first = scheduler.run("ready", 0, async (acquireShade) => {
    await gate.promise;
    const release = await acquireShade();
    try {
      await heldShade.promise;
    } finally {
      release();
    }
  });
  const others = Array.from(
    { length: streetTexturePlanning.terrainPagesInFlightAfterFirstBake - 1 },
    (_, index) => scheduler.run("input " + index, index + 1, async () => otherInputs.promise),
  );
  const next = scheduler.run("next input", 99, async () => {
    nextStarted.resolve();
  });
  gate.resolve();
  await nextStarted.promise;
  heldShade.resolve();
  otherInputs.resolve();
  await Promise.all([first, next, ...others]);
});

test("the helper gets the next ready sector page and a failed handoff retries locally", async () => {
  const assigned = Promise.withResolvers<string>();
  const failed = Promise.withResolvers<never>();
  const scheduler = new StreetTerrainScheduler(undefined, (page) => {
    assigned.resolve(page.source.control.id);
    return failed.promise;
  });
  const page = (id: string, rank: number) =>
    scheduler.run(id, rank, (shade) =>
      shade.sectorPage!({
        source: { control: { id }, blend: true },
        inputs: {},
        u: new Float64Array(),
        v: new Float64Array(),
      } as Parameters<NonNullable<typeof shade.sectorPage>>[0]),
    );
  const second = page("runner-up", 2);
  const first = page("highest", 1);
  expect(await assigned.promise).toBe("runner-up");
  expect((await first)?.rgba).toHaveLength(0);
  failed.reject(new Error("test handoff failure"));
  expect((await second)?.rgba).toHaveLength(0);
});

test("the latest viewport promotes queued input work without interrupting active preparation", async () => {
  const scheduler = new StreetTerrainScheduler();
  const finishOne = Promise.withResolvers<void>();
  const finishOthers = Promise.withResolvers<void>();
  const next = Promise.withResolvers<string>();
  const active = Array.from(
    { length: streetTexturePlanning.terrainPagesInFlightAfterFirstBake },
    (_, i) => scheduler.run("active " + i, i, () => (i ? finishOthers.promise : finishOne.promise)),
  );
  const previous = scheduler.run("previous center", -1, async () => {
    next.resolve("previous center");
  });
  const visible = scheduler.run("new center", 9, async () => {
    next.resolve("new center");
  });
  scheduler.setPageOrder(["new center"]);
  finishOne.resolve();
  expect(await next.promise).toBe("new center");
  finishOthers.resolve();
  await Promise.all([...active, previous, visible]);
});

test("pages already waiting to shade use the latest viewport order", async () => {
  const scheduler = new StreetTerrainScheduler();
  const firstStarted = Promise.withResolvers<void>();
  const finishFirst = Promise.withResolvers<void>();
  const order: string[] = [];
  const first = scheduler.run("active", 0, async (acquireShade) => {
    const release = await acquireShade();
    firstStarted.resolve();
    try {
      await finishFirst.promise;
      order.push("active");
    } finally {
      release();
    }
  });
  const shadePage = (id: string, rank: number) =>
    scheduler.run(id, rank, async (acquireShade) => {
      const release = await acquireShade();
      order.push(id);
      release();
    });
  await firstStarted.promise;
  const previous = shadePage("previous center", -1);
  const visible = shadePage("new center", 9);
  scheduler.setPageOrder(["new center"]);
  finishFirst.resolve();
  await Promise.all([first, previous, visible]);
  expect(order).toEqual(["active", "new center", "previous center"]);
});
