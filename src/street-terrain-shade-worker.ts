import type { StreetPipelineConnection } from "./street-pipeline-trace";
import { shadeSectorTerrainPage, type PreparedSectorPage } from "./street-dynamic-terrain";
import { openStreetPipelineTrace, type StreetPipelineTrace } from "./street-pipeline-trace";
import type { StreetTextureImage } from "./street-terrain-material";

export type ShadeJob = { page: PreparedSectorPage; pipelineTrace?: StreetPipelineConnection };
export type ShadeResult = { image: StreetTextureImage | null } | { failed: true };

const worker = self as unknown as DedicatedWorkerGlobalScope;
let trace: StreetPipelineTrace | undefined;
worker.onmessage = ({ data }: MessageEvent<ShadeJob>) => {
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
