import assert from "node:assert/strict";
import { test } from "bun:test";
import type { StreetEnvironment } from "../src/explore/environment/street-environment";
import type { StreetWaterOptics } from "../src/explore/water/street-water-optics";
import { streetRenderEnvironment } from "../src/explore/webgpu/street-render-environment";

test("immutable fields cross the worker boundary once per asset version and worker", () => {
  const calls: { method: string; args: unknown[] }[] = [];
  const send = (method: string, args: unknown[]) =>
    calls.push({ method, args: structuredClone(args) });
  const lifecycle = new AbortController();
  const view = streetRenderEnvironment(send, lifecycle.signal);
  const bytes = Uint8Array.of(1, 2, 3);
  const replacement = bytes.slice();
  view.setTerrainNoise(bytes);
  view.setTerrainNoise(bytes);
  view.setCloudNoise(bytes);
  view.setCloudNoise(bytes);
  view.setPlantMotion(bytes);
  view.setTerrainNoise(replacement);
  view.setTerrainNoise(replacement);
  assert.deepEqual(
    calls.map((call) => call.method),
    ["setTerrainNoise", "setCloudNoise", "setPlantMotion", "setTerrainNoise"],
  );
  assert.notEqual(calls[0].args[0], bytes);
  assert.equal(bytes.byteLength, 3);
  lifecycle.abort();
  view.setTerrainNoise(bytes);
  const fresh = streetRenderEnvironment(send, new AbortController().signal);
  fresh.setTerrainNoise(replacement);
  assert.equal(calls.length, 5);
});

test("weather changes always publish current controls and reuse the previous environment", () => {
  const calls: unknown[][] = [];
  const view = streetRenderEnvironment((_, args) => calls.push(args), new AbortController().signal);
  const first: StreetEnvironment = { clouds: [], clock: [] };
  const second: StreetEnvironment = { ...first };
  view.setLighting(true, 720, 0.2, first);
  view.setLighting(false, 800, 0.4, first);
  view.setLighting(true, 900, 0.9);
  view.setLighting(true, 901, 0.9, first);
  view.setLighting(true, 902, 0.9, second);
  assert.deepEqual(
    calls.map((args) => args.slice(0, 3)),
    [
      [true, 720, 0.2],
      [false, 800, 0.4],
      [true, 900, 0.9],
      [true, 901, 0.9],
      [true, 902, 0.9],
    ],
  );
  assert.equal(calls[0][3], first);
  assert.equal(calls[1][3], undefined);
  assert.equal(calls[2][3], undefined);
  assert.equal(calls[3][3], undefined);
  assert.equal(calls[4][3], second);
});

test("clearing a water tile invalidates its payload and failed posts can retry", () => {
  let fail = true;
  const sent: unknown[] = [];
  const view = streetRenderEnvironment((_, [next]) => {
    if (fail) throw Error("post failed");
    sent.push(next);
  }, new AbortController().signal);
  const tile = {} as StreetWaterOptics;
  assert.throws(() => view.setWaterTileRegion(tile));
  fail = false;
  view.setWaterTileRegion(tile);
  view.setWaterTileRegion(tile);
  view.setWaterTileRegion();
  view.setWaterTileRegion();
  view.setWaterTileRegion(tile);
  assert.deepEqual(sent, [tile, undefined, tile]);
});

test("changing a reused conditions object still publishes updated weather", () => {
  const sent: unknown[] = [];
  const view = streetRenderEnvironment(
    (_, args) => sent.push(structuredClone(args[4])),
    new AbortController().signal,
  );
  const conditions = { wetness: 0.1 };
  const environment: StreetEnvironment = { clouds: [], clock: [] };
  view.setLighting(true, 600, 0.3, environment, conditions);
  conditions.wetness = 0.75;
  view.setLighting(true, 600, 0.3, environment, conditions);
  assert.deepEqual(sent, [{ wetness: 0.1 }, { wetness: 0.75 }]);
});
