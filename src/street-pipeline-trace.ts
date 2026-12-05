export const streetPipelineLanes = [
  "Renderer",
  "Scene worker",
  "Materials worker",
  "GPU samples",
  "Archive reader",
  "Texture decoder",
  "Center decoder",
  "Terrain bake",
  "Center bake",
  "Bake helper",
] as const;
export type StreetPipelineLane =
  | (typeof streetPipelineLanes)[number]
  | "Native catalog worker"
  | "Index writer"
  | "Cloud assets worker"
  | "Ocean worker"
  | "Visible instances worker"
  | "Shadow receivers worker"
  | "Terrain lips worker"
  | `Graphics worker ${number}`
  | `Index scan worker ${number}`;
// These describe the instrumentation boundary, not CPU utilization or device time.
export const streetPipelineActivity = {
  "Dispatch page": "work",
  "Receive terrain page": "work",
  "Prepare terrain page": "dependency",
  "Wait for page worker": "in-flight",
  "Asset cache lookup": "dependency",
  "Cache key inventory": "dependency",
  "IndexedDB result": "dependency",
  "Cache hit": "work",
  "Read archive directly": "in-flight",
  "Load scene geometry": "in-flight",
  "Read vegetation mesh": "in-flight",
  "Load material texture": "in-flight",
  "Install scene meshes": "work",
  "Prepare frame": "work",
  "Plan visible textures": "work",
  "Submit frame": "work",
  "GPU queue drain": "in-flight",
  "GPU duration at readback": "work",
  "Pack and upload mesh": "work",
  "Read mesh graphics": "in-flight",
  "Scan archive catalog": "in-flight",
  "Scan index segment": "in-flight",
  "Pack index": "in-flight",
  "Load cloud assets": "in-flight",
  "Load ocean spectrum": "in-flight",
  "Simulate ocean waves": "work",
  "Cull and pack instances": "work",
  "Collect shadow receivers": "work",
  "Find terrain lips": "work",
  "Apply page order": "work",
  "Forward range bytes": "work",
  "Decode BC pixels": "work",
  "Scan sector layer coverage": "work",
  "Shade page pixels": "work",
  "Post shade inputs": "work",
  "Install page inputs": "work",
  "Install material inputs": "work",
  "Submit texture upload": "work",
  "Read range": "in-flight",
  "Resolve and decode": "in-flight",
  "Worker handoff": "in-flight",
  "Read queued": "queue",
  "Wait for input slot": "queue",
  "Wait for bake slot": "queue",
  "Wait to submit page": "queue",
  "Wait for archive": "dependency",
  "Wait for decode": "dependency",
  "Wait for local layers": "dependency",
  "Wait for sector index": "dependency",
  "Wait for sector layers": "dependency",
  "Wait for shade helper": "dependency",
  "Wait for page": "dependency",
  "Wait for material": "dependency",
  "Page job": "lifetime",
} as const;
export type StreetPipelineStage = keyof typeof streetPipelineActivity;

export type StreetPipelineQueue =
  | { queue: "worker"; lane: StreetPipelineLane; state: "idle" | "active" | "stopped" }
  | {
      queue: "archive";
      state: "no-requests" | "reading" | "reader-limit" | "foreground-reserved";
      active: number;
      activeBackground: number;
      queued: number;
      queuedForeground: number;
      readLimit: number;
      backgroundLimit: number;
      activeBytes: number;
      queuedBytes: number;
      readBytes: number;
      rangeRequests: number;
      joinedRequests: number;
    }
  | {
      queue: "bake";
      state: "idle" | "preparing-inputs" | "ready" | "shading";
      waitingInputs: number;
      preparing: number;
      inputLimit: number;
      ready: number;
      helper?: "idle" | "assigned";
    }
  | {
      queue: "visible-pages";
      planned: number;
      waitingToSubmit: number;
      pending: number;
      pageLimit: number;
    };
export type StreetPipelineQueueEvent = StreetPipelineQueue & { kind: "queue"; at: number };
export type StreetPipelineDecodeResult = { mipPolicy: "base" | "full" } & (
  | { result: "missing" | "failed" }
  | {
      result: "decoded";
      width: number;
      height: number;
      baseLevelOnly: boolean;
      authoredMipLevels: number;
      transferBytes: number;
    }
);
export type StreetPipelineEvent =
  | { id: string; at: number; lane: StreetPipelineLane; stage: StreetPipelineStage; label: string }
  | { id: string; at: number; decode?: StreetPipelineDecodeResult }
  | StreetPipelineQueueEvent;
export type StreetPipelineConnection = { channel: string; enabled: boolean };
export type StreetPipelineMessage =
  | StreetPipelineEvent
  | { kind: "trace-config"; enabled: boolean }
  | { kind: "trace-config-request" };

export type StreetPipelineTrace = ((
  stage: StreetPipelineStage,
  label: string,
  at?: number,
) => (decode?: StreetPipelineDecodeResult) => void) & {
  readonly enabled?: boolean;
  snapshot?: (queue: StreetPipelineQueue) => void;
};
export let streetWorkerActivityTrace: StreetPipelineTrace | undefined;
export function setStreetWorkerActivityTrace(trace: StreetPipelineTrace | undefined) {
  streetWorkerActivityTrace = trace;
}
export let streetGpuTrace: StreetPipelineTrace | undefined;
export function setStreetGpuTrace(trace: StreetPipelineTrace | undefined) {
  streetGpuTrace = trace;
}

export let streetRendererTrace: StreetPipelineTrace | undefined;
export function setStreetRendererTrace(trace: StreetPipelineTrace | undefined) {
  streetRendererTrace = trace;
}

export function streetPipelineClock() {
  return performance.timeOrigin + performance.now();
}

export function openStreetPipelineTrace(
  connection: StreetPipelineConnection | undefined,
  lane: StreetPipelineLane,
  onEnable?: () => void,
): StreetPipelineTrace | undefined {
  if (!connection) return;
  try {
    const channel = new BroadcastChannel(connection.channel);
    const prefix = crypto.randomUUID();
    let serial = 0;
    let enabled = connection.enabled;
    let generation = 0;
    let previousQueue: string | undefined;
    channel.onmessage = ({ data }: MessageEvent<StreetPipelineMessage>) => {
      if (!("kind" in data) || data.kind !== "trace-config" || data.enabled === enabled) return;
      enabled = data.enabled;
      connection.enabled = enabled;
      generation++;
      previousQueue = undefined;
      if (enabled) onEnable?.();
    };
    channel.postMessage({ kind: "trace-config-request" } satisfies StreetPipelineMessage);
    const inactive = () => {};
    const trace: StreetPipelineTrace = (stage, label, at) => {
      if (!enabled) return inactive;
      const startedIn = generation;
      const id = prefix + ":" + ++serial;
      channel.postMessage({
        id,
        lane,
        stage,
        label,
        at: at ?? streetPipelineClock(),
      } satisfies StreetPipelineEvent);
      return (decode) => {
        if (!enabled || generation !== startedIn) return;
        channel.postMessage({
          id,
          at: streetPipelineClock(),
          ...(decode && { decode }),
        } satisfies StreetPipelineEvent);
      };
    };
    Object.defineProperty(trace, "enabled", { get: () => enabled });
    trace.snapshot = (queue) => {
      if (!enabled) return;
      const signature = JSON.stringify(queue);
      if (signature === previousQueue) return;
      previousQueue = signature;
      channel.postMessage({
        ...queue,
        kind: "queue",
        at: streetPipelineClock(),
      } satisfies StreetPipelineQueueEvent);
    };
    return trace;
  } catch {
    return;
  }
}
