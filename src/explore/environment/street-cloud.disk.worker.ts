import {
  beginExploreWorkerJob,
  installExploreWorkerTrace,
  type WorkerTraceInit,
} from "../inspection/street-worker-tracing";
import { Archive } from "../../archives/archive.disk";
import { openRpf9Preparer, rpf9ExecutableName } from "../../archives/rpf9-prepare";
import { readCloudAssets, type StreetCloudAssets } from "./street-cloud-assets";

import { openStreetSystemTextures } from "../materials/street-system-textures.disk";
import { readStreetMotionField } from "../foliage/street-motion-field.disk";
import { readTerrainNoise } from "../materials/street-terrain-noise.disk";

const worker = self as unknown as DedicatedWorkerGlobalScope;
export type CloudAssetRequest = {
  textures: File;
  exe: File;
  names?: string[];
  plantMotion?: boolean;
  terrainNoise?: boolean;
};
export type CloudAssetReply = {
  assets?: StreetCloudAssets;
  motion?: Uint8Array<ArrayBuffer>;
  terrainNoise?: Uint8Array<ArrayBuffer>;
};
worker.onmessage = async ({ data }: MessageEvent<CloudAssetRequest | WorkerTraceInit>) => {
  if ("kind" in data) return installExploreWorkerTrace(data);
  const end = beginExploreWorkerJob("Load cloud assets", "Cloud maps");
  try {
    const prepare = await openRpf9Preparer(new Archive(rpf9ExecutableName, data.exe));
    // Reuse the system dictionary and any shared graphics pages. Each
    // optional input can be absent independently.
    const source = await openStreetSystemTextures(
      new Archive("textures.rpf", data.textures),
      prepare,
    );
    const [assets, motion, terrainNoise] = await Promise.all([
      data.names ? readCloudAssets(source, data.names).catch(() => undefined) : undefined,
      data.plantMotion ? readStreetMotionField(source).catch(() => undefined) : undefined,
      data.terrainNoise ? readTerrainNoise(source).catch(() => undefined) : undefined,
    ]);
    worker.postMessage({ assets, motion, terrainNoise } satisfies CloudAssetReply, [
      ...(assets
        ? [
            assets.noise.buffer,
            assets.shadowNoise.buffer,
            ...assets.maps.map((map) => map.bytes.buffer),
          ]
        : []),
      ...(motion ? [motion.buffer] : []),
      ...(terrainNoise ? [terrainNoise.buffer] : []),
    ]);
  } catch {
    worker.postMessage({} satisfies CloudAssetReply);
  } finally {
    end();
  }
};
