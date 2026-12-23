import { storyTerrainImages } from "../../archives/level-packs";
import type { AcquireTerrainShade } from "../terrain/street-terrain-scheduler";
import type { StreetPipelineTrace } from "../inspection/street-pipeline-trace";
import type { ArchiveReader } from "../../archives/archive";
import { streetBudgets } from "../streaming/street-capacity";
import { streetTextureCacheVersions } from "../assets/street-cache-versions";
import { isolatedCenterTerrainPage } from "../streaming/street-streaming-constants";
import { Archive, identify } from "../../archives/archive.disk";
import type { Event, Request } from "../../viewer/protocol";
import { inputProfile } from "../../map/recover";
import type { StreetAssetCache } from "../assets/street-asset-cache.idb";
import {
  bakeDynamicTerrain,
  DynamicTerrainSectorCache,
  type DynamicTerrainSource,
  type TerrainSectorReader,
} from "../terrain/street-dynamic-terrain";
import {
  dynamicTerrainPrefix,
  authoredDiffusePrefix,
  isTerrainBlockChain,
  layeredBatchArray,
  isTerrainColorChain,
  isTerrainSurfaceChain,
  materialMaskChainPrefix,
  roomGlassTexturePrefix,
  signGlyphPrefix,
  streetBlueNoiseId,
  terrainSurfaceMip,
  terrainHeightPrefix,
  terrainColorPrefix,
  terrainTexturePrefix,
  terrainWeightPrefix,
  type StreetBlockTexture,
  type StreetTextureImage,
  type StreetTerrainInput,
} from "../terrain/street-terrain-material";
import {
  roadHeightPrefix,
  roadSurfacePrefix,
  roadSurfaceTintPrefix,
  roadWeightPrefix,
} from "./street-road-material";
import { StreetTextures } from "./street-textures.disk";
import { terrainBaseLayout } from "./street-color-block-layout";
import { streetTerrainBlocks } from "./street-material-constants";
import { classifiedMaskBlocks } from "./street-material-mask";
import { bc7MaskSlice, halfStreetColor, hasCutoutAlpha } from "./street-texture-decode-memory";
import { isStreetTexturePack } from "./street-texture-pack-path";
import {
  closeMaterialPrefix,
  compressedMaterialFormats,
  compressedRoadColorFormats,
} from "../streaming/street-capacity";
import { streetInteriorCubePrefix } from "../environment/street-cube-texture";
import { openRpf9Preparer, rpf9ExecutableName } from "../../archives/rpf9-prepare";
import { readStreetBlueNoise } from "./street-system-textures.disk";
import { detailAtlasPackPath } from "../../textures/texture-pool-blocks";
import { streetSignFontPack } from "./street-sign-font";
import { streetWaterHeightCoveragePrefix } from "../water/street-water-constants";

import { streetWebgpuSkylineAtlas } from "../webgpu/street-webgpu-constants";

const textureProfiles = new Map(
  inputProfile
    .filter(({ path }) => path.startsWith("data/ttdb/") || path === "textures.rpf")
    .map((spec) => [spec.path, spec]),
);

// Both block readers require the same complete, full-resolution authored
// chain as the decoded path. Check cached block sizes as well. Diffuse and
// mask singletons need their RGBA base so the renderer can generate mips.
function terrainUploadChain(
  id: string,
  supported: number,
  chain?: StreetBlockTexture | null,
): chain is StreetBlockTexture {
  if (
    !chain ||
    !(supported & compressedMaterialFormats[chain.format]) ||
    chain.expandRgbaMips ||
    chain.tileLayout
  )
    return false;
  const { levels, format } = chain;
  const array = layeredBatchArray(id);
  if (array && array.format !== format) return false;
  const base = levels[0];
  const mask = id.startsWith(materialMaskChainPrefix);
  const color = isTerrainColorChain(id);
  const { side, blockBytes } = streetTerrainBlocks;
  if (
    !base ||
    base.width <= 0 ||
    base.height <= 0 ||
    base.width % side ||
    base.height % side ||
    levels.length > Math.floor(Math.log2(Math.max(base.width, base.height))) + 1 ||
    (mask && (format !== "bc7" || base.tileLayout)) ||
    (color &&
      (format !== "bc1" ||
        levels.length < 2 ||
        base.width * base.height < streetTerrainBlocks.minimumColorUploadTexels)) ||
    (levels.length === 1 && (mask || id.startsWith(authoredDiffusePrefix)))
  )
    return false;
  let { width, height } = base;
  for (const level of levels) {
    if (level.tileLayout) {
      const wide = level.tileLayout === "bc1Page" || level.tileLayout === "bc7Page";
      if (
        array ||
        level !== base ||
        !(supported & compressedMaterialFormats.tiled) ||
        terrainBaseLayout(format, wide, width, height) !== level.tileLayout
      )
        return false;
    }
    if (
      level.width !== width ||
      level.height !== height ||
      (color && (width % side !== 0 || height % side !== 0)) ||
      level.blocks.byteLength !==
        Math.ceil(width / side) *
          Math.ceil(height / side) *
          blockBytes[format] *
          (array?.count ?? 1)
    )
      return false;
    width = Math.max(1, width >> 1);
    height = Math.max(1, height >> 1);
  }
  return true;
}

export class StreetMaterialLoader {
  private textures?: StreetTextures;
  private readonly sectors = new DynamicTerrainSectorCache();
  constructor(
    private readonly files: Record<string, File>,
    private readonly cache?: StreetAssetCache,
    private readonly terrainInput?: (
      id: string,
      baseOnly?: boolean,
    ) => Promise<StreetTerrainInput | null>,
    private readonly readArchive?: ArchiveReader,
    private readonly trace?: StreetPipelineTrace,
  ) {}

  readonly readTerrainInput = (id: string, baseOnly?: boolean) => {
    return this.terrainInput
      ? this.terrainInput(id, baseOnly)
      : this.openTextures().image(id, false, true, baseOnly);
  };

  private openTextures() {
    if (this.textures) return this.textures;
    const archives = new Map<string, Archive>();
    for (const path of textureProfiles.keys()) {
      const file = this.files[path];
      if (file) archives.set(path, new Archive(path, file, this.readArchive));
    }
    const profiled = new Set(archives.values());
    for (const [path, file] of Object.entries(this.files)) {
      if (
        (isStreetTexturePack(path) ||
          path === storyTerrainImages ||
          path === detailAtlasPackPath ||
          path === streetSignFontPack) &&
        !archives.has(path)
      )
        archives.set(path, new Archive(path, file, this.readArchive));
    }
    return (this.textures = new StreetTextures(archives, new Map(), profiled, async (archive) => {
      const spec = textureProfiles.get(archive.path);
      if (spec) await identify(archive, spec);
    }));
  }

  prepare() {
    this.openTextures();
  }

  async prepareTerrainSector(name: string, readSector: TerrainSectorReader) {
    await this.sectors.read(name, this.readTerrainInput, readSector);
  }

  readImposterMips(key: bigint, minimum: number) {
    return this.openTextures().imposterMips(key, minimum);
  }

  private async readBlueNoise() {
    const textures = this.files["textures.rpf"],
      exe = this.files[rpf9ExecutableName];
    if (!textures || !exe) return null;
    const prepare = await openRpf9Preparer(new Archive(rpf9ExecutableName, exe));
    return readStreetBlueNoise(new Archive("textures.rpf", textures), prepare);
  }

  async read(
    {
      epoch,
      id,
      ground,
      compression,
      nativeReload,
      nativeSkyline,
      mipSide,
      terrainBlockUpload,
      centerTerrainLookahead,
      terrainHeightUpload,
    }: Extract<Request, { kind: "streetTexture" }>,
    source?: DynamicTerrainSource,
    readSector?: TerrainSectorReader,
    acquireShade?: AcquireTerrainShade,
  ) {
    if (
      !ground &&
      !nativeSkyline &&
      mipSide !== undefined &&
      mipSide < streetBudgets.materialSide &&
      id.startsWith("0x")
    ) {
      const key = `screen-color-v${streetTextureCacheVersions.screenColor}:${mipSide}:${id}`;
      const cached = await this.cache?.get("texture", key);
      const image: StreetTextureImage | null =
        cached ??
        (await this.openTextures()
          .screenColor(id, mipSide)
          .catch(() => null));
      if (image) {
        if (!cached) {
          image.alphaCutout = hasCutoutAlpha(image);
          this.cache?.put("texture", key, image, image.rgba.byteLength);
        }
        const event: Event = {
          kind: "streetTexture",
          epoch,
          id,
          ground,
          nativeReload,
          mipSide,
          image,
          cached: cached ? true : undefined,
        };
        return { event, transfer: [image.rgba.buffer] };
      }
    }
    if (id.startsWith(streetWaterHeightCoveragePrefix)) {
      const waterCoverage = await this.openTextures()
        .waterHeightCoverage(id.slice(streetWaterHeightCoveragePrefix.length))
        .catch(() => null);
      const event: Event = {
        kind: "streetTexture",
        epoch,
        id,
        ground,
        nativeReload,
        image: null,
        waterCoverage: waterCoverage ?? undefined,
      };
      return { event, transfer: waterCoverage ? [waterCoverage.bytes.buffer] : [] };
    }
    if (id.startsWith(streetInteriorCubePrefix)) {
      const key = id.slice(streetInteriorCubePrefix.length);
      const cube = await this.openTextures()
        .interiorCube(key)
        .catch(() => null);
      const event: Event = {
        kind: "streetTexture",
        epoch,
        id,
        ground,
        nativeReload,
        image: null,
        cube: cube ?? undefined,
      };
      return { event, transfer: cube?.levels.map((level) => level.blocks.buffer) ?? [] };
    }
    if (id.startsWith(roadHeightPrefix)) {
      if (
        compression &&
        compression & (compressedMaterialFormats.bc1 | compressedMaterialFormats.bc7)
      ) {
        const key = `road-height-blocks-v${streetTextureCacheVersions.roadHeightBlocks}:${id}`;
        const saved = await this.cache?.get("blocks", key);
        const cached =
          saved &&
          (saved.format === "bc1" || saved.format === "bc7") &&
          compression & compressedMaterialFormats[saved.format]
            ? saved
            : undefined;
        const compressed =
          cached ??
          (await this.openTextures()
            .compressedRoadHeight(id, compression)
            .catch(() => null));
        if (compressed) {
          const transfer = compressed.levels.map((mip) => mip.blocks.buffer);
          if (!cached)
            this.cache?.put(
              "blocks",
              key,
              compressed,
              transfer.reduce((bytes, buffer) => bytes + buffer.byteLength, 0),
            );
          const event: Event = {
            kind: "streetTexture",
            epoch,
            id,
            ground,
            nativeReload,
            image: null,
            compressed,
            cached: cached ? true : undefined,
          };
          return { event, transfer };
        }
      }
      const key = `road-height-rg-v${streetTextureCacheVersions.roadHeightRG}:${id}`;
      const cached = await this.cache?.get("roadHeight", key);
      const levels =
        cached ??
        (await this.openTextures()
          .roadHeightMips(id)
          .catch(() => null));
      if (levels) {
        if (!cached)
          this.cache?.put(
            "roadHeight",
            key,
            levels,
            levels.reduce((bytes, mip) => bytes + mip.channels.byteLength, 0),
          );
        const event: Event = {
          kind: "streetTexture",
          epoch,
          id,
          ground,
          nativeReload,
          image: null,
          roadHeight: levels,
          cached: cached ? true : undefined,
        };
        return { event, transfer: levels.map((mip) => mip.channels.buffer) };
      }
    }
    if (
      id.startsWith(terrainWeightPrefix) &&
      compression &&
      compression & compressedMaterialFormats.bc1
    ) {
      const key = `terrain-layer-blocks-v${streetTextureCacheVersions.terrainLayerBlocks}:${id}`;
      const saved = await this.cache?.get("blocks", key);
      const cached = saved?.format === "bc1" && saved.levels.length === 1 ? saved : undefined;
      const compressed =
        cached ??
        (await this.openTextures()
          .terrainBlockChain(id, compression)
          .catch(() => null));
      if (compressed) {
        const [level] = compressed.levels;
        if (!cached) this.cache?.put("blocks", key, compressed, level.blocks.byteLength);
        const event: Event = {
          kind: "streetTexture",
          epoch,
          id,
          ground,
          nativeReload,
          image: null,
          compressed,
          cached: cached ? true : undefined,
        };
        return { event, transfer: [level.blocks.buffer] };
      }
    }
    const close = id.startsWith(closeMaterialPrefix);
    const glass = id.startsWith(roomGlassTexturePrefix);
    const heightBlocks =
      id.startsWith(terrainHeightPrefix) &&
      !ground &&
      (terrainHeightUpload || nativeReload !== undefined) &&
      Boolean((compression ?? 0) & compressedMaterialFormats.bc7);
    const terrainBlocks = compression && (heightBlocks || isTerrainBlockChain(id));
    const terrainBlockKey = `terrain-layer-blocks-v${streetTextureCacheVersions.terrainLayerBlocks}:${id}`;
    const maskUpload =
      terrainBlockUpload &&
      !ground &&
      id.startsWith(materialMaskChainPrefix) &&
      Boolean((compression ?? 0) & compressedMaterialFormats.bc7);
    const directBlocks =
      nativeReload !== undefined ||
      heightBlocks ||
      maskUpload ||
      (terrainBlockUpload && !ground && isTerrainSurfaceChain(id));
    const roadColor = id.startsWith(closeMaterialPrefix + roadSurfacePrefix);
    if (roadColor && compression) {
      const key = `road-color-srgb-blocks-v${streetTextureCacheVersions.roadColorBlocks}:${id}`;
      const saved = await this.cache?.get("blocks", key);
      const cached =
        saved && compression & compressedRoadColorFormats[saved.format] ? saved : undefined;
      const compressed =
        cached ??
        (await this.openTextures()
          .compressedRoadColor(id, compression)
          .catch(() => null));
      if (compressed) {
        const transfer = compressed.levels.map((mip) => mip.blocks.buffer);
        if (!cached)
          this.cache?.put(
            "blocks",
            key,
            compressed,
            transfer.reduce((bytes, buffer) => bytes + buffer.byteLength, 0),
          );
        const event: Event = {
          kind: "streetTexture",
          epoch,
          id,
          ground,
          nativeReload,
          image: null,
          compressed,
          cached: cached ? true : undefined,
        };
        return { event, transfer };
      }
    }
    const cache =
      (!close || roadColor) && (!id.startsWith(dynamicTerrainPrefix) || source)
        ? this.cache
        : undefined;
    const key = `false:${id}`;
    const nativeBaseColor =
      !ground &&
      !nativeSkyline &&
      id.startsWith("0x") &&
      Boolean((compression ?? 0) & compressedMaterialFormats.tiled);
    // Version decoded RGBA separately from compressed GPU blocks and meshes.
    const imageKey = source?.sectorOnly
      ? `sector-relief-v${streetTextureCacheVersions.sectorReliefImage}:${id}`
      : ground
        ? `ground-authored-mips-v${streetTextureCacheVersions.groundAuthoredMips}:${id}`
        : glass
          ? `glass-mip-chain:${id}`
          : roadColor
            ? `road-color-mips:${id}`
            : id.startsWith(roadSurfaceTintPrefix)
              ? `road-surface-tint-mips:${id}`
              : id.startsWith(roadWeightPrefix)
                ? `road-weight-mips:${id}`
                : id.startsWith(terrainHeightPrefix) ||
                    id.startsWith(terrainTexturePrefix + "indices:")
                  ? `terrain-rgba-v${streetTextureCacheVersions.terrainRgbaInput}:${id}`
                  : id.startsWith(terrainColorPrefix) ||
                      id.startsWith(terrainTexturePrefix + "normal:") ||
                      id.startsWith(terrainTexturePrefix + "weights:")
                    ? `terrain-authored-mips:${id}`
                    : id.startsWith(terrainTexturePrefix + "material-mask:")
                      ? `material-mask-mips:${id}`
                      : id.startsWith(signGlyphPrefix)
                        ? `sign-glyph-atlas-v${streetTextureCacheVersions.signGlyphAtlas}:${id}`
                        : nativeBaseColor
                          ? `native-color-v${streetTextureCacheVersions.nativeMaterialMips}:${id}`
                          : `material-rgba-v${streetTextureCacheVersions.materialRGBA}:${id}`;
    let image: StreetTextureImage | null = null,
      compressed: StreetBlockTexture | null = null,
      cached = false;
    try {
      if (directBlocks && terrainBlocks) {
        // Prefer the existing linear cache. A tiled base is stored under a
        // separate key so earlier readers can never treat it as row-major.
        const tiledKey = `terrain-layer-tiles-v${streetTextureCacheVersions.terrainLayerTiles}:${id}`;
        const saved =
          (await this.cache?.get("blocks", terrainBlockKey)) ??
          (compression & compressedMaterialFormats.tiled
            ? await this.cache?.get("blocks", tiledKey)
            : undefined);
        if (terrainUploadChain(id, compression, saved)) {
          compressed = saved;
          cached = true;
        } else {
          const blocks = await this.openTextures()
            .terrainBlockChain(id, compression)
            .catch(() => null);
          if (terrainUploadChain(id, compression, blocks)) compressed = blocks;
        }
        if (maskUpload && compressed && nativeReload === undefined)
          compressed = await classifiedMaskBlocks(compressed, bc7MaskSlice).catch(() => null);
        // A warm mask without slice metadata needs only an in-place cache upgrade.
        if (compressed && compressed !== saved)
          this.cache?.put(
            "blocks",
            compressed.levels[0].tileLayout ? tiledKey : terrainBlockKey,
            compressed,
            compressed.levels.reduce((bytes, mip) => bytes + mip.blocks.byteLength, 0),
          );
      }
      const format = glass ? compressedMaterialFormats.bc7 : compressedMaterialFormats.bc1;
      if (!close && !ground && !terrainBlocks && (compression ?? 0) & format) {
        compressed = (await cache?.get("blocks", key)) ?? null;
        cached = Boolean(compressed);
        if (!compressed) {
          const textures = this.openTextures();
          compressed = await (
            glass ? textures.compressedRoomGlass(id) : textures.compressedBaseColor(id)
          ).catch(() => null);
          if (compressed)
            cache?.put(
              "blocks",
              key,
              compressed,
              compressed.levels.reduce((sum, level) => sum + level.blocks.byteLength, 0),
            );
        }
      }
      if (!compressed) {
        // A block reload must recover the original GPU payload even if a
        // decoded image for this material is also cached. The isolated page
        // worker has one cache key to check, so it can go straight to that key.
        image =
          nativeBaseColor && nativeReload !== undefined
            ? null
            : ((await cache?.get(
                "texture",
                imageKey,
                centerTerrainLookahead === isolatedCenterTerrainPage ? "direct" : "inventory",
              )) ?? null);
        cached = !!image;
        if (!image) {
          const textures = this.openTextures();
          if (close && compression) {
            const blockKey = `close-color-blocks-v${streetTextureCacheVersions.closeColorBlocks}:${id}`;
            const tiledKey = `tiled:${blockKey}`;
            const wantsTiled = Boolean(compression & compressedMaterialFormats.tiled);
            const saved =
              (await this.cache?.get("blocks", blockKey)) ??
              (wantsTiled ? await this.cache?.get("blocks", tiledKey) : undefined);
            if (saved && compression & compressedMaterialFormats[saved.format]) {
              compressed = saved;
              cached = true;
            } else {
              compressed = await textures.compressedCloseColor(id, compression).catch(() => null);
              if (compressed)
                this.cache?.put(
                  "blocks",
                  compressed.tileLayout ? tiledKey : blockKey,
                  compressed,
                  compressed.levels.reduce((bytes, level) => bytes + level.blocks.byteLength, 0),
                );
            }
          }
          if (!compressed && nativeBaseColor) {
            const nativeKey = `native-blocks:${imageKey}`;
            const saved = await cache?.get("blocks", nativeKey);
            if (saved?.format === "bc7") {
              compressed = saved;
              cached = true;
            } else {
              const material = await textures.nativeBaseColor(id);
              if (material && "format" in material) {
                compressed = material;
                cache?.put(
                  "blocks",
                  nativeKey,
                  material,
                  material.levels.reduce((bytes, level) => bytes + level.blocks.byteLength, 0),
                );
              } else image = material;
            }
          } else if (!compressed)
            image =
              id === streetBlueNoiseId
                ? await this.readBlueNoise()
                : readSector && source
                  ? await bakeDynamicTerrain(
                      source,
                      this.readTerrainInput,
                      readSector,
                      this.sectors,
                      centerTerrainLookahead,
                      this.trace,
                      acquireShade,
                    )
                  : await textures.image(id, ground);
        }
        if (
          image &&
          !ground &&
          !id.startsWith(terrainTexturePrefix) &&
          !id.startsWith(roadHeightPrefix) &&
          image.alphaCutout === undefined
        ) {
          image.alphaCutout = hasCutoutAlpha(image);
        }
        if (image && !cached)
          cache?.put(
            "texture",
            imageKey,
            image,
            image.rgba.byteLength +
              (image.detailNormal?.byteLength ?? 0) +
              (image.sectorRelief?.rgba.byteLength ?? 0) +
              (image.authoredMips?.reduce((bytes, mip) => bytes + mip.rgba.byteLength, 0) ?? 0),
          );
      }
    } catch {
      image = null;
    }
    if (
      terrainBlocks &&
      !directBlocks &&
      !isTerrainColorChain(id) &&
      compression &&
      image &&
      image.width % streetTerrainBlocks.side === 0 &&
      image.height % streetTerrainBlocks.side === 0 &&
      (image.baseLevelOnly || image.authoredMips?.length)
    ) {
      const saved = await this.cache?.get("blocks", terrainBlockKey);
      const resident =
        saved && compression & compressedMaterialFormats[saved.format] ? saved : undefined;
      const blocks =
        resident ??
        (await this.openTextures()
          .terrainBlockChain(id, compression)
          .catch(() => null));
      const decoded = image.baseLevelOnly ? [image] : [image, ...(image.authoredMips ?? [])];
      if (
        blocks &&
        blocks.levels.length === decoded.length &&
        blocks.levels.every(
          ({ width, height }, i) => width === decoded[i].width && height === decoded[i].height,
        )
      ) {
        compressed = blocks;
        if (!resident)
          this.cache?.put(
            "blocks",
            terrainBlockKey,
            blocks,
            blocks.levels.reduce((bytes, mip) => bytes + mip.blocks.byteLength, 0),
          );
      }
    }
    if (nativeSkyline && nativeReload !== undefined) {
      const limit = streetWebgpuSkylineAtlas.maximumSide;
      if (compressed) {
        const first = compressed.levels.findIndex(
          (level) =>
            Math.max(level.width, level.height) <= limit &&
            level.width % 4 === 0 &&
            level.height % 4 === 0,
        );
        if (first > 0) compressed = { ...compressed, levels: compressed.levels.slice(first) };
      } else if (image) {
        const original = image;
        let mip: StreetTextureImage =
          image.authoredMips?.find((level) => Math.max(level.width, level.height) <= limit) ??
          image;
        while (Math.max(mip.width, mip.height) > limit) mip = halfStreetColor(mip);
        image = {
          ...mip,
          alphaCutout: original.alphaCutout,
          baseLevelOnly: original.baseLevelOnly,
          detailNormal: undefined,
          sectorRelief: undefined,
          authoredMips: undefined,
        };
      }
    }
    if (terrainHeightUpload && id.startsWith(terrainHeightPrefix) && image && !compressed) {
      const end = this.trace?.("Pack terrain height upload", id);
      const authored = image.authoredMips ?? [];
      const levels = [terrainSurfaceMip(image)];
      if (!image.baseLevelOnly) for (const mip of authored) levels.push(terrainSurfaceMip(mip));
      end?.();
      const event: Event = {
        kind: "streetTexture",
        epoch,
        id,
        ground,
        nativeReload,
        image: null,
        packedTerrainHeight: { levels, generateMips: !image.baseLevelOnly && !authored.length },
        cached: cached ? true : undefined,
      };
      return { event, transfer: [...new Set(levels.map((level) => level.channels.buffer))] };
    }
    const event: Event = {
      kind: "streetTexture",
      epoch,
      id,
      ground,
      nativeReload,
      image,
      compressed: compressed ?? undefined,
      cached: cached ? true : undefined,
    };
    const transfer: Transferable[] = compressed?.levels.map((level) => level.blocks.buffer) ?? [];
    if (image) transfer.push(image.rgba.buffer);
    if (image?.detailNormal) transfer.push(image.detailNormal.buffer);
    if (image?.sectorRelief) transfer.push(image.sectorRelief.rgba.buffer);
    if (image?.authoredMips) transfer.push(...image.authoredMips.map((mip) => mip.rgba.buffer));
    return { event, transfer };
  }
}
