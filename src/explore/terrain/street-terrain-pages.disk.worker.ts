import { levelData, storyPackPath } from "../../archives/level-packs";
import { supportsSharedTerrainWork } from "../streaming/street-capacity";
import {
  streetDeviceDefaults,
  streetParallelTerrainShade,
  streetTerrainBcpack,
} from "../streaming/street-capacity-constants";
import { openTerrainShadeRows } from "./street-terrain-shade-rows";
import { setTerrainBcpackExecutor } from "../../textures/bcpack";
import { terrainBcpackExecutor } from "./street-terrain-bcpack";
import { setTextureExpandedBlockCache } from "../../textures/texture-pack.disk";
import { TextureExpandedBlockCache } from "../../textures/texture-expanded-block-cache";
import {
  beginExploreWorkerJob,
  bindExploreWorkerTrace,
  reportExploreWorkerState,
  reportStoppedExploreWorker,
} from "../inspection/street-worker-tracing";
import {
  StreetTerrainScheduler,
  type AcquireTerrainShade,
  type OffloadSectorShade,
} from "./street-terrain-scheduler";
import {
  openStreetPipelineTrace,
  streetPipelineClock,
  type StreetPipelineConnection,
  type StreetPipelineDecodeResult,
  type StreetPipelineTrace,
} from "../inspection/street-pipeline-trace";
import { archiveReaderFromPort } from "../streaming/street-archive-reader";
import type { Event, Request } from "../../viewer/protocol";
import { rpf9ExecutableName } from "../../archives/rpf9-prepare";
import { StreetAssetCache } from "../assets/street-asset-cache.idb";
import type { DynamicTerrainSource } from "./street-dynamic-terrain";
import { StreetMaterialLoader } from "../materials/street-material-loader";
import { StreetNativeCatalog } from "../assets/street-native-catalog";
import type { ShadeJob, ShadeResult } from "./street-terrain-shade.worker";
import { setStreetTextureDecodeTrace } from "../materials/street-texture-decode-memory";
import type { StreetTerrainInput, StreetTextureImage } from "./street-terrain-material";
import { shareTerrainInput } from "./street-terrain-shared-input";

type TextureRequest = Extract<Request, { kind: "streetTexture" }>;
type TerrainDecodeRequest =
  | {
      kind: "openDecoder";
      files: Record<string, File>;
      readPort?: MessagePort;
      pipelineTrace?: StreetPipelineConnection;
      center?: boolean;
      share?: boolean;
    }
  | { kind: "shareShadeInputs"; enabled: boolean }
  | { kind: "decode"; ticket: number; id: string; baseOnly?: boolean };
type TerrainDecodeResult =
  | { ticket: number; image: StreetTerrainInput | null }
  | { ticket: number; failed: true };

function openTextureDecoder(
  files: Record<string, File>,
  readPort?: MessagePort,
  pipelineTrace?: StreetPipelineConnection,
  pageTrace?: StreetPipelineTrace,
  center?: boolean,
  share?: boolean,
) {
  const decoder = new Worker(new URL("./street-terrain-pages-worker.js", import.meta.url), {
    type: "module",
  });
  const pending = new Map<
    number,
    ReturnType<typeof Promise.withResolvers<StreetTerrainInput | null>>
  >();
  let active = true;
  let serial = 0;
  const stop = () => {
    if (!active) return;
    active = false;
    decoder.terminate();
    reportStoppedExploreWorker(
      pipelineTrace,
      center ? "Center decoder" : "Texture decoder",
      center ? "Center unpack" : "Terrain unpack",
    );
    for (const request of pending.values()) request.reject(new Error("Terrain decoder stopped"));
    pending.clear();
  };
  decoder.onmessage = ({ data }: MessageEvent<TerrainDecodeResult>) => {
    const request = pending.get(data.ticket);
    if (!request) return;
    pending.delete(data.ticket);
    if ("failed" in data) request.reject(new Error("Terrain input decode failed"));
    else request.resolve(data.image);
  };
  decoder.onerror = (event) => {
    event.preventDefault();
    stop();
  };
  decoder.onmessageerror = stop;
  try {
    decoder.postMessage(
      {
        kind: "openDecoder",
        files,
        readPort,
        pipelineTrace,
        center,
        share,
      } satisfies TerrainDecodeRequest,
      readPort ? [readPort] : [],
    );
  } catch (error) {
    stop();
    throw error;
  }
  const decode = (id: string, baseOnly?: boolean) => {
    if (!active) return Promise.reject(new Error("Terrain decoder unavailable"));
    const ticket = ++serial;
    const request = Promise.withResolvers<StreetTerrainInput | null>();
    pending.set(ticket, request);
    const endWait = pageTrace?.("Wait for decode", id);
    try {
      decoder.postMessage({ kind: "decode", ticket, id, baseOnly } satisfies TerrainDecodeRequest);
    } catch (error) {
      pending.delete(ticket);
      request.reject(error);
    }
    return endWait ? request.promise.finally(endWait) : request.promise;
  };
  return {
    decode,
    setShare(enabled: boolean) {
      if (active)
        decoder.postMessage({ kind: "shareShadeInputs", enabled } satisfies TerrainDecodeRequest);
    },
  };
}
function openShadeHelper(pipelineTrace?: StreetPipelineConnection) {
  const helper = new Worker(new URL("./street-terrain-shade-worker.js", import.meta.url), {
    type: "module",
  });
  let pending: ReturnType<typeof Promise.withResolvers<StreetTextureImage | null>> | undefined;
  let active = true;
  const stop = () => {
    active = false;
    helper.terminate();
    pending?.reject(new Error("Terrain shade helper stopped"));
    pending = undefined;
  };
  helper.onerror = (event) => {
    event.preventDefault();
    stop();
  };
  helper.onmessageerror = stop;
  helper.onmessage = ({ data }: MessageEvent<ShadeResult>) => {
    if ("failed" in data) pending?.reject(new Error("Terrain shade failed"));
    else pending?.resolve(data.image);
    pending = undefined;
  };
  const shade: OffloadSectorShade = async (page) => {
    if (!active || pending) throw new Error("Terrain shade helper unavailable");
    const result = Promise.withResolvers<StreetTextureImage | null>();
    // Keep decoded inputs attached in this worker, where active pages share them.
    const endCopy = trace?.("Post shade inputs", page.source.control.id);
    try {
      helper.postMessage({ page, pipelineTrace } satisfies ShadeJob);
    } finally {
      endCopy?.();
    }
    pending = result;
    return result.promise;
  };
  return { shade, stop };
}

export type TerrainPageWorkerRequest =
  | {
      kind: "open";
      files: Record<string, File>;
      cache: boolean;
      readPorts?: [MessagePort, MessagePort];
      pipelineTrace?: StreetPipelineConnection;
      center?: boolean;
      shadeHelper?: boolean;
    }
  | { kind: "prepare"; name: string }
  | { kind: "setShadeHelper"; enabled: boolean }
  | { kind: "pageOrder"; pages: readonly string[] }
  | {
      kind: "page";
      ticket: number;
      request: TextureRequest;
      source: DynamicTerrainSource;
      dispatchedAt?: number;
    };
export type TerrainPageWorkerResult = { ticket: number; event: Event; transfer: Transferable[] };

const worker = self as unknown as DedicatedWorkerGlobalScope;
let materials: StreetMaterialLoader | undefined;
let trace: StreetPipelineTrace | undefined;
let scheduler: StreetTerrainScheduler | undefined;
let catalog: StreetNativeCatalog | undefined;
let helper: ReturnType<typeof openShadeHelper> | undefined;
let pageTraceConnection: StreetPipelineConnection | undefined;
let centerShade: AcquireTerrainShade | undefined;
let shareDecodedInputs = false;
let decodeLane: ReturnType<typeof openTextureDecoder> | undefined;

function setShadeHelper(enabled: boolean) {
  if (!scheduler || enabled === Boolean(helper)) return;
  if (enabled) {
    try {
      helper = openShadeHelper(pageTraceConnection);
    } catch {
      // The ordinary worker can still shade every page.
    }
  } else {
    helper?.stop();
    helper = undefined;
  }
  scheduler.setOffload(helper?.shade);
  decodeLane?.setShare(Boolean(helper));
}
const readSector = (name: string) => catalog?.terrainMaterial(name) ?? Promise.resolve(undefined);

worker.onmessage = ({ data }: MessageEvent<TerrainPageWorkerRequest | TerrainDecodeRequest>) => {
  if (data.kind === "openDecoder") {
    const lane = data.center ? "Center decoder" : "Texture decoder";
    trace = openStreetPipelineTrace(data.pipelineTrace, lane, reportExploreWorkerState);
    setStreetTextureDecodeTrace(trace);
    bindExploreWorkerTrace(trace, lane);
    const threads = navigator.hardwareConcurrency ?? streetDeviceDefaults.threads;
    shareDecodedInputs =
      (data.center === true || data.share === true) &&
      supportsSharedTerrainWork(navigator, crossOriginIsolated);
    if (threads >= streetTerrainBcpack.minimumThreads)
      setTerrainBcpackExecutor(
        terrainBcpackExecutor(
          () =>
            new Worker(new URL("./street-terrain-bcpack-worker.js", import.meta.url), {
              type: "module",
            }),
          data.center ? "Center unpack" : "Terrain unpack",
          data.pipelineTrace,
          trace,
        ),
      );
    if (!data.center && threads >= streetTerrainBcpack.minimumThreads)
      setTextureExpandedBlockCache(
        new TextureExpandedBlockCache(streetTerrainBcpack.expandedBlockCacheBytes, trace),
      );
    materials = new StreetMaterialLoader(
      data.files,
      undefined,
      undefined,
      archiveReaderFromPort(data.readPort, trace),
    );
    return;
  }
  if (data.kind === "shareShadeInputs") {
    shareDecodedInputs = data.enabled && supportsSharedTerrainWork(navigator, crossOriginIsolated);
    return;
  }
  if (data.kind === "decode") {
    const { ticket, id, baseOnly } = data;
    const fail = () => worker.postMessage({ ticket, failed: true } satisfies TerrainDecodeResult);
    if (!materials) {
      fail();
      return;
    }
    const endJob = beginExploreWorkerJob("Page job", id);
    const endDecode = trace?.enabled ? trace("Resolve and decode", id) : undefined;
    const mipPolicy = baseOnly ? "base" : "full";
    let decodeResult: StreetPipelineDecodeResult | undefined;
    void materials
      .readTerrainInput(id, baseOnly)
      .then((decodedImage) => {
        const endShare =
          decodedImage && shareDecodedInputs && trace?.enabled
            ? trace("Share decoded terrain input", id)
            : undefined;
        const image =
          decodedImage && shareDecodedInputs ? shareTerrainInput(decodedImage) : decodedImage;
        endShare?.();
        const buffers = image
          ? [
              ...new Set([
                image.rgba.buffer,
                ...(image.authoredMips ?? []).map((level) => level.rgba.buffer),
              ]),
            ]
          : [];
        const transfer = buffers.filter(
          (buffer): buffer is ArrayBuffer => buffer instanceof ArrayBuffer,
        );
        // Read buffer lengths before ownership moves to the requesting worker.
        const decoded =
          endDecode &&
          image &&
          ({
            result: "decoded",
            mipPolicy,
            width: image.width,
            height: image.height,
            baseLevelOnly: Boolean(image.baseLevelOnly),
            authoredMipLevels: image.authoredMips?.length ?? 0,
            transferBytes: transfer.reduce((sum, buffer) => sum + buffer.byteLength, 0),
            sharedBytes:
              buffers.reduce(
                (sum, buffer) => sum + (buffer instanceof ArrayBuffer ? 0 : buffer.byteLength),
                0,
              ) || undefined,
          } satisfies StreetPipelineDecodeResult);
        worker.postMessage({ ticket, image } satisfies TerrainDecodeResult, transfer);
        if (endDecode) decodeResult = decoded || { mipPolicy, result: "missing" };
      })
      .catch(fail)
      .finally(() => {
        endDecode?.(decodeResult ?? { mipPolicy, result: "failed" });
        endJob();
      });
    return;
  }
  if (data.kind === "open") {
    const { files, cache, readPorts, pipelineTrace } = data;
    const lane = data.center ? "Center bake" : "Terrain bake";
    trace = openStreetPipelineTrace(pipelineTrace, lane, reportExploreWorkerState);
    bindExploreWorkerTrace(trace, lane);
    pageTraceConnection = pipelineTrace;
    scheduler = data.center ? undefined : new StreetTerrainScheduler(trace);
    if (
      data.center &&
      (navigator.hardwareConcurrency || streetDeviceDefaults.threads) >=
        streetParallelTerrainShade.minimumThreads
    ) {
      try {
        centerShade = async () => () => {};
        centerShade.composedPage = openTerrainShadeRows(pipelineTrace, trace);
      } catch {
        centerShade = undefined;
      }
    }
    if (data.shadeHelper) setShadeHelper(true);
    const readArchive = archiveReaderFromPort(readPorts?.[0], trace);
    const archive = files["levels.rpf"],
      executable = files[rpf9ExecutableName],
      common = files["common.rpf"];
    if (archive && executable && common) {
      const story = files[storyPackPath];
      const levelsReader =
        story && readArchive
          ? (path: string, offset: number, length: number) =>
              path === "levels.rpf" && offset >= archive.size
                ? readArchive(storyPackPath, offset - archive.size, length)
                : readArchive(path, offset, length)
          : readArchive;
      catalog = new StreetNativeCatalog(
        levelData(archive, story),
        executable,
        common,
        false,
        levelsReader,
        archive.size,
      );
      const assetCache = cache ? new StreetAssetCache(files) : undefined;
      try {
        const decoder = openTextureDecoder(
          files,
          readPorts?.[1],
          pipelineTrace,
          trace,
          data.center,
          Boolean(helper),
        );
        decodeLane = decoder;
        const local = new StreetMaterialLoader(files, undefined, undefined, readArchive);
        materials = new StreetMaterialLoader(
          files,
          assetCache,
          (id, baseOnly) =>
            decoder.decode(id, baseOnly).catch(() => local.readTerrainInput(id, baseOnly)),
          readArchive,
          trace,
        );
      } catch {
        materials = new StreetMaterialLoader(files, assetCache, undefined, readArchive, trace);
      }
    }
    return;
  }
  if (data.kind === "setShadeHelper") {
    setShadeHelper(data.enabled);
    return;
  }
  if (data.kind === "pageOrder") {
    scheduler?.setPageOrder(data.pages);
    return;
  }
  if (data.kind === "prepare") {
    const end = beginExploreWorkerJob("Prepare terrain page", data.name);
    void materials
      ?.prepareTerrainSector(data.name, readSector)
      .catch(() => {})
      .finally(end);
    if (!materials) end?.();
    return;
  }
  const { ticket, request, source, dispatchedAt } = data;
  if (dispatchedAt !== undefined) trace?.("Wait for page worker", request.id, dispatchedAt)();
  trace?.("Receive terrain page", request.id)();
  const missing = () =>
    worker.postMessage({
      ticket,
      event: { ...request, image: null },
      transfer: [],
    } satisfies TerrainPageWorkerResult);
  if (!materials) {
    missing();
    return;
  }
  const endBake = beginExploreWorkerJob("Page job", request.id);
  const loader = materials;
  const prepare = (acquireShade?: AcquireTerrainShade) =>
    loader.read(request, source, readSector, acquireShade);
  const job =
    scheduler && request.terrainPageRank !== undefined
      ? scheduler.run(request.id, request.terrainPageRank, prepare)
      : prepare(centerShade);
  void job
    .then(({ event, transfer }) => {
      if (trace?.enabled && event.kind === "streetTexture")
        event.pipelineReadyAt = streetPipelineClock();
      worker.postMessage({ ticket, event, transfer } satisfies TerrainPageWorkerResult, transfer);
    })
    .catch(missing)
    .finally(endBake);
};
