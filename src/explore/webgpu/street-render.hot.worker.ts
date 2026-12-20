import { StreetView, type StreetViewSource } from "../view/street-view";
import { StreetWebgpuPreview } from "./street-webgpu-preview";
import { streetWebgpuBindless } from "./street-webgpu-constants";
import {
  openStreetPipelineTrace,
  setStreetGpuTrace,
  setStreetRendererTrace,
} from "../inspection/street-pipeline-trace";
import { rendererReview } from "../inspection/street-renderer-review";
import {
  type StreetRenderRequest,
  type StreetRenderWorkerReply,
  type StreetRenderWorkerRequest,
} from "./street-render-worker-protocol";

const host = self as unknown as DedicatedWorkerGlobalScope;
const send = (message: StreetRenderWorkerReply, transfer?: Transferable[]) =>
  host.postMessage(message, transfer ?? []);
let view: StreetView | undefined;
let activeInput: { inputAt: number; receivedAt: number } | undefined;
let measureInput = false;

function request<K extends StreetRenderRequest>(
  method: K,
  ...args: Parameters<NonNullable<StreetViewSource[K]>>
) {
  send({ kind: "request", method, args } as StreetRenderWorkerReply);
}

function streamDepth(...args: Parameters<NonNullable<StreetViewSource["streamDepth"]>>) {
  const [depth] = args;
  const transfer = [depth?.tiles.solid?.buffer, depth?.tiles.values.buffer].filter(
    (buffer): buffer is ArrayBuffer => buffer instanceof ArrayBuffer,
  );
  send({ kind: "request", method: "streamDepth", args }, transfer);
}

host.onmessage = ({ data }: MessageEvent<StreetRenderWorkerRequest>) => {
  if (data.kind === "init") {
    Object.assign(rendererReview, data.review);
    const renderTrace = openStreetPipelineTrace(
      data.pipelineTrace && { ...data.pipelineTrace },
      "Render worker",
      () => setStreetRendererTrace(renderTrace),
      () => setStreetRendererTrace(undefined),
    );
    const gpuTrace = openStreetPipelineTrace(
      data.pipelineTrace && { ...data.pipelineTrace },
      "GPU samples",
      () => setStreetGpuTrace(gpuTrace),
      () => setStreetGpuTrace(undefined),
    );
    if (renderTrace?.enabled) setStreetRendererTrace(renderTrace);
    if (gpuTrace?.enabled) setStreetGpuTrace(gpuTrace);
    void (async () => {
      send({ kind: "startup", progress: { label: "Requesting a graphics adapter" } });
      const adapter = await StreetWebgpuPreview.requestCompatibleAdapter();
      const supportsBindless = adapter.features.has(streetWebgpuBindless.feature as GPUFeatureName);
      const interactive = !data.source.initialDestination?.frameSize && !data.review.active;
      const preview = await StreetWebgpuPreview.create(
        data.canvas,
        (message) => send({ kind: "error", message }),
        data.residency,
        adapter,
        data.bindless && supportsBindless,
        data.quality,
        (progress) => send({ kind: "startup", progress }),
        interactive ? () => view?.redraw() : undefined,
      );
      send({ kind: "startup", progress: { label: "Opening the scene" } });
      preview.interactiveWorker = interactive;
      preview.setWorkerFrameListener((submittedAt) => {
        send({
          kind: "frame",
          frame: { submittedAt, ...activeInput },
          presenting: preview.isPresenting,
        });
        activeInput = undefined;
      });
      view = new StreetView(
        undefined,
        {
          ...data.source,
          webgpuPreview: preview,
          request: (...args) => request("request", ...args),
          requestTexture: (...args) => request("requestTexture", ...args),
          requestNavigation: (...args) => request("requestNavigation", ...args),
          requestVegetation: (...args) => request("requestVegetation", ...args),
          streamView: (...args) => request("streamView", ...args),
          streamDepth,
          terrainPageOrder: (...args) => request("terrainPageOrder", ...args),
        },
        undefined,
        undefined,
        undefined,
        {
          minimap: data.minimap,
          onHud: (hud) => send({ kind: "hud", hud }),
        },
      );
      view.updateWorkerViewport(...data.viewport);
      view.updateWorkerActivity(...data.activity);
      send({
        kind: "ready",
        supportsBindless,
        usesBindless: preview.usesBindlessTextures,
        supportsDirectFoliageRays: preview.supportsDirectFoliageRays,
        supportsOverheadOcclusion: preview.supportsOverheadOcclusion,
        supportsLocalShadowDetail: preview.supportsLocalShadowDetail,
        preparesSkyFields: view.preparesSkyFields,
        pose: view.savePose(),
        destination: view.destination(),
      });
    })().catch((error: Error) => send({ kind: "error", message: error.message }));
    return;
  }

  const current = view;
  if (!current) return;
  switch (data.kind) {
    case "viewport":
      current.updateWorkerViewport(...data.size);
      break;
    case "activity":
      current.updateWorkerActivity(...data.state);
      break;
    case "input":
      if (measureInput && data.eventTime !== undefined)
        activeInput = {
          inputAt: data.eventTime,
          receivedAt: performance.timeOrigin + performance.now(),
        };
      current.workerInput(data.input);
      if (data.input.kind === "look") send({ kind: "lookConsumed" });
      break;
    case "measureInput":
      measureInput = data.enabled;
      if (!measureInput) activeInput = undefined;
      break;
    case "memory":
      current.setMemoryListener(
        data.enabled ? (sample) => send({ kind: "memory", sample }) : undefined,
      );
      break;
    case "drawCounts":
      current.setSceneDrawListener(
        data.enabled ? (counts) => send({ kind: "drawCounts", counts }) : undefined,
      );
      break;
    case "call":
      // Method and arguments are paired by the protocol's discriminated union.
      Reflect.apply(current[data.method], current, data.args);
      break;
  }
};
