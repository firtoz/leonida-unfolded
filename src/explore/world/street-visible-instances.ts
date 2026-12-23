import { traceExploreWorker } from "../inspection/street-worker-tracing";
import type { StreetStreamView } from "../streaming/street-priority";
import { streetWebgpuInstancePreparation as settings } from "../webgpu/street-webgpu-constants";

export type StreetInstanceRange = Readonly<{ first: number; count: number }>;

export type StreetInstanceJob = {
  poses: Float32Array<ArrayBuffer>;
  stride: number;
  ranges: readonly StreetInstanceRange[];
};

export type StreetInstanceWorkerJob = Pick<StreetInstanceJob, "stride" | "ranges"> & {
  source: number;
  poses?: StreetInstanceJob["poses"];
};

export type StreetInstanceReply = {
  data: (Float32Array<ArrayBuffer> | null)[];
  evictedSources?: number[];
  workerMilliseconds: number;
};

type PreparedJob = StreetInstanceJob & { data: Float32Array<ArrayBuffer> };
type StagedJob = StreetInstanceJob & { moving: boolean; budgetBytes: number };
export type StreetInstanceMotionSample = Readonly<{ frame: number; time: number }>;
type ObservedSelection = {
  poses: StreetInstanceJob["poses"];
  stride: number;
  packedRanges: Uint32Array;
  frame: number;
  consecutiveFrames: number;
  firstSeen: number;
};

export function sameStreetInstanceRanges(
  left: readonly StreetInstanceRange[],
  right: readonly StreetInstanceRange[],
) {
  return (
    left.length === right.length &&
    left.every(
      ({ first, count }, index) => first === right[index].first && count === right[index].count,
    )
  );
}

export function prepareStreetInstanceRange({ poses, stride, ranges }: StreetInstanceJob) {
  if (!Number.isSafeInteger(stride) || stride <= 0 || poses.length % stride) return null;
  const instances = poses.length / stride;
  let count = 0;
  for (const { first, count: length } of ranges) {
    if (
      !Number.isSafeInteger(first) ||
      !Number.isSafeInteger(length) ||
      first < 0 ||
      length <= 0 ||
      first > instances - length
    )
      return null;
    count += length;
    if (count > instances) return null;
  }
  if (!count) return null;
  const data = new Float32Array(count * stride);
  let offset = 0;
  for (const { first, count: length } of ranges) {
    const begin = first * stride;
    const words = length * stride;
    data.set(poses.subarray(begin, begin + words), offset);
    offset += words;
  }
  return data;
}

export function prepareStreetInstanceBatch(
  jobs: readonly StreetInstanceWorkerJob[],
  cache: Map<number, StreetInstanceJob["poses"]>,
  cacheBytes: number = settings.workerSourceCacheBytes,
) {
  const sources = jobs.map(({ source, poses }) => poses ?? cache.get(source));
  const data = jobs.map(({ stride, ranges }, index) => {
    const poses = sources[index];
    return poses ? prepareStreetInstanceRange({ poses, stride, ranges }) : null;
  });
  // Resolve the whole batch before evicting a source referenced by a later job.
  for (const [index, poses] of sources.entries()) {
    if (!poses) continue;
    const { source } = jobs[index];
    cache.delete(source);
    cache.set(source, poses);
  }
  let bytes = 0;
  for (const poses of cache.values()) bytes += poses.byteLength;
  const evictedSources: number[] = [];
  for (const [source, poses] of cache) {
    if (bytes <= cacheBytes && cache.size <= settings.workerSourceCacheEntries) break;
    bytes -= poses.byteLength;
    cache.delete(source);
    evictedSources.push(source);
  }
  return { data, evictedSources };
}

export function mayPrepareStreetInstanceRanges(
  camera: StreetStreamView,
  stationary: boolean,
  previous?: { camera: StreetStreamView; time: number },
  time = performance.now(),
) {
  if (!previous) return stationary;
  const prior = previous.camera;
  // Projection changes can replace the visible ranges without moving the eye.
  if (
    camera.fov !== prior.fov ||
    camera.aspect !== prior.aspect ||
    camera.pixelHeight !== prior.pixelHeight ||
    camera.nearPlane !== prior.nearPlane ||
    camera.farPlane !== prior.farPlane
  )
    return false;
  if (stationary) return true;
  const milliseconds = time - previous.time;
  if (milliseconds <= 0 || milliseconds > settings.maximumSampleMilliseconds) return false;
  const seconds = milliseconds / 1000;
  const { eye, yaw, pitch } = camera;
  const [x, y, z] = previous.camera.eye;
  const distanceSquared = (eye[0] - x) ** 2 + (eye[1] - y) ** 2 + (eye[2] - z) ** 2;
  const directionDot =
    Math.sin(pitch) * Math.sin(prior.pitch) +
    Math.cos(pitch) * Math.cos(prior.pitch) * Math.cos(yaw - prior.yaw);
  return (
    distanceSquared <= (seconds * settings.maximumSpeedMetersPerSecond) ** 2 &&
    directionDot >= Math.cos(seconds * settings.maximumTurnRadiansPerSecond)
  );
}

function startWorker() {
  const path = import.meta.hot
    ? "./street-visible-instances.worker.ts"
    : "./street-visible-instances-worker.js";
  return traceExploreWorker(
    new Worker(new URL(path, import.meta.url), { type: "module" }),
    "Visible instances worker",
  );
}

// Renderer identities stay on the render thread. The worker receives immutable jobs
// and returns in dispatch order. Only an exact match can replace ordinary draws.
export class StreetVisibleInstances<Geometry extends object> {
  private worker?: Worker;
  private unavailable = false;
  private staged = new Map<Geometry, StagedJob>();
  private observations = new WeakMap<Geometry, ObservedSelection>();
  private ready = new Map<Geometry, PreparedJob>();
  private sourceIds = new WeakMap<StreetInstanceJob["poses"], number>();
  private cachedSources = new Set<number>();
  private previousBatchSources = new Set<number>();
  private nextSourceId = 0;
  private pending?: {
    jobs: (readonly [Geometry, StreetInstanceJob] | undefined)[];
    start: number;
  };
  private stagedBytes = 0;
  readonly stats = {
    batches: 0,
    jobs: 0,
    inputBytes: 0,
    reusedSourceBytes: 0,
    motionInputBytes: 0,
    motionUnstableSelections: 0,
    motionBudgetRejectedSelections: 0,
    outputBytes: 0,
    workerMilliseconds: 0,
    roundTripMilliseconds: 0,
  };

  constructor(
    private readonly wake: () => void,
    private readonly makeWorker = startWorker,
  ) {}

  get(
    geometry: Geometry,
    poses: StreetInstanceJob["poses"],
    stride: number,
    ranges: readonly StreetInstanceRange[],
  ) {
    const packet = this.ready.get(geometry);
    return packet &&
      packet.poses === poses &&
      packet.stride === stride &&
      sameStreetInstanceRanges(packet.ranges, ranges)
      ? packet
      : undefined;
  }

  stage(
    geometry: Geometry,
    poses: StreetInstanceJob["poses"],
    stride: number,
    ranges: readonly StreetInstanceRange[],
    motion?: StreetInstanceMotionSample,
  ) {
    if (
      this.unavailable ||
      this.staged.has(geometry) ||
      ranges.length > settings.maximumRangesPerJob ||
      // Structured clone would copy the entire backing buffer of a subarray.
      poses.byteLength !== poses.buffer.byteLength ||
      !poses.length
    )
      return;
    const source = this.sourceIds.get(poses);
    const cached = source !== undefined && this.cachedSources.has(source);
    let budgetBytes = poses.byteLength;
    // The settled camera can fill its batch with more selections once their
    // backing poses have reached the worker. Charge for the reply instead.
    if (cached && (!motion || this.previousBatchSources.has(source))) {
      const instances = ranges.reduce((total, range) => total + range.count, 0);
      budgetBytes = instances * stride * Float32Array.BYTES_PER_ELEMENT;
      if (!Number.isSafeInteger(budgetBytes) || budgetBytes <= 0 || budgetBytes > poses.byteLength)
        return;
    }
    if (motion) {
      // Observe even while a worker batch is busy. A stationary or fast frame
      // does not count toward a consecutive series of eligible moving frames.
      if (budgetBytes > settings.movingInputBytesPerBatch) {
        this.stats.motionBudgetRejectedSelections++;
        return;
      }
      if (!this.stableForMotion(geometry, poses, stride, ranges, motion)) return;
    }
    if (this.pending || this.staged.size >= settings.jobsPerBatch) return;
    const maximumBytes = motion
      ? settings.movingInputBytesPerBatch
      : settings.maximumInputBytesPerBatch;
    if (this.stagedBytes + budgetBytes > maximumBytes) {
      if (motion) this.stats.motionBudgetRejectedSelections++;
      return;
    }
    this.staged.set(geometry, {
      poses,
      stride,
      ranges: ranges.map(({ first, count }) => ({ first, count })),
      moving: Boolean(motion),
      budgetBytes,
    });
    this.stagedBytes += budgetBytes;
  }

  private stableForMotion(
    geometry: Geometry,
    poses: StreetInstanceJob["poses"],
    stride: number,
    ranges: readonly StreetInstanceRange[],
    { frame, time }: StreetInstanceMotionSample,
  ) {
    const previous = this.observations.get(geometry);
    const matches =
      previous?.poses === poses &&
      previous.stride === stride &&
      previous.packedRanges.length === ranges.length * 2 &&
      ranges.every(
        ({ first, count }, index) =>
          previous.packedRanges[index * 2] === first &&
          previous.packedRanges[index * 2 + 1] === count,
      );
    const matured = (observation: ObservedSelection) =>
      observation.consecutiveFrames >= settings.minimumMovingRangeFrames &&
      time - observation.firstSeen >= settings.movingRangeStabilityMilliseconds;
    if (previous?.frame === frame) return matches && matured(previous);
    if (matches && previous.frame + 1 === frame) {
      previous.frame = frame;
      previous.consecutiveFrames++;
      if (matured(previous)) return true;
    } else {
      const packedRanges =
        previous?.packedRanges.length === ranges.length * 2
          ? previous.packedRanges
          : new Uint32Array(ranges.length * 2);
      for (const [index, { first, count }] of ranges.entries()) {
        packedRanges[index * 2] = first;
        packedRanges[index * 2 + 1] = count;
      }
      this.observations.set(geometry, {
        poses,
        stride,
        packedRanges,
        frame,
        consecutiveFrames: 1,
        firstSeen: time,
      });
    }
    this.stats.motionUnstableSelections++;
    return false;
  }

  submit() {
    if (!this.staged.size || this.pending || this.unavailable) return;
    const jobs = [...this.staged];
    this.staged.clear();
    this.stagedBytes = 0;
    try {
      const worker = this.worker ?? this.connect();
      // Structured clone copies each backing buffer once in a single message.
      const clonedBuffers = new Map<ArrayBuffer, boolean>();
      const reusedBuffers = new Set<ArrayBuffer>();
      const messages = jobs.map(
        ([, { poses, stride, ranges, moving }]): StreetInstanceWorkerJob => {
          let source = this.sourceIds.get(poses);
          if (source === undefined) {
            source = this.nextSourceId++;
            this.sourceIds.set(poses, source);
          }
          if (this.cachedSources.has(source)) {
            reusedBuffers.add(poses.buffer);
            return { source, stride, ranges };
          }
          clonedBuffers.set(poses.buffer, moving || clonedBuffers.get(poses.buffer) === true);
          return { source, poses, stride, ranges };
        },
      );
      this.pending = { jobs, start: performance.now() };
      // The source stays resident on the renderer and is never transferred.
      worker.postMessage(messages);
      this.previousBatchSources.clear();
      for (const { source } of messages) {
        this.previousBatchSources.add(source);
        this.cachedSources.add(source);
      }
      for (const [buffer, moving] of clonedBuffers) {
        this.stats.inputBytes += buffer.byteLength;
        if (moving) this.stats.motionInputBytes += buffer.byteLength;
      }
      for (const buffer of reusedBuffers) {
        if (!clonedBuffers.has(buffer)) this.stats.reusedSourceBytes += buffer.byteLength;
      }
      this.stats.batches++;
      this.stats.jobs += jobs.length;
    } catch {
      this.dispose();
    }
  }

  forget(geometry: Geometry) {
    this.observations.delete(geometry);
    const staged = this.staged.get(geometry);
    if (staged) {
      this.stagedBytes -= staged.budgetBytes;
      this.staged.delete(geometry);
    }
    this.ready.delete(geometry);
    const jobs = this.pending?.jobs;
    const index = jobs?.findIndex((job) => job?.[0] === geometry);
    if (jobs && index !== undefined && index >= 0) jobs[index] = undefined;
  }

  consume(geometry: Geometry) {
    this.ready.delete(geometry);
  }

  stop() {
    const worker = this.worker;
    this.worker = undefined;
    worker?.terminate();
    this.pending = undefined;
    this.staged.clear();
    this.ready.clear();
    this.observations = new WeakMap();
    this.sourceIds = new WeakMap();
    this.cachedSources.clear();
    this.previousBatchSources.clear();
    this.nextSourceId = 0;
    this.stagedBytes = 0;
  }

  dispose() {
    this.unavailable = true;
    this.stop();
  }

  private connect() {
    const worker = this.makeWorker();
    this.worker = worker;
    worker.onmessage = ({ data: reply }: MessageEvent<StreetInstanceReply>) => {
      const pending = this.pending;
      if (this.worker !== worker || !pending) return;
      this.pending = undefined;
      if (
        !Array.isArray(reply?.data) ||
        reply.data.length !== pending.jobs.length ||
        !Number.isFinite(reply.workerMilliseconds) ||
        (reply.evictedSources !== undefined &&
          (!Array.isArray(reply.evictedSources) ||
            reply.evictedSources.some((source) => !Number.isSafeInteger(source) || source < 0)))
      ) {
        this.dispose();
        return;
      }
      this.stats.roundTripMilliseconds += performance.now() - pending.start;
      this.stats.workerMilliseconds += reply.workerMilliseconds;
      for (const source of reply.evictedSources ?? []) this.cachedSources.delete(source);
      this.ready.clear();
      for (const [index, job] of pending.jobs.entries()) {
        const data = reply.data[index];
        if (data instanceof Float32Array) this.stats.outputBytes += data.byteLength;
        if (!job) continue;
        const selection = job[1];
        const expectedWords =
          selection.ranges.reduce((total, range) => total + range.count, 0) * selection.stride;
        if (data instanceof Float32Array && data.length === expectedWords) {
          this.ready.set(job[0], { ...selection, data });
        } else this.cachedSources.delete(this.sourceIds.get(selection.poses)!);
      }
      if (this.ready.size) this.wake();
    };
    worker.onerror = (event) => {
      event.preventDefault();
      if (this.worker === worker) this.dispose();
    };
    worker.onmessageerror = () => {
      if (this.worker === worker) this.dispose();
    };
    return worker;
  }
}
