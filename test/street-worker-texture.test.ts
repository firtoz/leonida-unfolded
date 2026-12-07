import { expect, spyOn, test } from "bun:test";
import type { Request } from "../src/viewer/protocol";
import { StreetMaterialLoader } from "../src/explore/materials/street-material-loader";
import { createStreetWorker } from "../src/explore/streaming/street-scene.worker";

const request = {
  kind: "streetTexture",
  epoch: 2,
  id: "test-texture",
  ground: false,
  nativeReload: 3,
} satisfies Request;

test("an unavailable texture loader completes the request", () => {
  const responses: unknown[] = [];
  const worker = createStreetWorker((event) => responses.push(event));
  expect(worker.handle(request)).toBe(true);
  expect(responses).toEqual([{ ...request, image: null }]);
});

test("a failed texture read releases its exact reload request", async () => {
  const { promise, resolve } = Promise.withResolvers<unknown>();
  const worker = createStreetWorker(resolve);
  worker.open({ archives: new Map(), packs: new Map() }, {}, true);
  const read = spyOn(StreetMaterialLoader.prototype, "read").mockRejectedValueOnce(
    new Error("texture read failed"),
  );
  try {
    expect(worker.handle(request)).toBe(true);
    expect(await promise).toEqual({ ...request, image: null });
  } finally {
    read.mockRestore();
  }
});
