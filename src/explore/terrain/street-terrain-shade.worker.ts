import type { TerrainShadeRowsJob, TerrainShadeRowsResult } from "./street-terrain-shade-rows";
import {
  beginExploreWorkerJob,
  bindExploreWorkerTrace,
  reportExploreWorkerState,
} from "../inspection/street-worker-tracing";
import type { StreetPipelineConnection } from "../inspection/street-pipeline-trace";
import {
  shadeComposedTerrainPixels,
  shadeSectorTerrainPage,
  type PreparedSectorPage,
} from "./street-dynamic-terrain";
import {
  openStreetPipelineTrace,
  type StreetPipelineTrace,
} from "../inspection/street-pipeline-trace";
import type { StreetTextureImage } from "./street-terrain-material";

export type ShadeJob = { page: PreparedSectorPage; pipelineTrace?: StreetPipelineConnection };
export type ShadeResult = { image: StreetTextureImage | null } | { failed: true };

const worker = self as unknown as DedicatedWorkerGlobalScope;
let trace: StreetPipelineTrace | undefined;
worker.onmessage = ({ data }: MessageEvent<ShadeJob | TerrainShadeRowsJob>) => {
  if ("kind" in data) {
    if (!trace) {
      trace = openStreetPipelineTrace(
        data.pipelineTrace,
        "Center shade worker",
        reportExploreWorkerState,
      );
      bindExploreWorkerTrace(trace, "Center shade worker");
    }
    const end = beginExploreWorkerJob("Shade page pixels", data.page.source.control.id);
    try {
      const pixels = shadeComposedTerrainPixels(data.page, data.start, data.end);
      const transfer = pixels ? [pixels.rgba.buffer] : [];
      if (pixels?.detailNormal) transfer.push(pixels.detailNormal.buffer);
      worker.postMessage({ pixels } satisfies TerrainShadeRowsResult, transfer);
    } catch {
      worker.postMessage({ failed: true } satisfies TerrainShadeRowsResult);
    } finally {
      end();
    }
    return;
  }
  trace ??= openStreetPipelineTrace(data.pipelineTrace, "Bake helper");
  const end = trace?.("Shade page pixels", data.page.source.control.id);
  try {
    let image: StreetTextureImage | null;
    try {
      image = shadeSectorTerrainPage(data.page);
    } finally {
      end?.();
    }
    const transfer = image ? [image.rgba.buffer] : [];
    if (image?.detailNormal) transfer.push(image.detailNormal.buffer);
    if (image?.sectorRelief) transfer.push(image.sectorRelief.rgba.buffer);
    worker.postMessage({ image } satisfies ShadeResult, transfer);
  } catch {
    worker.postMessage({ failed: true } satisfies ShadeResult);
  }
};
