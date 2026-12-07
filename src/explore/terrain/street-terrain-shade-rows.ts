import type { ComposedTerrainPixels, PreparedComposedPage } from "./street-dynamic-terrain";
import { finishComposedTerrainPage, shadeComposedTerrainPixels } from "./street-dynamic-terrain";
import { streetParallelTerrainShade } from "../streaming/street-capacity-constants";
import type {
  StreetPipelineConnection,
  StreetPipelineTrace,
} from "../inspection/street-pipeline-trace";
import { reportStoppedExploreWorker } from "../inspection/street-worker-tracing";

const lane = "Center shade worker";

export type TerrainShadeRowsJob = {
  kind: "composedRows";
  page: PreparedComposedPage;
  start: number;
  end: number;
  pipelineTrace?: StreetPipelineConnection;
};

export type TerrainShadeRowsResult = { pixels: ComposedTerrainPixels | null } | { failed: true };

export function composedShadeSplit({ covered, side }: PreparedComposedPage) {
  let pixels = 0;
  for (const coverage of covered) pixels += coverage;
  if (pixels < streetParallelTerrainShade.minimumCoveredPixels) return 0;

  // Balance the covered work at a row boundary. Empty rows cost little to shade.
  const midpoint = pixels / 2;
  let shaded = 0;
  for (let p = 0; p < covered.length; p += side) {
    for (let i = p; i < p + side; i++) shaded += covered[i];
    if (shaded >= midpoint) return p + side;
  }
  return 0;
}

function handoffBytes(page: PreparedComposedPage) {
  const buffers = new Set<ArrayBuffer>();
  function visit(value: unknown) {
    if (!value || typeof value !== "object") return;
    if (ArrayBuffer.isView(value)) {
      if (value.buffer instanceof ArrayBuffer) buffers.add(value.buffer);
      return;
    }
    if (value instanceof Map) {
      for (const item of value.values()) visit(item);
      return;
    }
    for (const item of Object.values(value)) visit(item);
  }
  visit(page);
  let bytes = 0;
  for (const buffer of buffers) bytes += buffer.byteLength;
  return bytes;
}

export function openTerrainShadeRows(
  pipelineTrace: StreetPipelineConnection | undefined,
  trace: StreetPipelineTrace | undefined,
) {
  const worker = new Worker(new URL("./street-terrain-shade-worker.js", import.meta.url), {
    type: "module",
  });
  let pending: ReturnType<typeof Promise.withResolvers<ComposedTerrainPixels | null>> | undefined;
  let active = true;
  const stop = () => {
    if (!active) return;
    active = false;
    worker.terminate();
    reportStoppedExploreWorker(pipelineTrace, lane);
    pending?.reject(new Error("Terrain shade worker stopped"));
    pending = undefined;
  };
  worker.onerror = (event) => {
    event.preventDefault();
    stop();
  };
  worker.onmessageerror = stop;
  worker.onmessage = ({ data }: MessageEvent<TerrainShadeRowsResult>) => {
    if ("failed" in data) pending?.reject(new Error("Terrain row shading failed"));
    else pending?.resolve(data.pixels);
    pending = undefined;
  };
  return async (page: PreparedComposedPage) => {
    const label = page.source.control.id;
    const shade = (end: number) => {
      const endShade = trace?.("Shade page pixels", label);
      try {
        return shadeComposedTerrainPixels(page, 0, end);
      } finally {
        endShade?.();
      }
    };
    const length = page.covered.length;
    const split = active && !pending ? composedShadeSplit(page) : 0;
    if (!split || split === length) return finishComposedTerrainPage(page, shade(length));
    const preparedBytes = handoffBytes(page);
    if (preparedBytes > streetParallelTerrainShade.maximumHandoffBytes) {
      if (trace?.enabled) trace("Shade handoff exceeds budget", `${label} · ${preparedBytes} B`)();
      return finishComposedTerrainPage(page, shade(length));
    }

    const result = Promise.withResolvers<ComposedTerrainPixels | null>();
    const endPost = trace?.enabled
      ? trace("Post shade inputs", `${label} · ${preparedBytes} B`)
      : undefined;
    try {
      worker.postMessage({
        kind: "composedRows",
        page,
        start: split,
        end: length,
        pipelineTrace,
      } satisfies TerrainShadeRowsJob);
    } catch {
      endPost?.();
      return finishComposedTerrainPage(page, shade(length));
    }
    endPost?.();
    pending = result;
    const received = result.promise.then(
      (pixels) => ({ pixels }),
      () => ({ failed: true as const }),
    );
    const head = shade(split);
    const endWait = trace?.("Wait for shade rows", label);
    const tail = await received.finally(endWait);
    if ("failed" in tail) {
      return finishComposedTerrainPage(page, shade(length));
    }
    if (!head || !tail.pixels) return null;

    const endMerge = trace?.("Merge shade rows", label);
    try {
      return finishComposedTerrainPage(page, mergeComposedTerrainPixels(head, tail.pixels));
    } finally {
      endMerge?.();
    }
  };
}

export function mergeComposedTerrainPixels(
  head: ComposedTerrainPixels,
  tail: ComposedTerrainPixels,
): ComposedTerrainPixels {
  const rgba = new Uint8ClampedArray(head.rgba.length + tail.rgba.length);
  rgba.set(head.rgba);
  rgba.set(tail.rgba, head.rgba.length);
  const firstNormal = head.detailNormal;
  const lastNormal = tail.detailNormal;
  let detailNormal: Uint8Array<ArrayBuffer> | undefined;
  if (firstNormal && lastNormal) {
    detailNormal = new Uint8Array(firstNormal.length + lastNormal.length);
    detailNormal.set(firstNormal);
    detailNormal.set(lastNormal, firstNormal.length);
  }
  return { rgba, detailNormal };
}
