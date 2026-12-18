import { traceExploreWorker } from "../inspection/street-worker-tracing";
import { streetTextureCacheVersions } from "../assets/street-cache-versions";
import { openArchives } from "../../map/recover";
import type { Event, Request } from "../../viewer/protocol";
import { StreetAssetCache } from "../assets/street-asset-cache.idb";
import { openRpf9Preparer, rpf9ExecutableName } from "../../archives/rpf9-prepare";
import { loadWindResponse } from "../foliage/street-wind-response.disk";
import { loadStreetEnvironment } from "./street-environment";
import { withStreetSkyScattering } from "./street-sky-scattering";
import { loadStreetWaterOptics } from "../water/street-water-optics";
import { readStreetWaterMaterials } from "../water/street-water-materials";
import { openStreetWaterResources } from "../water/street-water-resource";
import {
  buildStreetWaterTileIndex,
  loadStreetWaterTileRegion,
} from "../water/street-water-tiles.disk";
import { streetCloudNoise } from "./street-cloud-noise";
import type { CloudAssetRequest, CloudAssetReply } from "./street-cloud.disk.worker";
import { Archive } from "../../archives/archive.disk";

export function createStreetEnvironmentStreaming(
  send: (event: Event, transfer?: Transferable[]) => void,
  scene: {
    files: () => Record<string, File>;
    cache: () => StreetAssetCache | undefined;
    textures: () => Archive | undefined;
    point: () => readonly [number, number, ...number[]] | undefined;
    active: () => boolean;
    busy: () => boolean;
  },
) {
  let environment: ReturnType<typeof loadStreetEnvironment> | undefined;
  let windResponse: ReturnType<typeof loadWindResponse> | undefined;
  let environmentPrepare: ReturnType<typeof openRpf9Preparer> | undefined;
  let waterSourcesRequested = false;
  let cloudNoiseRequested = false;
  let cloudWorker: Worker | undefined;
  let waterTiles:
    | {
        source: Parameters<typeof buildStreetWaterTileIndex>[0];
        members: Parameters<typeof buildStreetWaterTileIndex>[3];
        sample?: Parameters<typeof buildStreetWaterTileIndex>[4];
        optics?: NonNullable<Awaited<ReturnType<typeof loadStreetWaterOptics>>>;
        index?: NonNullable<Awaited<ReturnType<typeof buildStreetWaterTileIndex>>>;
        cell?: string;
        timer?: ReturnType<typeof setTimeout>;
      }
    | undefined;
  function streamWaterTiles() {
    const tiles = waterTiles,
      point = scene.point();
    if (!tiles || !point || !scene.active()) return;
    if (!tiles.index) {
      if (scene.busy() || !tiles.optics) return;
      const optics = tiles.optics,
        cache = scene.cache();
      tiles.optics = undefined;
      const current = () => tiles === waterTiles;
      const id = `optics-v${streetTextureCacheVersions.waterOptics}:${optics.bounds.join(",")}:${optics.tileSize}`;
      void (async () => {
        const saved = await cache?.get("waterIndex", id);
        if (!current()) return;
        tiles.index =
          saved ??
          (await buildStreetWaterTileIndex(
            tiles.source,
            optics,
            current,
            tiles.members,
            tiles.sample,
          ));
        if (!current() || !tiles.index) return;
        if (!saved) cache?.put("waterIndex", id, tiles.index, tiles.index.offsets.byteLength);
        streamWaterTiles();
      })().catch(() => {});
      return;
    }
    const index = tiles.index,
      [west, north] = index.bounds;
    const x = Math.floor((point[0] - west) / index.tileSize),
      y = Math.floor((north - point[1]) / index.tileSize);
    const cell = `${x},${y}`;
    if (cell === tiles.cell) return;
    tiles.cell = cell;
    clearTimeout(tiles.timer);
    const timer = setTimeout(() => {
      const current = () =>
        tiles === waterTiles && tiles.cell === cell && tiles.timer === timer && scene.active();
      if (!current()) {
        if (waterTiles === tiles && tiles.timer === timer) tiles.cell = undefined;
        return;
      }
      void loadStreetWaterTileRegion(tiles.source, index, [x, y], current)
        .then((optics) => {
          if (!current()) {
            if (waterTiles === tiles && tiles.timer === timer) tiles.cell = undefined;
            return;
          }
          send(
            { kind: "streetWaterTileRegion", optics },
            optics ? [optics.scattering.bytes.buffer, optics.extinction.bytes.buffer] : undefined,
          );
        })
        .catch(() => {});
    }, 180);
    tiles.timer = timer;
  }
  function reset() {
    environment = undefined;
    windResponse = undefined;
    environmentPrepare = undefined;
    waterSourcesRequested = false;
    cloudNoiseRequested = false;
    cloudWorker?.terminate();
    cloudWorker = undefined;
    clearTimeout(waterTiles?.timer);
    waterTiles = undefined;
  }

  function readEnvironment() {
    const currentFiles = scene.files();
    const common = currentFiles["common.rpf"],
      exe = currentFiles[rpf9ExecutableName];
    if (exe) environmentPrepare ??= openRpf9Preparer(new Archive(rpf9ExecutableName, exe));
    const prepare = environmentPrepare;
    return (environment ??=
      common && prepare
        ? prepare
            .then((reader) => loadStreetEnvironment(new Archive("common.rpf", common), reader))
            .catch(() => undefined)
        : Promise.resolve(undefined));
  }

  function request(request: Extract<Request, { kind: "streetEnvironment" }>) {
    const currentFiles = scene.files();
    if (request.cloudNoise && !cloudNoiseRequested) {
      cloudNoiseRequested = true;
      setTimeout(() => {
        if (scene.files() !== currentFiles) return;
        const noise = streetCloudNoise();
        send({ kind: "streetCloudNoise", noise }, [noise.buffer]);
      }, 100);
    }
    const pending = readEnvironment();
    const prepare = environmentPrepare;
    const exe = currentFiles[rpf9ExecutableName];
    const data = currentFiles["data.rpf"];
    if (request.plantMotion && data && prepare) {
      windResponse ??= prepare
        .then((reader) => loadWindResponse(data, reader))
        .catch(() => undefined);
    }
    void Promise.all([pending, request.plantMotion ? windResponse : undefined]).then(
      ([base, curves]) => {
        if (scene.files() !== currentFiles) return;
        const environment = base && curves ? { ...base, windResponse: curves } : base;
        send({ kind: "streetEnvironment", environment });
        // A renderer switch can request the host tables after water was loaded.
        if (request.hdrSky && environment)
          void withStreetSkyScattering(environment, () => scene.files() === currentFiles)
            .then((lighting) => {
              if (lighting && scene.files() === currentFiles)
                send({ kind: "streetEnvironment", environment: lighting });
            })
            .catch(() => {});
        if (waterSourcesRequested) return;
        waterSourcesRequested = true;
        const textureFile = currentFiles["textures.rpf"];
        const clouds = request.nativeClouds && environment?.nativeClouds;
        if ((clouds || request.plantMotion || request.terrainNoise) && textureFile && exe) {
          const names = clouds
            ? [
                "cloud_map_lut",
                "weather_gradient",
                ...environment.clouds.flatMap((layer) => layer.maps ?? []),
              ]
            : undefined;
          try {
            const worker = traceExploreWorker(
              new Worker(new URL("./street-cloud-worker.js", import.meta.url), {
                type: "module",
              }),
              "Cloud assets worker",
            );
            cloudWorker = worker;
            const finish = () => {
              worker.terminate();
              if (cloudWorker === worker) cloudWorker = undefined;
            };
            worker.onmessage = ({ data }: MessageEvent<CloudAssetReply>) => {
              finish();
              if (scene.files() !== currentFiles) return;
              if (data.motion)
                send({ kind: "streetPlantMotion", motion: data.motion }, [data.motion.buffer]);
              if (data.terrainNoise)
                send({ kind: "streetTerrainNoise", noise: data.terrainNoise }, [
                  data.terrainNoise.buffer,
                ]);
              if (data.assets) {
                const { assets } = data;
                send({ kind: "streetCloudAssets", assets }, [
                  assets.noise.buffer,
                  assets.shadowNoise.buffer,
                  ...assets.maps.map((map) => map.bytes.buffer),
                ]);
              }
            };
            worker.onerror = finish;
            worker.postMessage({
              textures: textureFile,
              exe,
              names,
              plantMotion: request.plantMotion,
              terrainNoise: request.terrainNoise,
            } satisfies CloudAssetRequest);
          } catch {
            cloudWorker?.terminate();
            cloudWorker = undefined;
          }
        }
        const grids = environment?.waterGrids,
          found = scene.textures();
        const textures = found
          ? Promise.resolve(found)
          : openArchives(currentFiles, (path) => path === "textures.rpf", false, false).then(
              ({ archives }) => archives.get("textures.rpf"),
            );
        if (!prepare) return;
        const resources = Promise.all([textures, prepare]).then(([source, reader]) =>
          source && scene.files() === currentFiles
            ? { source, ...openStreetWaterResources(source, reader) }
            : undefined,
        );
        if (grids)
          void resources
            .then(async (resource) => {
              if (!resource || scene.files() !== currentFiles) return;
              const { source, read, tiles } = resource;
              const optics = await loadStreetWaterOptics(read, grids);
              if (!optics || scene.files() !== currentFiles) return;
              if (optics.tileSize)
                waterTiles = {
                  source,
                  members: tiles,
                  optics: structuredClone(optics),
                  sample: request.sampleWaterTiles
                    ? (port) => send({ kind: "streetWaterSample", port }, [port])
                    : undefined,
                };
              send({ kind: "streetWaterOptics", optics }, [
                optics.scattering.bytes.buffer,
                optics.extinction.bytes.buffer,
              ]);
              streamWaterTiles();
            })
            .catch(() => {});
        void resources
          .then((resource) =>
            scene.files() === currentFiles ? resource?.read("water") : undefined,
          )
          .then((dictionary) => dictionary && readStreetWaterMaterials(dictionary))
          .then((materials) => {
            if (materials && scene.files() === currentFiles)
              send(
                { kind: "streetWaterMaterials", materials },
                [...materials.bump, ...materials.foam].map((level) => level.bytes.buffer),
              );
          })
          .catch(() => {});
      },
    );
  }

  return { streamWaterTiles, reset, request, readEnvironment };
}
