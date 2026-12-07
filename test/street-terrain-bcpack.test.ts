import { expect, test } from "bun:test";
import {
  terrainBcpackExecutor,
  type TerrainBcpackMessage,
  type TerrainBcpackResult,
} from "../src/explore/terrain/street-terrain-bcpack";

class TestUnpackWorker {
  expand: Uint8Array[] = [];
  terminated = false;
  onmessage?: (event: MessageEvent<TerrainBcpackResult>) => void;
  onerror?: (event: Event) => void;

  postMessage(message: TerrainBcpackMessage, transfer?: ArrayBuffer[]) {
    if (message.kind !== "expand") return;
    this.expand.push(structuredClone(message.input, { transfer }));
  }

  reply(bytes: TerrainBcpackResult) {
    this.onmessage?.(new MessageEvent("message", { data: bytes }));
  }

  terminate() {
    this.terminated = true;
  }
}

test("one outstanding expansion per helper preserves raw bytes for fallback", async () => {
  const helper = new TestUnpackWorker();
  let opens = 0;
  const expand = terrainBcpackExecutor(() => {
    opens++;
    return helper as unknown as Worker;
  }, "Terrain unpack");

  const a = Uint8Array.of(2, 4);
  const b = Uint8Array.of(6, 8);
  const first = expand(a, 1024, "BC1");
  const second = expand(b, 1024, "BC7");
  await Promise.resolve();
  expect(helper.expand).toEqual([a]);
  expect(helper.expand[0].buffer).not.toBe(a.buffer);

  const output = Uint8Array.of(1, 3, 5);
  helper.reply(output);
  expect(await first).toBe(output);
  await Promise.resolve();
  expect(helper.expand).toEqual([a, b]);
  expect(helper.expand[1].buffer).not.toBe(b.buffer);

  helper.onerror?.(new Event("error"));
  expect(await second).toBeUndefined();
  expect(helper.terminated).toBe(true);
  expect(b).toEqual(Uint8Array.of(6, 8));
  expect(await expand(a, 1024, "BC1")).toBeUndefined();
  expect(opens).toBe(1);
});
