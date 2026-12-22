import { streetWebgpuFixedTextureBudget } from "./street-webgpu-cache-budget";
import { rendererReview } from "../inspection/street-renderer-review";
import type { StreetWaterHeightCoverage } from "../water/street-inland-water";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import { streetCubeFaceCount, type StreetCubeTexture } from "../environment/street-cube-texture";
import { streetWebgpuShadowMasks } from "../lighting/street-shadow-constants";
import type { RoadHeightMip } from "../materials/street-road-material";
import {
  terrainNormalPrefix,
  layeredBatchArray,
  isTerrainColorChain,
  terrainColorBytes,
  dynamicTerrainPrefix,
  terrainTexturePrefix,
  type StreetBlockTexture,
  type StreetTextureImage,
} from "../terrain/street-terrain-material";
import {
  streetWebgpuEarlyUncompressedSurfaceBytes,
  streetWebgpuMeshRecovery,
  streetWebgpuCanopyResidency,
  streetWebgpuSkylineAtlas,
  streetWebgpuCoarseProps,
  streetWebgpuTextureSourceBudgetBytes,
} from "./street-webgpu-constants";
import {
  type NativeTextureInput,
  type GpuTextureSource,
  type GpuDetailArray,
  type GpuDiffuse,
  isDirectMaterialTexture,
  nativeCanopySource,
  atlasMinimumMipSide,
} from "./street-webgpu-resources";
import { type StreetWebgpuPreview } from "./street-webgpu-preview";

export interface StreetWebgpuTextureSourcesMethods {
  setGroundTextureDemand(keys: ReadonlySet<string>): void;
  holdsGroundTextureSource(handle: NativeTextureInput, source: GpuTextureSource): boolean;
  markReloadedTexture(handle: StreetTextureHandle): void;
  hasTextureReloadInput(handle: StreetTextureHandle): boolean;
  setSurfaceSourceKeys(
    keys: ReadonlySet<string>,
    earlyKeys: ReadonlySet<string>,
    meshKeys: ReadonlySet<string>,
    foregroundKeys: ReadonlySet<string>,
    skylineKeys?: ReadonlyMap<string, number>,
    canopyKeys?: ReadonlySet<string>,
    compactMaterialSides?: ReadonlyMap<string, number>,
    visibleCanopyAtlases?: readonly string[],
    coarseProps?: ReadonlySet<string>,
    terrainPages?: readonly StreetTextureHandle[],
  ): void;
  earlySurfaceSource({
    sourceKey,
    blockSide,
    sourceBytes,
  }: Pick<GpuTextureSource, "sourceKey" | "blockSide" | "sourceBytes">): boolean | "" | undefined;
  compactMeshSource(sourceKey: string | undefined, bytes: number): boolean;
  readonly requestedSkylineTextureInputs: ReadonlySet<StreetTextureHandle>;
  readonly requestedDetailedCanopyInputs: ReadonlySet<StreetTextureHandle>;
  canReloadCanopySource(handle: StreetTextureHandle, sourceKey: string, detailed: boolean): boolean;
  installDetailedCanopy(
    handle: StreetTextureHandle,
    image: StreetTextureImage,
    sourceKey: string,
    srgb: boolean,
  ): void;
  installSkylineAtlas(
    handle: StreetTextureHandle,
    image: StreetTextureImage | null,
    compressed: StreetBlockTexture | undefined,
    baseOnly: boolean,
    srgb: boolean,
    sourceKey: string,
  ): void;
  installTexture(
    handle: NativeTextureInput,
    image: StreetTextureImage | null,
    compressed?: StreetBlockTexture,
    baseOnly?: boolean,
    srgbImage?: boolean,
    sourceKey?: string,
    reload?: boolean,
    groundColor?: boolean,
    screenUpgrade?: boolean,
  ): void;
  installRoomCube(handle: StreetTextureHandle, cube: StreetCubeTexture, sourceKey: string): void;
  installShadowMask(
    handle: StreetTextureHandle,
    image: StreetTextureImage | null,
    compressed: StreetBlockTexture | undefined,
    baseOnly: boolean,
  ): boolean;
  installRoadHeight(
    handle: StreetTextureHandle,
    mips: readonly RoadHeightMip[],
    generate?: boolean,
    sourceKey?: string,
    reload?: boolean,
  ): void;
  installRoadControl(
    handle: StreetTextureHandle,
    width: number,
    height: number,
    bytes: Uint8Array<ArrayBuffer>,
    sourceKey: string,
  ): void;
  installWaterHeightCoverage(
    handle: StreetTextureHandle,
    coverage: StreetWaterHeightCoverage,
    sourceKey: string,
  ): void;
  installTextureSource(
    handle: NativeTextureInput,
    levels: GpuTextureSource["levels"],
    format: GPUTextureFormat,
    blockSide: number,
    blockBytes: number,
    generate: boolean,
    sourceKey?: string,
    mipLimit?: number,
    cube?: true,
    tileLayout?: StreetBlockTexture["tileLayout"],
    expandRgbaMips?: true,
    reload?: boolean,
    groundColor?: boolean,
    terrainBc1?: true,
  ): void;
  forgetResidentTextureSource(handle: NativeTextureInput, source: GpuTextureSource): void;
  forgetTextureSource(handle: NativeTextureInput): void;
  deleteTexture(handle: StreetTextureHandle): void;
  deleteDetailArray(key: string, entry: GpuDetailArray): void;
  evictTexture(handle: NativeTextureInput, diffuse: GpuDiffuse): void;
}

export const streetWebgpuTextureSources: StreetWebgpuTextureSourcesMethods &
  ThisType<StreetWebgpuPreview> = {
  setGroundTextureDemand(keys: ReadonlySet<string>) {
    this.groundSourceKeys = keys;
  },

  holdsGroundTextureSource(handle: NativeTextureInput, source: GpuTextureSource) {
    // Protect a demanded arrival through its next draw, and while pacing defers a used source.
    const issued = source.firstGroundUploadFrame;
    return (
      issued !== undefined &&
      source.sourceKey !== undefined &&
      this.groundSourceKeys.has(source.sourceKey) &&
      !this.textures.has(handle) &&
      !this.textureAdmission?.pending(handle) &&
      (issued >= this.frame - 1 || source.frame === this.frame)
    );
  },

  markReloadedTexture(handle: StreetTextureHandle) {
    const source = this.textureSources.get(handle);
    if (!source) return;
    if (this.textureReloadRecipe && isDirectMaterialTexture(source))
      this.textureRecoveryLeases.stage(
        handle,
        this.textureReloadRecipe(handle),
        source,
        source.bytes,
      );
    this.reloadedTextureInputs.add(handle);
    if (this.compactMeshSource(source.sourceKey, source.bytes))
      this.pendingPriorityTextures.add(handle);
  },

  hasTextureReloadInput(handle: StreetTextureHandle) {
    const resident = this.textures.get(handle);
    return (
      (resident && !this.needsCoarsePromotion(resident)) ||
      this.textureSources.has(handle) ||
      this.textureAdmission?.pending(handle) === true ||
      this.textureRecoverySource(handle) !== undefined
    );
  },

  setSurfaceSourceKeys(
    keys: ReadonlySet<string>,
    earlyKeys: ReadonlySet<string>,
    meshKeys: ReadonlySet<string>,
    foregroundKeys: ReadonlySet<string>,
    skylineKeys: ReadonlyMap<string, number> = new Map(),
    canopyKeys: ReadonlySet<string> = new Set(),
    compactMaterialSides: ReadonlyMap<string, number> = new Map(),
    visibleCanopyAtlases: readonly string[] = [],
    coarseProps: ReadonlySet<string> = new Set(),
    terrainPages: readonly StreetTextureHandle[] = [],
  ) {
    this.surfaceSourceKeys = keys;
    this.earlySurfaceSourceKeys = earlyKeys;
    this.meshSourceKeys = meshKeys;
    this.foregroundSourceKeys = foregroundKeys;
    this.foregroundTerrainPages = terrainPages;
    this.skylineAtlasKeys = skylineKeys;
    this.canopyAtlasKeys = canopyKeys;
    this.visibleCanopyAtlasRank = new Map(visibleCanopyAtlases.map((id, rank) => [id, rank]));
    this.compactMaterialSides = compactMaterialSides;
    this.coarsePropKeys = coarseProps;
    for (const [handle, entry] of this.textures) {
      if (!this.needsCoarsePromotion(entry) || entry.frame === this.frame) continue;
      // Keep a recently drawn coarse prop in the shared or uncapped cache
      // while its finer texture is still pending.
      if (
        !streetWebgpuFixedTextureBudget(this.residency) &&
        entry.objectFrame !== undefined &&
        this.frame - entry.objectFrame <= streetWebgpuCoarseProps.recentDrawRetentionFrames
      )
        continue;
      this.evictTexture(handle, entry);
    }
    for (const [handle, source] of this.textureSources) {
      if ("skylineOf" in handle) continue;
      if (
        source.sourceKey &&
        (this.visibleCanopyAtlasRank.has(source.sourceKey) || coarseProps.has(source.sourceKey)) &&
        !this.textures.has(handle)
      )
        this.pendingPriorityTextures.add(handle);
      if (!this.earlySurfaceSource(source)) continue;
      if (this.textures.has(handle)) this.residentEarlyTextures.add(handle);
      else this.pendingPriorityTextures.add(handle);
    }
  },

  earlySurfaceSource({
    sourceKey,
    blockSide,
    sourceBytes,
  }: Pick<GpuTextureSource, "sourceKey" | "blockSide" | "sourceBytes">) {
    return (
      sourceKey &&
      this.earlySurfaceSourceKeys.has(sourceKey) &&
      (blockSide > 1 ||
        sourceBytes <= streetWebgpuEarlyUncompressedSurfaceBytes ||
        sourceKey.startsWith(dynamicTerrainPrefix) ||
        sourceKey.startsWith(terrainTexturePrefix))
    );
  },

  compactMeshSource(sourceKey: string | undefined, bytes: number) {
    return (
      sourceKey !== undefined &&
      this.meshSourceKeys.has(sourceKey) &&
      bytes <= streetWebgpuMeshRecovery.maxTextureBytes
    );
  },

  get requestedSkylineTextureInputs(): ReadonlySet<StreetTextureHandle> {
    return this.missingSkylineAtlasInputs;
  },
  get requestedDetailedCanopyInputs(): ReadonlySet<StreetTextureHandle> {
    return this.missingDetailedCanopyInputs;
  },

  canReloadCanopySource(handle: StreetTextureHandle, sourceKey: string, detailed: boolean) {
    const input = detailed ? this.detailedCanopyInputs.get(handle) : handle;
    const rejected = input && this.rejectedCanopySources.get(input);
    if (!input || !rejected || rejected.sourceKey !== sourceKey) return true;
    const limit = streetWebgpuCanopyResidency.sourceBudgetBytes;
    if (rejected.bytes > limit) return false;
    if (!streetWebgpuFixedTextureBudget(this.residency)) return true;
    let available = limit - this.canopyAtlasSourceBytes;
    if (available >= rejected.bytes) return true;
    for (const [other, source] of this.textureSources) {
      if (!nativeCanopySource(source.sourceKey)) continue;
      if (other === input || !this.retainCanopyAtlas(other, source.sourceKey))
        available += source.sourceBytes;
      if (available >= rejected.bytes) return true;
    }
    return false;
  },

  installDetailedCanopy(
    handle: StreetTextureHandle,
    image: StreetTextureImage,
    sourceKey: string,
    srgb: boolean,
  ) {
    const key = this.detailedCanopyInputs.get(handle);
    if (
      key &&
      image.authoredMips?.length &&
      image.width > streetWebgpuCanopyResidency.maximumWidth &&
      this.missingDetailedCanopyInputs.has(handle)
    )
      this.installTexture(key, image, undefined, false, srgb, sourceKey, true);
  },

  installSkylineAtlas(
    handle: StreetTextureHandle,
    image: StreetTextureImage | null,
    compressed: StreetBlockTexture | undefined,
    baseOnly: boolean,
    srgb: boolean,
    sourceKey: string,
  ) {
    const key = this.skylineAtlasInputs.get(handle) ?? { skylineOf: handle };
    this.installTexture(key, image, compressed, baseOnly, srgb, sourceKey);
    if (this.hasTextureInput(key)) this.skylineAtlasInputs.set(handle, key);
  },

  installTexture(
    handle: NativeTextureInput,
    image: StreetTextureImage | null,
    compressed?: StreetBlockTexture,
    baseOnly = false,
    srgbImage = false,
    sourceKey?: string,
    reload = false,
    groundColor = false,
    screenUpgrade = false,
  ) {
    if (this.disposed || (!compressed && !image)) return;
    const authoredMips = image?.baseLevelOnly || baseOnly ? [] : (image?.authoredMips ?? []);
    let levels =
      compressed?.levels.map(({ width, height, blocks, tileLayout }) => ({
        width,
        height,
        bytes: blocks,
        tileLayout,
      })) ??
      [image!, ...authoredMips].map(({ width, height, rgba }) => ({ width, height, bytes: rgba }));
    const canopy = nativeCanopySource(sourceKey);
    if (
      canopy &&
      !("canopyDetailOf" in handle) &&
      levels[0].width > streetWebgpuCanopyResidency.maximumWidth
    ) {
      const level = levels.findIndex(
        ({ width }) => width <= streetWebgpuCanopyResidency.maximumWidth,
      );
      if (level > 0) {
        if (!compressed && "webgl" in handle && !this.detailedCanopyInputs.has(handle))
          this.detailedCanopyInputs.set(handle, { canopyDetailOf: handle });
        if (rendererReview.canopyShadowMips && !compressed && "webgl" in handle) {
          const bytes = levels.reduce((size, mip) => size + mip.width * mip.height, 0);
          if (bytes <= streetWebgpuShadowMasks.packedCanopyTextureBudgetBytes)
            this.packedCanopyCosts.set(handle, bytes);
        }
        levels = levels.slice(level);
      }
    }
    const srgb = srgbImage || compressed?.roadColorLuminance !== undefined;
    const expandRgbaMips = compressed?.expandRgbaMips;
    const terrainBc1 =
      compressed?.format === "bc1" && sourceKey && isTerrainColorChain(sourceKey)
        ? true
        : undefined;
    const blocks = terrainBc1 || expandRgbaMips ? undefined : compressed;
    const format = expandRgbaMips
      ? "rgba8unorm"
      : blocks
        ? blocks.format === "bc1"
          ? srgb
            ? "bc1-rgba-unorm-srgb"
            : "bc1-rgba-unorm"
          : srgb
            ? "bc7-rgba-unorm-srgb"
            : "bc7-rgba-unorm"
        : srgbImage
          ? "rgba8unorm-srgb"
          : "rgba8unorm";
    const blockSide = blocks ? 4 : 1;
    const blockBytes = blocks ? (blocks.format === "bc1" ? 8 : 16) : 4;
    this.installTextureSource(
      handle,
      baseOnly ? levels.slice(0, 1) : levels,
      format,
      blockSide,
      blockBytes,
      Boolean(expandRgbaMips || (!compressed && !baseOnly && !image?.baseLevelOnly)),
      sourceKey,
      canopy
        ? Math.floor(Math.log2(Math.min(levels[0].width, levels[0].height) / atlasMinimumMipSide)) +
            1
        : undefined,
      undefined,
      compressed?.tileLayout,
      expandRgbaMips,
      reload,
      groundColor,
      terrainBc1,
    );
    if (screenUpgrade) {
      const source = this.textureSources.get(handle);
      if (source) source.screenUpgrade = true;
    }
  },

  installRoomCube(handle: StreetTextureHandle, cube: StreetCubeTexture, sourceKey: string) {
    if (this.disposed) return;
    const blockBytes = cube.format === "bc1-srgb" ? 8 : 16;
    const format =
      cube.format === "bc1-srgb"
        ? "bc1-rgba-unorm-srgb"
        : cube.format === "bc7-unorm"
          ? "bc7-rgba-unorm"
          : "bc6h-rgb-ufloat";
    const levels = cube.levels.map(({ side, blocks }) => ({
      width: side,
      height: side,
      bytes: blocks,
    }));
    if (
      levels.some(
        ({ width, bytes }, index) =>
          width !== Math.max(1, levels[0].width >> index) ||
          bytes.byteLength !== Math.ceil(width / 4) ** 2 * blockBytes * streetCubeFaceCount,
      )
    )
      return;
    this.installTextureSource(
      handle,
      levels,
      format,
      4,
      blockBytes,
      false,
      sourceKey,
      Infinity,
      true,
    );
  },

  installShadowMask(
    handle: StreetTextureHandle,
    image: StreetTextureImage | null,
    compressed: StreetBlockTexture | undefined,
    baseOnly: boolean,
  ) {
    if (!this.acceptsShadows || (!image && !compressed)) return false;
    const key = this.shadowMaskInputs.get(handle) ?? { shadowOf: handle };
    if (compressed) this.installTexture(key, null, compressed, baseOnly);
    else if (image) {
      const mips = baseOnly || image.baseLevelOnly ? [] : (image.authoredMips ?? []);
      const sourceBytes = [image, ...mips].reduce(
        (bytes, level) => bytes + level.width * level.height,
        0,
      );
      if (sourceBytes > streetWebgpuShadowMasks.sourceBudgetBytes) return false;
      const levels = [image, ...mips].map(({ width, height, rgba }) => {
        const bytes = new Uint8Array(width * height);
        for (let i = 0; i < bytes.length; i++) bytes[i] = rgba[i * 4 + 3];
        return { width, height, bytes };
      });
      this.installTextureSource(key, levels, "r8unorm", 1, 1, !baseOnly && !image.baseLevelOnly);
    }
    if (!this.hasTextureInput(key)) return false;
    this.shadowMaskInputs.set(handle, key);
    return true;
  },

  installRoadHeight(
    handle: StreetTextureHandle,
    mips: readonly RoadHeightMip[],
    generate = false,
    sourceKey?: string,
    reload = false,
  ) {
    if (this.disposed) return;
    const base = mips[0];
    if (!base) return;
    const material = base.channels.byteLength === base.width * base.height * 4;
    this.installTextureSource(
      handle,
      mips.map(({ width, height, channels }) => ({ width, height, bytes: channels })),
      material ? "rgba8unorm" : "rg8unorm",
      1,
      material ? 4 : 2,
      generate,
      sourceKey,
      undefined,
      undefined,
      undefined,
      undefined,
      reload,
    );
  },

  installRoadControl(
    handle: StreetTextureHandle,
    width: number,
    height: number,
    bytes: Uint8Array<ArrayBuffer>,
    sourceKey: string,
  ) {
    if (this.disposed) return;
    this.installTextureSource(
      handle,
      [{ width, height, bytes }],
      "r8unorm",
      1,
      1,
      false,
      sourceKey,
    );
  },

  installWaterHeightCoverage(
    handle: StreetTextureHandle,
    coverage: StreetWaterHeightCoverage,
    sourceKey: string,
  ) {
    if (this.disposed) return;
    this.installTextureSource(handle, [coverage], "r8unorm", 1, 1, false, sourceKey);
  },

  installTextureSource(
    handle: NativeTextureInput,
    levels: GpuTextureSource["levels"],
    format: GPUTextureFormat,
    blockSide: number,
    blockBytes: number,
    generate: boolean,
    sourceKey?: string,
    mipLimit = Infinity,
    cube?: true,
    tileLayout?: StreetBlockTexture["tileLayout"],
    expandRgbaMips?: true,
    reload = false,
    groundColor = false,
    terrainBc1?: true,
  ) {
    const array = sourceKey ? layeredBatchArray(sourceKey) : undefined;
    const arrayLayers = array?.count;
    if (array && arrayLayers) {
      if (!levels.length || cube || tileLayout || expandRgbaMips || terrainBc1) return;
      if (blockSide === 1) {
        if (format !== "rgba8unorm" || levels.some((level) => level.height % arrayLayers)) return;
        levels = levels.map(({ width, height, bytes }) => ({
          width,
          height: height / arrayLayers,
          bytes,
        }));
      } else if (format !== array.format + "-rgba-unorm") return;
      const [first] = levels;
      if (
        first.width <= 0 ||
        first.height <= 0 ||
        levels.length > Math.floor(Math.log2(Math.max(first.width, first.height))) + 1 ||
        levels.some(
          (level, i) =>
            level.tileLayout ||
            level.width !== Math.max(1, levels[0].width >> i) ||
            level.height !== Math.max(1, levels[0].height >> i) ||
            level.bytes.byteLength !==
              Math.ceil(level.width / blockSide) *
                Math.ceil(level.height / blockSide) *
                blockBytes *
                arrayLayers,
        )
      )
        return;
      generate = false;
    }
    const [base] = levels;
    if (!base || base.width % blockSide || base.height % blockSide) return;
    // Keep the same staging and admission charges as the CPU-decoded chain.
    const sourceBytes = levels.reduce(
      (total, level) => total + (terrainBc1 ? terrainColorBytes(level) : level.bytes.byteLength),
      0,
    );
    if (sourceBytes > streetWebgpuTextureSourceBudgetBytes) return;
    const mipLevelCount =
      generate && levels.length === 1
        ? Math.max(
            1,
            Math.min(mipLimit, Math.floor(Math.log2(Math.max(base.width, base.height))) + 1),
          )
        : levels.length;
    let bytes = expandRgbaMips ? base.width * base.height * blockBytes : sourceBytes;
    for (let level = levels.length; level < mipLevelCount; level++)
      bytes += Math.max(1, base.width >> level) * Math.max(1, base.height >> level) * blockBytes;
    const canopy = nativeCanopySource(sourceKey);
    const skyline = "skylineOf" in handle;
    const surface =
      !skyline && !canopy && sourceKey !== undefined && this.surfaceSourceKeys.has(sourceKey);
    const shadow = "shadowOf" in handle;
    const compactMesh = !skyline && !shadow && this.compactMeshSource(sourceKey, bytes);
    const initialGround =
      groundColor && !reload && sourceKey !== undefined && this.groundSourceKeys.has(sourceKey);
    this.textureAdmission?.cancel(handle);
    if ("webgl" in handle) this.textureRecoveryLeases.replaceSource(handle);
    this.forgetTextureSource(handle);
    const room = () =>
      this.textureSourceBytes + sourceBytes <= streetWebgpuTextureSourceBudgetBytes;
    const reuseResidentSources = reload && !streetWebgpuFixedTextureBudget(this.residency);
    if (canopy) {
      this.rejectedCanopySources.delete(handle);
      for (const [oldest, source] of this.textureSources) {
        if (
          this.canopyAtlasSourceBytes + sourceBytes <=
            streetWebgpuCanopyResidency.sourceBudgetBytes &&
          room()
        )
          break;
        if (
          nativeCanopySource(source.sourceKey) &&
          !this.retainCanopyAtlas(oldest, source.sourceKey) &&
          // A visible reload can arrive before its paced upload has a slot.
          !(
            this.reloadedTextureInputs.has(oldest) &&
            !this.textures.has(oldest) &&
            (source.frame === this.frame ||
              ("webgl" in oldest && this.missingVisibleColorInputs.has(oldest)))
          )
        )
          this.forgetTextureSource(oldest);
      }
      if (
        reuseResidentSources &&
        this.canopyAtlasSourceBytes + sourceBytes > streetWebgpuCanopyResidency.sourceBudgetBytes
      ) {
        for (const [oldest, source] of this.textureSources) {
          if (
            this.canopyAtlasSourceBytes + sourceBytes <=
            streetWebgpuCanopyResidency.sourceBudgetBytes
          )
            break;
          if (nativeCanopySource(source.sourceKey))
            this.forgetResidentTextureSource(oldest, source);
        }
      }
      if (
        this.canopyAtlasSourceBytes + sourceBytes >
        streetWebgpuCanopyResidency.sourceBudgetBytes
      ) {
        this.rejectedCanopySources.set(handle, { sourceKey: sourceKey!, bytes: sourceBytes });
        return;
      }
    }
    if (skyline) {
      const rank = this.skylineAtlasKeys.get(sourceKey!) ?? Infinity;
      for (const [oldest, source] of this.textureSources) {
        if (
          this.skylineAtlasSourceBytes + sourceBytes <=
            streetWebgpuSkylineAtlas.sourceBudgetBytes &&
          room()
        )
          break;
        if (
          "skylineOf" in oldest &&
          (this.skylineAtlasKeys.get(source.sourceKey!) ?? Infinity) > rank
        )
          this.forgetTextureSource(oldest);
      }
      if (this.skylineAtlasSourceBytes + sourceBytes > streetWebgpuSkylineAtlas.sourceBudgetBytes)
        return;
    }
    // Keep the inputs of nearby multi-texture materials together. Without
    // every lane, an otherwise resident road material cannot be submitted.
    if (shadow) {
      if (
        bytes > streetWebgpuShadowMasks.textureBudgetBytes ||
        sourceBytes > streetWebgpuShadowMasks.sourceBudgetBytes
      )
        return;
      for (const [oldest] of this.textureSources) {
        if (this.shadowMaskSourceBytes + sourceBytes <= streetWebgpuShadowMasks.sourceBudgetBytes)
          break;
        if ("shadowOf" in oldest) this.forgetTextureSource(oldest);
      }
      if (this.shadowMaskSourceBytes + sourceBytes > streetWebgpuShadowMasks.sourceBudgetBytes)
        return;
      for (const [oldest, source] of this.textureSources) {
        if (room()) break;
        if (
          !this.holdsGroundTextureSource(oldest, source) &&
          (!source.sourceKey ||
            (!this.surfaceSourceKeys.has(source.sourceKey) &&
              !this.compactMeshSource(source.sourceKey, source.bytes))) &&
          !this.retainCanopyAtlas(oldest, source.sourceKey)
        )
          this.forgetTextureSource(oldest);
      }
    } else {
      for (const [oldest, source] of this.textureSources) {
        if (room()) break;
        if (
          "shadowOf" in oldest ||
          ("skylineOf" in oldest && (skyline || this.skylineAtlasKeys.has(source.sourceKey!))) ||
          (nativeCanopySource(source.sourceKey) &&
            (canopy || this.retainCanopyAtlas(oldest, source.sourceKey))) ||
          this.holdsGroundTextureSource(oldest, source)
        )
          continue;
        // A staged reload can be used by a draw yet still be waiting for
        // upload allowance. Protect it while the current frame uses it.
        if (this.reloadedTextureInputs.has(oldest)) {
          const resident = this.textures.get(oldest);
          if (
            (!resident || this.needsCoarsePromotion(resident)) &&
            (this.compactMeshSource(source.sourceKey, source.bytes) ||
              ("webgl" in oldest &&
                (source.frame === this.frame || this.missingTextureInputs.has(oldest))))
          )
            continue;
        }
        if (
          !source.sourceKey ||
          (!this.surfaceSourceKeys.has(source.sourceKey) &&
            (surface || !this.compactMeshSource(source.sourceKey, source.bytes)))
        )
          this.forgetTextureSource(oldest);
      }
      const visibleColor =
        !skyline && "webgl" in handle && this.missingVisibleColorInputs.has(handle);
      const ordinaryGround = initialGround && !surface && !compactMesh && !visibleColor;
      if (
        !room() &&
        (surface ||
          compactMesh ||
          visibleColor ||
          ordinaryGround ||
          (canopy && this.retainCanopyAtlas(handle, sourceKey)))
      ) {
        // Free redundant staging without evicting any currently drawable surface.
        for (const [oldest, source] of this.textureSources) {
          if (room()) break;
          if (
            "shadowOf" in oldest ||
            "skylineOf" in oldest ||
            nativeCanopySource(source.sourceKey) ||
            ("webgl" in oldest && this.detailIds.has(oldest)) ||
            (source.sourceKey &&
              (this.foregroundSourceKeys.has(source.sourceKey) ||
                this.compactMaterialSides.has(source.sourceKey))) ||
            !this.textures.has(oldest)
          )
            continue;
          if (compactMesh && !surface && this.earlySurfaceSource(source)) continue;
          if (ordinaryGround) this.forgetResidentTextureSource(oldest, source);
          else this.forgetTextureSource(oldest);
        }
      }
      if (!room() && surface) {
        // A nearby material can still displace a compact atlas at the hard
        // source limit, without weakening protection for another near group.
        for (const [oldest, source] of this.textureSources) {
          if (room()) break;
          if ("skylineOf" in oldest || nativeCanopySource(source.sourceKey))
            this.forgetTextureSource(oldest);
        }
        for (const [oldest, source] of this.textureSources) {
          if (room()) break;
          if (!this.holdsGroundTextureSource(oldest, source)) this.forgetTextureSource(oldest);
        }
        // A complete surface group may still need the hard-limit fallback.
        for (const [oldest] of this.textureSources) {
          if (room()) break;
          this.forgetTextureSource(oldest);
        }
      }
    }
    if (
      !room() &&
      reuseResidentSources &&
      sourceKey?.startsWith(terrainNormalPrefix) &&
      "webgl" in handle &&
      this.missingTextureInputs.has(handle)
    ) {
      for (const [oldest, source] of this.textureSources) {
        if (room()) break;
        if (
          "webgl" in oldest &&
          !this.detailIds.has(oldest) &&
          !nativeCanopySource(source.sourceKey)
        )
          this.forgetResidentTextureSource(oldest, source);
      }
    }
    if (!room()) return;
    this.textureInputChangeFrame = this.frame;
    this.textureSources.set(handle, {
      format,
      levels,
      blockSide,
      blockBytes,
      sourceBytes,
      sourceKey,
      bytes,
      mipLevelCount,
      frame: 0,
      firstGroundUploadFrame: initialGround ? this.frame : undefined,
      cube,
      arrayLayers,
      tileLayout,
      expandRgbaMips,
      terrainBc1,
    });
    this.textureSourceBytes += sourceBytes;
    if (shadow) this.shadowMaskSourceBytes += sourceBytes;
    if (skyline) this.skylineAtlasSourceBytes += sourceBytes;
    if (canopy) this.canopyAtlasSourceBytes += sourceBytes;
    if (
      !skyline &&
      !shadow &&
      (this.earlySurfaceSource({ sourceKey, blockSide, sourceBytes }) ||
        (sourceKey &&
          (this.visibleCanopyAtlasRank.has(sourceKey) || this.coarsePropKeys.has(sourceKey))))
    )
      this.pendingPriorityTextures.add(handle);
  },

  forgetResidentTextureSource(handle: NativeTextureInput, source: GpuTextureSource) {
    const gpu = this.textures.get(handle),
      base = source.levels[0];
    // Keep CPU data for compact uploads that may need to be promoted later.
    if (
      gpu &&
      gpu.sourceKey === source.sourceKey &&
      gpu.bytes === source.bytes &&
      gpu.texture.width === base.width &&
      gpu.texture.height === base.height &&
      gpu.texture.mipLevelCount === source.mipLevelCount &&
      gpu.texture.format === source.format
    )
      this.forgetTextureSource(handle);
  },

  forgetTextureSource(handle: NativeTextureInput) {
    const source = this.textureSources.get(handle);
    if (source) {
      this.textureSources.delete(handle);
      this.reloadedTextureInputs.delete(handle);
      this.textureSourceBytes -= source.sourceBytes;
      if ("shadowOf" in handle) this.shadowMaskSourceBytes -= source.sourceBytes;
      if ("skylineOf" in handle) this.skylineAtlasSourceBytes -= source.sourceBytes;
      if (nativeCanopySource(source.sourceKey)) this.canopyAtlasSourceBytes -= source.sourceBytes;
    }
  },

  deleteTexture(handle: StreetTextureHandle) {
    this.textureAdmission?.cancel(handle);
    this.textureRecoveryLeases.cancel(handle);
    this.missingShadowTextures.delete(handle);
    const detailId = this.detailIds.get(handle);
    if (detailId !== undefined) {
      for (const [key, entry] of this.detailArrays)
        if (entry.sourceIds.includes(detailId)) this.deleteDetailArray(key, entry);
      this.detailIds.delete(handle);
    }
    this.releasePackedCanopy(handle);
    if (this.packedCanopyWanted.delete(handle))
      this.packedCanopyWantedBytes -= this.packedCanopyCosts.get(handle) ?? 0;
    this.packedCanopyCosts.delete(handle);
    const shadow = this.shadowMaskInputs.get(handle);
    if (shadow) {
      this.shadowMaskInputs.delete(handle);
      this.missingShadowTextures.delete(shadow);
      this.forgetTextureSource(shadow);
      const resident = this.textures.get(shadow);
      if (resident) this.evictTexture(shadow, resident);
    }
    const atlas = this.skylineAtlasInputs.get(handle);
    if (atlas) {
      this.skylineAtlasInputs.delete(handle);
      this.forgetTextureSource(atlas);
      const resident = this.textures.get(atlas);
      if (resident) this.evictTexture(atlas, resident);
    }
    const detail = this.detailedCanopyInputs.get(handle);
    if (detail) {
      this.detailedCanopyInputs.delete(handle);
      this.pendingPriorityTextures.delete(detail);
      this.forgetTextureSource(detail);
      const resident = this.textures.get(detail);
      if (resident) this.evictTexture(detail, resident);
    }
    this.pendingPriorityTextures.delete(handle);
    this.forgetTextureSource(handle);
    const diffuse = this.textures.get(handle);
    if (diffuse) this.evictTexture(handle, diffuse);
  },

  deleteDetailArray(key: string, entry: GpuDetailArray) {
    this.inspection?.removeTexture(entry.texture);
    entry.texture.destroy();
    this.detailArrays.delete(key);
    this.textureBytes -= entry.bytes;
  },

  evictTexture(handle: NativeTextureInput, diffuse: GpuDiffuse) {
    // A resolved draw can outlive this handle's current GPU allocation.
    diffuse.retired = true;
    const batch = this.terrainCellBatch;
    const owner = batch?.roadTextures.has(diffuse.texture) ? batch : undefined;
    if (owner) this.discardTerrainRoadBindings(owner, diffuse.texture);
    this.inspection?.removeTexture(diffuse.texture);
    if (diffuse.coarseProp) this.coarsePropBytes -= diffuse.bytes;
    if ("shadowOf" in handle) this.shadowMaskTextureBytes -= diffuse.bytes;
    else if ("skylineOf" in handle) this.skylineAtlasTextureBytes -= diffuse.bytes;
    else if (nativeCanopySource(diffuse.sourceKey)) this.canopyAtlasTextureBytes -= diffuse.bytes;
    else this.residentEarlyTextures.delete(handle);
    if (!this.bindless?.textures.retire(diffuse.texture, Boolean(this.encoder))) {
      if (owner && this.encoder && owner.lastFrame === this.frame)
        (this.retiredTerrainTextures ??= []).push(diffuse.texture);
      else diffuse.texture.destroy();
    }
    this.textureInputChangeFrame = this.frame;
    this.textures.delete(handle);
    this.textureBytes -= diffuse.bytes;
  },
};
