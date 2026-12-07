import { expect, test } from "bun:test";
import type { StreetStreamView } from "../src/explore/streaming/street-priority";
import {
  mayPrepareStreetInstanceRanges,
  prepareStreetInstanceBatch,
  prepareStreetInstanceRange,
  StreetVisibleInstances,
  type StreetInstanceWorkerJob,
  type StreetInstanceReply,
} from "../src/explore/world/street-visible-instances";

test("packing preserves exact source words, record order, and gaps between first instances", () => {
  const words = new Uint32Array([
    1, 0x7f800001, 2, 0xff800001, 3, 0x80000000, 4, 0x7fc0abcd, 5, 0x7f800000,
  ]);
  const poses = new Float32Array(words.buffer);
  const packed = prepareStreetInstanceRange({
    poses,
    stride: 2,
    ranges: [
      { first: 3, count: 2 },
      { first: 1, count: 1 },
    ],
  })!;
  expect([...new Uint32Array(packed.buffer)]).toEqual([
    4, 0x7fc0abcd, 5, 0x7f800000, 2, 0xff800001,
  ]);
  expect([...words]).toHaveLength(10);
});

test("an invalid or oversized selection returns the original draw fallback", () => {
  const poses = new Float32Array(12);
  const stride = 3;
  for (const ranges of [
    [{ first: -1, count: 1 }],
    [{ first: 0, count: 1.25 }],
    [{ first: 3, count: 2 }],
    [
      { first: 0, count: 4 },
      { first: 1, count: 2 },
    ],
    [],
  ])
    expect(prepareStreetInstanceRange({ poses, stride, ranges })).toBeNull();
});

test("slow walking and a stationary camera admit preparation, jumps and fast turns do not", () => {
  const camera: StreetStreamView = { eye: [0, 0, 0], yaw: 0, pitch: 0, aspect: 1 };
  const previous = { camera, time: 100 };
  expect(mayPrepareStreetInstanceRanges(camera, true)).toBe(true);
  expect(
    mayPrepareStreetInstanceRanges(
      { ...camera, eye: [0.2, 0, 0], yaw: 0.04 },
      false,
      previous,
      200,
    ),
  ).toBe(true);
  expect(mayPrepareStreetInstanceRanges({ ...camera, eye: [7, 0, 0] }, false, previous, 200)).toBe(
    false,
  );
  expect(mayPrepareStreetInstanceRanges({ ...camera, yaw: 1 }, false, previous, 200)).toBe(false);
  expect(mayPrepareStreetInstanceRanges(camera, false, previous, 700)).toBe(false);
  for (const projection of [
    { fov: 35 },
    { aspect: 1.4 },
    { pixelHeight: 1080 },
    { farPlane: 180 },
  ]) {
    const updated = { ...camera, ...projection };
    expect(mayPrepareStreetInstanceRanges(updated, false, previous, 200)).toBe(false);
    expect(mayPrepareStreetInstanceRanges(updated, true, previous, 200)).toBe(false);
    expect(mayPrepareStreetInstanceRanges(updated, true, { camera: updated, time: 200 }, 201)).toBe(
      true,
    );
  }
});

test("one in-flight batch, immutable ranges, exact identity and eviction fallback on reply", () => {
  let sent: StreetInstanceWorkerJob[][] = [];
  let wakes = 0;
  const fakeWorker = {
    postMessage: (jobs: StreetInstanceWorkerJob[]) => {
      sent.push(jobs);
    },
    terminate: () => {},
    onmessage: undefined as ((event: { data: StreetInstanceReply }) => void) | undefined,
  };
  const prep = new StreetVisibleInstances(
    () => wakes++,
    () => fakeWorker as unknown as Worker,
  );
  const a = {},
    b = {},
    c = {};
  const poses = Float32Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
  const ranges = [
    { first: 0, count: 1 },
    { first: 3, count: 1 },
  ];
  prep.stage(a, poses, 2, ranges);
  prep.stage(a, poses, 2, ranges);
  prep.stage(b, poses, 2, ranges);
  prep.submit();
  prep.stage(c, poses, 2, ranges);
  prep.submit();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toHaveLength(2);
  const original = ranges[0].first;
  ranges[0].first = 1;
  expect(sent[0][0].ranges[0].first).toBe(original);
  expect(prep.get(a, poses, 2, ranges)).toBeUndefined();
  prep.forget(b);
  fakeWorker.onmessage!({
    data: { data: prepareStreetInstanceBatch(sent[0], new Map()).data, workerMilliseconds: 0 },
  });
  expect(wakes).toBe(1);
  expect(prep.get(a, poses, 2, ranges)).toBeUndefined();
  ranges[0].first = original;
  expect(prep.get(a, poses.slice(), 2, ranges)).toBeUndefined();
  expect(prep.get(a, poses, 4, ranges)).toBeUndefined();
  expect(prep.get(b, poses, 2, ranges)).toBeUndefined();
  expect(prep.get(a, poses, 2, ranges)?.data).toEqual(Float32Array.from([1, 2, 7, 8]));
  prep.consume(a);
  expect(prep.get(a, poses, 2, ranges)).toBeUndefined();
  sent = [];
  prep.dispose();
  prep.stage(c, poses, 2, ranges);
  prep.submit();
  expect(sent).toHaveLength(0);
});

test("rejected worker output leaves the original draw ranges available", () => {
  const sent: StreetInstanceWorkerJob[][] = [];
  let wakes = 0;
  const worker = {
    postMessage: (jobs: StreetInstanceWorkerJob[]) => sent.push(jobs),
    terminate: () => {},
    onmessage: undefined as ((event: { data: unknown }) => void) | undefined,
  };
  const preparation = new StreetVisibleInstances(
    () => wakes++,
    () => worker as unknown as Worker,
  );
  const geometry = {};
  const poses = Float32Array.from([1, 2, 3, 4, 5, 6]);
  const ranges = [
    { first: 0, count: 1 },
    { first: 2, count: 1 },
  ];
  preparation.stage(geometry, poses, 2, ranges);
  preparation.submit();
  expect(sent).toHaveLength(1);
  worker.onmessage!({ data: { data: [Uint32Array.of(1, 2, 5, 6)], workerMilliseconds: 0 } });
  expect(wakes).toBe(0);
  expect(preparation.get(geometry, poses, 2, ranges)).toBeUndefined();
  preparation.stage(geometry, poses, 2, ranges);
  preparation.submit();
  expect(sent[1][0].poses).toBe(poses);
  worker.onmessage!({ data: { data: [Float32Array.of(1, 2)], workerMilliseconds: 0 } });
  expect(wakes).toBe(0);
  expect(preparation.get(geometry, poses, 2, ranges)).toBeUndefined();
  preparation.stage(geometry, poses, 2, ranges);
  preparation.submit();
  worker.onmessage!({ data: { data: [Float32Array.of(1, 2, 5, 6)], workerMilliseconds: 0 } });
  expect(wakes).toBe(1);
  expect(preparation.get(geometry, poses, 2, ranges)?.data).toEqual(Float32Array.of(1, 2, 5, 6));
  preparation.stage(geometry, poses, 2, ranges);
  preparation.submit();
  worker.onmessage!({ data: null });
  expect(wakes).toBe(1);
  expect(preparation.get(geometry, poses, 2, ranges)).toBeUndefined();
});

test("fast-changing selections never reach the worker, stable moving ranges can mature", () => {
  const sent: StreetInstanceWorkerJob[][] = [];
  const fakeWorker = {
    postMessage: (jobs: StreetInstanceWorkerJob[]) => sent.push(jobs),
    terminate: () => {},
  };
  const prep = new StreetVisibleInstances(
    () => {},
    () => fakeWorker as unknown as Worker,
  );
  const geometry = {};
  const poses = new Float32Array(16);
  const first = [
    { first: 0, count: 1 },
    { first: 3, count: 1 },
  ];
  const second = [
    { first: 1, count: 1 },
    { first: 3, count: 1 },
  ];
  for (let frame = 1; frame <= 12; frame++) {
    prep.stage(geometry, poses, 2, frame % 2 ? first : second, { frame, time: frame * 55 });
    prep.submit();
  }
  expect(sent).toHaveLength(0);
  // Skipping frame 13 resets continuity. Several spans in frame 14 count once.
  prep.stage(geometry, poses, 2, first, { frame: 14, time: 770 });
  prep.stage(geometry, poses, 2, first, { frame: 14, time: 820 });
  prep.stage(geometry, poses, 2, first, { frame: 15, time: 825 });
  prep.stage(geometry, poses, 2, first, { frame: 16, time: 880 });
  prep.submit();
  expect(sent).toHaveLength(0);
  prep.stage(geometry, poses, 2, first, { frame: 17, time: 935 });
  prep.submit();
  expect(sent).toHaveLength(1);
  expect(sent[0][0].ranges).toEqual(first);
  expect(prep.stats.motionInputBytes).toBe(poses.byteLength);
});

test("moving batches bound clone traffic and stationary still admits large jobs immediately", () => {
  const sent: StreetInstanceWorkerJob[][] = [];
  function preparation() {
    const fakeWorker = {
      postMessage: (jobs: StreetInstanceWorkerJob[]) => sent.push(jobs),
      terminate: () => {},
    };
    return new StreetVisibleInstances(
      () => {},
      () => fakeWorker as unknown as Worker,
    );
  }
  const moving = preparation();
  const first = {};
  const second = {};
  const third = {};
  const poses = new Float32Array((32 * 1024) / Float32Array.BYTES_PER_ELEMENT);
  const sharedView = new Float32Array(poses.buffer);
  const ranges = [
    { first: 0, count: 1 },
    { first: 2, count: 1 },
  ];
  for (let frame = 1; frame <= 3; frame++) {
    for (const geometry of [first, second, third]) {
      moving.stage(geometry, geometry === second ? sharedView : poses, 2, ranges, {
        frame,
        time: frame * 65,
      });
    }
    moving.submit();
  }
  expect(sent).toHaveLength(1);
  expect(sent[0]).toHaveLength(2);
  const [clonedFirst, clonedSecond] = structuredClone(sent[0]);
  expect(clonedFirst.poses === clonedSecond.poses).toBe(false);
  expect(clonedFirst.poses!.buffer === clonedSecond.poses!.buffer).toBe(true);
  expect(moving.stats.inputBytes).toBe(32 * 1024);
  expect(moving.stats.motionInputBytes).toBe(32 * 1024);
  expect(moving.stats.motionBudgetRejectedSelections).toBe(1);
  const stationary = preparation();
  const large = new Float32Array((80 * 1024) / Float32Array.BYTES_PER_ELEMENT);
  stationary.stage(first, large, 2, ranges);
  stationary.submit();
  expect(sent[1]).toHaveLength(1);
  expect(stationary.stats.inputBytes).toBe(80 * 1024);
  expect(stationary.stats.motionInputBytes).toBe(0);
});

test("moving preparation can reuse a large source with a bounded output", () => {
  const sent: StreetInstanceWorkerJob[][] = [];
  const worker = {
    postMessage: (jobs: StreetInstanceWorkerJob[]) => sent.push(jobs),
    onmessage: undefined as ((event: { data: StreetInstanceReply }) => void) | undefined,
  };
  const preparation = new StreetVisibleInstances(
    () => {},
    () => worker as unknown as Worker,
  );
  const geometry = {};
  const poses = new Float32Array((80 * 1024) / Float32Array.BYTES_PER_ELEMENT);
  poses.set([1, 2, 3, 4, 5, 6]);
  const initial = [{ first: 0, count: 1 }];
  preparation.stage(geometry, poses, 2, initial);
  preparation.submit();
  const cache = new Map();
  const first = prepareStreetInstanceBatch(sent[0], cache);
  worker.onmessage!({ data: { data: first.data, workerMilliseconds: 0 } });

  preparation.stage(geometry, poses, 2, [{ first: 0, count: poses.length / 2 }], {
    frame: 1,
    time: 65,
  });
  preparation.submit();
  expect(sent).toHaveLength(1);
  expect(preparation.stats.motionBudgetRejectedSelections).toBe(1);

  const small = [
    { first: 2, count: 1 },
    { first: 0, count: 1 },
  ];
  for (let frame = 2; frame <= 4; frame++)
    preparation.stage(geometry, poses, 2, small, { frame, time: frame * 65 });
  preparation.submit();
  expect(sent[1]).toEqual([{ source: 0, stride: 2, ranges: small }]);
  const second = prepareStreetInstanceBatch(sent[1], cache);
  worker.onmessage!({ data: { data: second.data, workerMilliseconds: 0 } });
  expect(preparation.get(geometry, poses, 2, small)?.data).toEqual(Float32Array.from([5, 6, 1, 2]));
  expect(preparation.stats.inputBytes).toBe(poses.byteLength);
  expect(preparation.stats.motionInputBytes).toBe(0);
});

test("settled batches can pack many small selections of large cached sources", () => {
  const sent: StreetInstanceWorkerJob[][] = [];
  const worker = {
    postMessage: (jobs: StreetInstanceWorkerJob[]) => sent.push(jobs),
    onmessage: undefined as ((event: { data: StreetInstanceReply }) => void) | undefined,
  };
  const preparation = new StreetVisibleInstances(
    () => {},
    () => worker as unknown as Worker,
  );
  const geometries = [{}, {}];
  const poses = new Float32Array((192 * 1024) / Float32Array.BYTES_PER_ELEMENT);
  poses.set([1, 2, 3, 4, 5, 6]);
  const selected = [
    { first: 2, count: 1 },
    { first: 0, count: 1 },
  ];
  const cache = new Map();
  const reply = () => {
    const { data, evictedSources } = prepareStreetInstanceBatch(sent.at(-1)!, cache);
    worker.onmessage!({ data: { data, evictedSources, workerMilliseconds: 0 } });
  };
  preparation.stage(geometries[0], poses, 2, selected);
  preparation.submit();
  reply();

  for (const geometry of geometries) preparation.stage(geometry, poses, 2, selected);
  preparation.submit();
  expect(sent[1].map((job) => job.poses)).toEqual([undefined, undefined]);
  reply();
  for (const geometry of geometries)
    expect(preparation.get(geometry, poses, 2, selected)?.data).toEqual(
      Float32Array.from([5, 6, 1, 2]),
    );
  expect(preparation.stats.inputBytes).toBe(poses.byteLength);
});

test("stopping drops ready and pending poses and can restart without accepting old replies", () => {
  let wakes = 0;
  const workers: ReturnType<typeof makeWorker>[] = [];
  function makeWorker() {
    const sent: StreetInstanceWorkerJob[][] = [];
    return {
      sent,
      closed: false,
      sources: new Map(),
      postMessage: (jobs: StreetInstanceWorkerJob[]) => sent.push(jobs),
      terminate() {
        this.closed = true;
      },
      onmessage: undefined as ((event: { data: StreetInstanceReply }) => void) | undefined,
    };
  }
  const prep = new StreetVisibleInstances(
    () => wakes++,
    () => {
      const worker = makeWorker();
      workers.push(worker);
      return worker as unknown as Worker;
    },
  );
  const geometry = {};
  const poses = Float32Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
  const ranges = [
    { first: 0, count: 1 },
    { first: 3, count: 1 },
  ];
  const stage = (key: object) => {
    prep.stage(key, poses, 2, ranges);
    prep.submit();
  };
  const reply = (worker: number, batch: number) => {
    const sender = workers[worker];
    const packed = prepareStreetInstanceBatch(sender.sent[batch], sender.sources);
    sender.onmessage!({
      data: {
        data: packed.data,
        workerMilliseconds: 0,
      },
    });
  };
  stage(geometry);
  reply(0, 0);
  expect(prep.get(geometry, poses, 2, ranges)).toBeDefined();
  stage({});
  prep.stop();
  expect(workers[0].closed).toBe(true);
  expect(prep.get(geometry, poses, 2, ranges)).toBeUndefined();
  stage(geometry);
  reply(0, 1);
  expect(wakes).toBe(1);
  expect(prep.get(geometry, poses, 2, ranges)).toBeUndefined();
  reply(1, 0);
  expect(wakes).toBe(2);
  expect(prep.get(geometry, poses, 2, ranges)?.data).toEqual(Float32Array.from([1, 2, 7, 8]));
  expect(prep.stats.jobs).toBe(3);
  prep.dispose();
});

test("repeated immutable sources avoid cloning and a worker miss restores the full input", () => {
  const sent: StreetInstanceWorkerJob[][] = [];
  const fake = {
    postMessage: (jobs: StreetInstanceWorkerJob[]) => sent.push(jobs),
    onmessage: undefined as ((event: { data: StreetInstanceReply }) => void) | undefined,
  };
  const preparation = new StreetVisibleInstances(
    () => {},
    () => fake as unknown as Worker,
  );
  const geometry = {};
  const poses = Float32Array.from([1, 2, 3, 4, 5, 6]);
  const first = [
    { first: 0, count: 1 },
    { first: 2, count: 1 },
  ];
  const second = [
    { first: 2, count: 1 },
    { first: 1, count: 1 },
  ];
  const sources = new Map();
  const send = (ranges: typeof first) => {
    preparation.stage(geometry, poses, 2, ranges);
    preparation.submit();
    return sent.at(-1)![0];
  };
  const reply = (job: StreetInstanceWorkerJob) => {
    const output = prepareStreetInstanceBatch([job], sources);
    fake.onmessage!({ data: { data: output.data, workerMilliseconds: 0 } });
  };

  const initial = send(first);
  expect(initial.poses).toBe(poses);
  reply(initial);
  const reused = send(second);
  expect(reused.poses).toBeUndefined();
  expect(reused.source).toBe(initial.source);
  reply(reused);
  expect(preparation.get(geometry, poses, 2, second)?.data).toEqual(
    Float32Array.from([5, 6, 3, 4]),
  );
  expect(preparation.get(geometry, poses, 2, first)).toBeUndefined();

  sources.clear();
  reply(send(first));
  expect(preparation.get(geometry, poses, 2, first)).toBeUndefined();
  const recovered = send(first);
  expect(recovered.poses).toBe(poses);
  reply(recovered);
  expect(preparation.get(geometry, poses, 2, first)?.data).toEqual(Float32Array.from([1, 2, 5, 6]));
  expect(preparation.stats.inputBytes).toBe(2 * poses.byteLength);
  expect(preparation.stats.reusedSourceBytes).toBe(2 * poses.byteLength);
});

test("interleaved sources stay reusable until budget eviction, then send full data again", () => {
  const messages: StreetInstanceWorkerJob[][] = [];
  const worker = {
    postMessage: (jobs: StreetInstanceWorkerJob[]) => messages.push(jobs),
    onmessage: undefined as ((event: { data: StreetInstanceReply }) => void) | undefined,
  };
  const prep = new StreetVisibleInstances(
    () => {},
    () => worker as unknown as Worker,
  );
  const cache = new Map();
  const a = Float32Array.of(1, 2, 3, 4);
  const b = Float32Array.of(5, 6, 7, 8);
  const c = Float32Array.of(9, 10, 11, 12);
  const ranges = [
    { first: 1, count: 1 },
    { first: 0, count: 1 },
  ];
  const geometry = {};
  const send = (poses: Float32Array<ArrayBuffer>) => {
    prep.stage(geometry, poses, 2, ranges);
    prep.submit();
    const jobs = messages.at(-1)!;
    const result = prepareStreetInstanceBatch(jobs, cache, 2 * a.byteLength);
    worker.onmessage!({ data: { ...result, workerMilliseconds: 0 } });
    return { job: jobs[0], evicted: result.evictedSources };
  };

  const first = send(a);
  const second = send(b);
  expect(send(a).job).toEqual({ source: first.job.source, stride: 2, ranges });
  expect(prep.get(geometry, a, 2, ranges)?.data).toEqual(Float32Array.of(3, 4, 1, 2));
  expect(send(c).evicted).toEqual([second.job.source]);
  expect(send(b).job.poses).toBe(b);
  expect(prep.get(geometry, b, 2, ranges)?.data).toEqual(Float32Array.of(7, 8, 5, 6));
  expect(cache.size).toBe(2);
  expect(prep.stats.reusedSourceBytes).toBe(a.byteLength);
  expect(prep.stats.inputBytes).toBe(4 * a.byteLength);
});

test("a long-lived cache hit does not expand the moving preparation budget", () => {
  const messages: StreetInstanceWorkerJob[][] = [];
  const worker = {
    postMessage: (jobs: StreetInstanceWorkerJob[]) => messages.push(jobs),
    onmessage: undefined as ((event: { data: StreetInstanceReply }) => void) | undefined,
  };
  const prep = new StreetVisibleInstances(
    () => {},
    () => worker as unknown as Worker,
  );
  const cache = new Map();
  const a = {};
  const b = {};
  const large = new Float32Array((80 * 1024) / Float32Array.BYTES_PER_ELEMENT);
  const small = Float32Array.of(1, 2, 3, 4);
  const ranges = [
    { first: 1, count: 1 },
    { first: 0, count: 1 },
  ];
  const finish = () => {
    const result = prepareStreetInstanceBatch(messages.at(-1)!, cache);
    worker.onmessage!({ data: { ...result, workerMilliseconds: 0 } });
  };
  prep.stage(a, large, 2, ranges);
  prep.submit();
  finish();
  prep.stage(b, small, 2, ranges);
  prep.submit();
  finish();

  for (let frame = 1; frame <= 3; frame++) {
    prep.stage(a, large, 2, ranges, { frame, time: frame * 65 });
    prep.submit();
  }
  expect(messages).toHaveLength(2);
  expect(prep.stats.motionBudgetRejectedSelections).toBe(3);

  prep.stage(a, large, 2, ranges);
  prep.submit();
  expect(messages).toHaveLength(3);
  expect(messages[2][0]).toEqual({ source: messages[0][0].source, stride: 2, ranges });
  finish();
});
