import { expect, test } from "bun:test";
import { StreetPipelineCapture } from "../src/explore/inspection/street-pipeline-capture";
import { streetPipelineCapture } from "../src/explore/streaming/street-streaming-constants";

const context = {
  schedulerEnabled: true,
  viewport: { width: 1764, height: 1000, devicePixelRatio: 1 },
};

test("trace export keeps queue states and pairs spans on the same relative clock", () => {
  const capture = new StreetPipelineCapture(1000);
  capture.record({
    id: "read1",
    at: 1001,
    lane: "Archive reader",
    stage: "Read range",
    label: "chunk",
  });
  capture.record({
    kind: "queue",
    queue: "bake",
    at: 1002,
    state: "ready",
    waitingInputs: 1,
    preparing: 2,
    inputLimit: 6,
    ready: 1,
  });
  capture.record({ id: "read1", at: 1003 });
  const trace = capture.export(1010, context);
  expect(trace).toMatchObject({ schemaVersion: 1, durationMs: 10, droppedEvents: 0 });
  expect(trace.events).toMatchObject([
    { type: "span-start", id: "read1", atMs: 1, activity: "in-flight" },
    { type: "queue", queue: "bake", ready: 1, atMs: 2 },
    { type: "span-end", id: "read1", atMs: 3 },
  ]);
});

test("trace export reports when earlier events fell out of the capture", () => {
  const capture = new StreetPipelineCapture(0);
  for (let at = 0; at <= streetPipelineCapture.maxEvents; at++) capture.record({ id: "event", at });
  const trace = capture.export(streetPipelineCapture.maxEvents + 1, context);
  expect(trace.droppedEvents).toBe(streetPipelineCapture.trimEvents);
  expect(trace.events[0].atMs).toBe(trace.droppedEvents);
  expect(trace.events.at(-1)?.atMs).toBe(streetPipelineCapture.maxEvents);
});

test("trace export retains decoder mip policy and bytes on the completed input span", () => {
  const capture = new StreetPipelineCapture(1000);
  capture.record({
    id: "decode1",
    at: 1001,
    lane: "Center decoder",
    stage: "Resolve and decode",
    label: "synthetic input",
  });
  const decode = {
    mipPolicy: "base",
    result: "decoded",
    width: 4,
    height: 4,
    baseLevelOnly: false,
    authoredMipLevels: 0,
    transferBytes: 64,
  } as const;
  capture.record({ id: "decode1", at: 1003, decode });
  expect(capture.export(1010, context).events[1]).toEqual({
    id: "decode1",
    atMs: 3,
    type: "span-end",
    decode,
  });
});

test("archive request timings use the same relative clock as the span", () => {
  const capture = new StreetPipelineCapture(1000);
  capture.record({
    id: "archive1",
    at: 1001,
    lane: "Center decoder",
    stage: "Wait for archive",
    label: "chunk",
  });
  capture.record({
    id: "archive1",
    at: 1009,
    archive: {
      brokerReadId: 17,
      acceptedAt: 1002.125,
      startedAt: 1003,
      readyAt: 1007,
      sentAt: 1007.5,
    },
  });
  expect(capture.export(1010, context).events[1]).toEqual({
    id: "archive1",
    atMs: 9,
    type: "span-end",
    archive: {
      brokerReadId: 17,
      acceptedAtMs: 2.13,
      startedAtMs: 3,
      readyAtMs: 7,
      sentAtMs: 7.5,
    },
  });
});

test("worker idle and stopped snapshots export as state changes", () => {
  const capture = new StreetPipelineCapture(1000);
  capture.record({
    kind: "queue",
    queue: "worker",
    lane: "Graphics worker 1",
    at: 1001,
    state: "idle",
  });
  capture.record({
    kind: "queue",
    queue: "worker",
    lane: "Graphics worker 1",
    at: 1002,
    state: "stopped",
  });
  expect(capture.oldestAt()).toBe(1000);
  expect(capture.wasTrimmed()).toBe(false);
  expect(capture.export(1003, context).events).toEqual([
    {
      kind: "queue",
      type: "queue",
      queue: "worker",
      lane: "Graphics worker 1",
      atMs: 1,
      state: "idle",
    },
    {
      kind: "queue",
      type: "queue",
      queue: "worker",
      lane: "Graphics worker 1",
      atMs: 2,
      state: "stopped",
    },
  ]);
});
