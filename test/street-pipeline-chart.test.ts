import { expect, test } from "bun:test";
import {
  carveIdleOutline,
  isStreetPipelineFileRead,
  streetPipelineWorkerGroup,
} from "../src/street-pipeline-chart";

test("idle outlines end before even a narrow painted work marker", () => {
  const outline = { start: 0, end: 100, leftEdge: false, rightEdge: false };
  expect(
    carveIdleOutline(outline, [
      { start: 16, end: 18 },
      { start: 17, end: 20 },
      { start: 97, end: 102 },
    ]),
  ).toEqual([
    { start: 0, end: 16, leftEdge: false, rightEdge: true },
    { start: 20, end: 97, leftEdge: true, rightEdge: true },
  ]);
  expect(carveIdleOutline(outline, [{ start: -2, end: 1 }])).toEqual([
    { start: 1, end: 100, leftEdge: true, rightEdge: false },
  ]);
});

test("worker roles separate the main thread and GPU from telemetry workers", () => {
  expect(streetPipelineWorkerGroup("Renderer")).toBe("Main thread");
  expect(streetPipelineWorkerGroup("Render worker")).toBe("Rendering");
  expect(streetPipelineWorkerGroup("Graphics worker 4")).toBe("Scene and geometry");
  expect(streetPipelineWorkerGroup("Center decoder")).toBe("Textures");
  expect(streetPipelineWorkerGroup("Center bake")).toBe("Terrain baking");
  expect(streetPipelineWorkerGroup("GPU samples")).toBe("GPU");
  expect(isStreetPipelineFileRead("Read archive directly")).toBe(true);
  expect(isStreetPipelineFileRead("Read range")).toBe(true);
  expect(isStreetPipelineFileRead("Wait for archive")).toBe(false);
});
