import { streetWebgpuFixedTextureBudget } from "./street-webgpu-cache-budget";
import { texturesInUseOrder } from "./street-webgpu-pressure";
import { encodeStreetTextureMips } from "./street-webgpu-mip-pass.hot";
import { streetRendererTrace } from "../inspection/street-pipeline-trace";
import { batchTextureFormat } from "./street-webgpu-terrain-batch.hot";
import { rendererReview } from "../inspection/street-renderer-review";
import {
  streetBlockUntileTransientBytes,
  terrainColorUploadBytes,
} from "./street-webgpu-block-untile";
import { detailAtlasSlicePrefix, terrainColorBytes } from "../terrain/street-terrain-material";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import { streetDetailAtDistance, streetTextureFirstMip } from "./street-webgpu-quality";
import { streetDistance } from "../streaming/street-priority";
import { supportsStreetCompactMip } from "./street-webgpu-compact-mip";
import { streetCubeFaceCount } from "../environment/street-cube-texture";
import { streetWebgpuShadowMasks } from "../lighting/street-shadow-constants";
import type { StreetChunk } from "../assets/street-mesh";
import {
  streetWebgpuCanopyResidency,
  streetWebgpuSkylineAtlas,
  streetWebgpuRoomRecovery,
  streetWebgpuCompactMip,
  streetWebgpuCoarseProps,
  streetWebgpuForegroundTextureHeadroomBytes,
  streetWebgpuTextureAdmission,
  streetWebgpuTextureUploadBytesPerFrame,
  streetWebgpuFramePacing,
  streetWebgpuTextureReturnReclaimBytes,
} from "./street-webgpu-constants";
import {
  type GpuDiffuse,
  type NativeTextureInput,
  type GpuTextureSource,
  nativeCanopySource,
  isDirectMaterialTexture,
} from "./street-webgpu-resources";
import { type StreetWebgpuPreview } from "./street-webgpu-preview";

export interface StreetWebgpuTextureResidencyHotMethods {
  textureFirstMip(mesh: StreetChunk): number;
  colorMipMaterial(material: GpuDiffuse, requestedMip: number, preserveAtlas?: boolean): GpuDiffuse;
  hasResidentModel(mesh: StreetChunk, textures: readonly StreetTextureHandle[]): boolean;
  useTextureInput(handle: StreetTextureHandle | null | undefined): boolean;
  requestVisiblePlantColor(handle: StreetTextureHandle): void;
  hasTextureInput(handle: NativeTextureInput): boolean;
  hasResidentTexture(handle: StreetTextureHandle): boolean;
  needsCoarsePromotion(resident: GpuDiffuse): boolean;
  needsScreenMipPromotion(resident: GpuDiffuse, source?: GpuTextureSource): boolean;
  skylineAtlas(handle: StreetTextureHandle): GpuDiffuse | undefined;
  textureForDraw(handle: NativeTextureInput): GpuDiffuse | undefined;
  prepareTextureUpload(
    handle: NativeTextureInput,
    resident?: GpuDiffuse,
    staged?: GpuTextureSource,
  ): GpuDiffuse | undefined;
  textureRecoverySource(handle: NativeTextureInput): GpuTextureSource | undefined;
  reclaimTextureAdmission(bytes: number): Promise<void>;
  writeTextureLevels(texture: GPUTexture, source: GpuTextureSource, layer?: number): void;
  encodeTextureMips(
    texture: GPUTexture,
    count: number,
    layer: number,
    encoder?: GPUCommandEncoder,
  ): void;
  canopyResidencyRank(handle: NativeTextureInput, key: string): number;
  reclaimRankedCanopyAtlases(): number;
  reclaimTextureSpace(): boolean;
}

export const streetWebgpuTextureResidencyHot: StreetWebgpuTextureResidencyHotMethods &
  ThisType<StreetWebgpuPreview> = {
  textureFirstMip(mesh: StreetChunk) {
    const bands = this.distanceQuality;
    const resident = bands && this.distanceMipSelections.get(mesh);
    if (resident?.frame === this.frame) return resident.mip;
    const master = this.quality.textureQuality ?? "high";
    const level =
      mesh.kind === "foliage" || mesh.vegetation !== undefined || mesh.modelName?.startsWith("veg_")
        ? (this.quality.foliageTextureQuality ?? master)
        : mesh.kind === "terrain" || mesh.kind === "road"
          ? master
          : (this.quality.meshTextureQuality ?? master);
    if (!bands) return streetTextureFirstMip[level];
    const selected =
      level === "low"
        ? level
        : streetDetailAtDistance(
            streetDistance(mesh.bounds, [
              this.frameUniform[16] + (this.worldOrigin[0] - mesh.origin[0]),
              this.frameUniform[17] + (this.worldOrigin[1] - mesh.origin[1]),
              this.frameUniform[18] + (this.worldOrigin[2] - mesh.origin[2]),
            ]),
            bands,
            level,
          );
    const mip = streetTextureFirstMip[selected];
    if (resident) {
      resident.frame = this.frame;
      resident.mip = mip;
    } else this.distanceMipSelections.set(mesh, { frame: this.frame, mip });
    return mip;
  },

  colorMipMaterial(material: GpuDiffuse, requestedMip: number, preserveAtlas = false) {
    // Full resolution needs no texture metadata or alternate view.
    if (!requestedMip) return material;
    const baseMipLevel = Math.min(requestedMip, material.texture.mipLevelCount - 1);
    if (!baseMipLevel) return material;
    const key = preserveAtlas ? -baseMipLevel : baseMipLevel;
    let variants = this.colorMipMaterials.get(material);
    if (!variants) this.colorMipMaterials.set(material, (variants = new Map()));
    let variant = variants.get(key);
    if (!variant) {
      // Impostors compute tile coordinates from the atlas's original dimensions.
      const view = preserveAtlas ? material.view : material.texture.createView({ baseMipLevel });
      const sampler = preserveAtlas
        ? this.device.createSampler({
            addressModeU: "repeat",
            addressModeV: "repeat",
            minFilter: "linear",
            magFilter: "linear",
            mipmapFilter: "linear",
            lodMinClamp: baseMipLevel,
          })
        : this.sampler;
      variant = {
        texture: material.texture,
        view,
        group: this.device.createBindGroup({
          layout: this.textureLayout,
          entries: [
            { binding: 0, resource: view },
            { binding: 1, resource: sampler },
            { binding: 2, resource: { buffer: this.hasDiffuse } },
          ],
        }),
        bytes: 0,
        frame: this.frame,
        sourceKey: material.sourceKey,
      };
      variants.set(key, variant);
    }
    return variant;
  },

  hasResidentModel(mesh: StreetChunk, textures: readonly StreetTextureHandle[]) {
    return this.geometry.has(mesh) && textures.every((texture) => this.textures.has(texture));
  },

  useTextureInput(handle: StreetTextureHandle | null | undefined) {
    if (!handle || this.hasTextureInput(handle)) return true;
    this.missingTextureInputs.add(handle);
    return false;
  },

  requestVisiblePlantColor(handle: StreetTextureHandle) {
    this.missingVisibleColorInputs.add(handle);
  },

  hasTextureInput(handle: NativeTextureInput) {
    return (
      this.textures.has(handle) ||
      this.textureSources.has(handle) ||
      this.textureAdmission?.pending(handle) === true ||
      this.textureRecoverySource(handle) !== undefined
    );
  },

  hasResidentTexture(handle: StreetTextureHandle) {
    return this.textures.has(handle);
  },

  needsCoarsePromotion(resident: GpuDiffuse) {
    return Boolean(resident.coarseProp && !this.coarsePropKeys.has(resident.sourceKey!));
  },

  needsScreenMipPromotion(resident: GpuDiffuse, source?: GpuTextureSource) {
    if (!source?.screenUpgrade || (source.sourceKey && this.coarsePropKeys.has(source.sourceKey)))
      return false;
    const base = source.levels[0];
    return base.width > resident.texture.width || base.height > resident.texture.height;
  },

  skylineAtlas(handle: StreetTextureHandle) {
    const key = this.skylineAtlasInputs.get(handle);
    if (key && this.hasTextureInput(key)) return this.textureForDraw(key);
    if (!this.hasTextureInput(handle)) this.missingSkylineAtlasInputs.add(handle);
    return undefined;
  },

  textureForDraw(handle: NativeTextureInput) {
    const resident = this.textures.get(handle);
    // The first draw already refreshed both maps.
    if (resident?.frame === this.frame && this.textureInputChangeFrame < this.frame)
      return resident;
    const staged = this.textureSources.get(handle);
    // Refresh each order once per frame even when many spans use a texture.
    if (staged && staged.frame !== this.frame) {
      staged.frame = this.frame;
      this.textureSources.delete(handle);
      this.textureSources.set(handle, staged);
    }
    if (resident) {
      if (resident.frame === this.frame) return resident;
      resident.frame = this.frame;
      if (this.textureSequence !== undefined) resident.useOrder = ++this.textureSequence;
      // These categories also evict among themselves without global pressure.
      if (
        this.textureSequence === undefined ||
        resident.coarseProp ||
        "shadowOf" in handle ||
        "skylineOf" in handle
      ) {
        this.textures.delete(handle);
        this.textures.set(handle, resident);
      }
      if (!this.needsCoarsePromotion(resident) && !this.needsScreenMipPromotion(resident, staged))
        return resident;
    }
    // Keep the upload callbacks and their captured data off the resident path.
    return this.prepareTextureUpload(handle, resident, staged);
  },

  prepareTextureUpload(
    handle: NativeTextureInput,
    resident?: GpuDiffuse,
    staged?: GpuTextureSource,
  ) {
    if (this.pressure?.deferred.has(handle)) {
      this.pressure.deferred.set(handle, this.frame);
      return resident;
    }
    if (this.pressure?.recovery || this.textureAdmission?.pending(handle)) return resident;
    const source = staged ?? this.textureRecoverySource(handle);
    if (!source) {
      if (resident && "webgl" in handle) {
        this.missingTextureInputs.add(handle);
        this.missingVisibleColorInputs.add(handle);
      }
      return resident;
    }
    const { format, sourceKey } = source;
    let { levels, bytes, mipLevelCount } = source;
    const shadow = "shadowOf" in handle;
    const skyline = "skylineOf" in handle;
    const canopy = nativeCanopySource(sourceKey);
    const visibleCanopy =
      canopy && sourceKey !== undefined && this.visibleCanopyAtlasRank.has(sourceKey);
    const coarseProp =
      !shadow &&
      !skyline &&
      !canopy &&
      sourceKey !== undefined &&
      this.coarsePropKeys.has(sourceKey);
    if (coarseProp) {
      const first = levels.findIndex(
        ({ width, height }) => Math.max(width, height) <= streetWebgpuCoarseProps.maximumSide,
      );
      if (first > 0) {
        for (let i = 0; i < first; i++) {
          bytes -= source.terrainBc1 ? terrainColorBytes(levels[i]) : levels[i].bytes.byteLength;
        }
        levels = levels.slice(first);
        mipLevelCount -= first;
      }
    }
    if (
      canopy &&
      streetWebgpuFixedTextureBudget(this.residency) &&
      this.canopyAtlasTextureBytes + bytes > streetWebgpuCanopyResidency.textureBudgetBytes
    ) {
      const needed =
        this.canopyAtlasTextureBytes + bytes - streetWebgpuCanopyResidency.textureBudgetBytes;
      if (rendererReview.canopyRankedResidency)
        this.canopyAtlasReclaims.set(handle, { key: sourceKey!, bytes });
      else this.reclaimCanopyAtlasBytes = Math.max(this.reclaimCanopyAtlasBytes, needed);
      return resident;
    }
    if (
      skyline &&
      this.skylineAtlasTextureBytes + bytes > streetWebgpuSkylineAtlas.textureBudgetBytes
    ) {
      const needed =
        this.skylineAtlasTextureBytes + bytes - streetWebgpuSkylineAtlas.textureBudgetBytes;
      this.reclaimSkylineAtlasBytes = Math.max(this.reclaimSkylineAtlasBytes, needed);
      return resident;
    }
    if (
      shadow &&
      this.shadowMaskTextureBytes + bytes > streetWebgpuShadowMasks.textureBudgetBytes
    ) {
      this.reclaimShadowMaskBytes = Math.max(
        this.reclaimShadowMaskBytes,
        this.shadowMaskTextureBytes + bytes - streetWebgpuShadowMasks.textureBudgetBytes,
      );
      this.shadowMaskDeferred = true;
      return resident;
    }
    const priority = !skyline && sourceKey !== undefined && this.surfaceSourceKeys.has(sourceKey);
    const early = !skyline && Boolean(this.earlySurfaceSource(source));
    const compactMesh = !skyline && this.compactMeshSource(sourceKey, bytes);
    const foreground =
      early &&
      // The world nominates one waiting terrain page. A large page can use
      // the first upload of a frame even when it exceeds the per-frame allowance.
      (handle === this.foregroundTerrainPage ||
        (bytes <= streetWebgpuForegroundTextureHeadroomBytes &&
          sourceKey !== undefined &&
          this.foregroundSourceKeys.has(sourceKey)));
    const limit = this.residentTextureLimit(
      early || compactMesh || visibleCanopy || coarseProp,
      foreground,
      shadow,
      visibleCanopy,
      coarseProp,
    );
    const minimumSide = resident
      ? undefined
      : source.cube && priority
        ? streetWebgpuRoomRecovery.minimumCubeMipSide
        : sourceKey
          ? this.compactMaterialSides.get(sourceKey)
          : undefined;
    if (minimumSide && mipLevelCount === levels.length && this.textureBytes + bytes > limit) {
      let remaining = bytes;
      for (let i = 1; i < levels.length; i++) {
        if (Math.min(levels[i].width, levels[i].height) < minimumSide) break;
        const prior = levels[i - 1];
        remaining -= source.terrainBc1 ? terrainColorBytes(prior) : prior.bytes.byteLength;
        if (this.textureBytes + remaining > limit) continue;
        levels = levels.slice(i);
        mipLevelCount = levels.length;
        bytes = remaining;
        break;
      }
    }
    const base = levels[0];
    let width = base.width,
      height = base.height,
      compactFactor = 1;
    if (
      (coarseProp || minimumSide) &&
      supportsStreetCompactMip(format) &&
      mipLevelCount > levels.length &&
      (coarseProp
        ? Math.max(width, height) > streetWebgpuCoarseProps.maximumSide
        : this.textureBytes + bytes > limit) &&
      base.bytes.byteLength < streetWebgpuCompactMip.stagingBytesPerFrame
    ) {
      for (let factor = 2; factor <= streetWebgpuCompactMip.maximumFactor; factor *= 2) {
        const w = base.width / factor,
          h = base.height / factor;
        if (
          !Number.isInteger(w) ||
          !Number.isInteger(h) ||
          (minimumSide !== undefined && Math.min(w, h) < minimumSide)
        )
          break;
        if (coarseProp && Math.max(w, h) > streetWebgpuCoarseProps.maximumSide) continue;
        const mipCount = mipLevelCount - Math.log2(factor);
        let compactBytes = 0;
        for (let mip = 0; mip < mipCount; mip++)
          compactBytes += Math.max(1, w >> mip) * Math.max(1, h >> mip) * source.blockBytes;
        if (!coarseProp && this.textureBytes + compactBytes > limit) continue;
        width = w;
        height = h;
        bytes = compactBytes;
        compactFactor = factor;
        mipLevelCount = mipCount;
        break;
      }
    }
    if (
      coarseProp &&
      (Math.max(width, height) > streetWebgpuCoarseProps.maximumSide ||
        this.coarsePropBytes + bytes > streetWebgpuCoarseProps.textureBudgetBytes)
    )
      return resident;
    const needed = this.textureBytes + bytes - limit;
    if (needed > 0) {
      if (bytes > (this.residency.sharedBytes ?? limit)) return resident;
      this.reclaimTextureBytes = Math.max(this.reclaimTextureBytes, needed);
      if (foreground)
        this.reclaimForegroundTextureBytes = Math.max(this.reclaimForegroundTextureBytes, needed);
      if (shadow || this.drawingShadowGeometry) this.shadowMaskDeferred = true;
      if ((early || compactMesh || coarseProp) && this.reloadedTextureInputs.has(handle))
        this.reclaimReloadedTextureBytes = Math.max(this.reclaimReloadedTextureBytes, needed);
      if (!shadow && (priority || compactMesh || visibleCanopy || coarseProp))
        this.pendingPriorityTextures.add(handle);
      return resident;
    }
    const stagingBytes = compactFactor > 1 && !source.expandRgbaMips ? base.bytes.byteLength : 0;
    const untileBytes = source.terrainBc1
      ? terrainColorUploadBytes(levels)
      : source.tileLayout
        ? streetBlockUntileTransientBytes(levels, source.tileLayout)
        : base.tileLayout
          ? streetBlockUntileTransientBytes([base], base.tileLayout)
          : 0;
    const uploadBytes =
      bytes + stagingBytes + untileBytes + (source.expandRgbaMips ? source.sourceBytes : 0);
    if (
      (this.textureUploadBytes &&
        this.textureUploadBytes + uploadBytes >
          (this.pacedWorker && this.skyMotion?.moving
            ? streetWebgpuFramePacing.movingTextureUploadBytes
            : streetWebgpuTextureUploadBytesPerFrame)) ||
      (stagingBytes && !this.compactMip.canStage(stagingBytes))
    ) {
      this.deferredUpload = true;
      if (shadow || this.drawingShadowGeometry) this.shadowMaskDeferred = true;
      if (!shadow && (priority || compactMesh || visibleCanopy || coarseProp))
        this.pendingPriorityTextures.add(handle);
      return resident;
    }
    const size = [width, height, source.cube ? streetCubeFaceCount : (source.arrayLayers ?? 1)];
    // Compressed subresources use complete blocks even past the logical mip bounds.
    const generateMips = compactFactor > 1 || mipLevelCount > levels.length;
    const descriptor: GPUTextureDescriptor = {
      size,
      format,
      mipLevelCount,
      usage:
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.TEXTURE_BINDING |
        (this.terrainTablePipeline ||
        source.sourceKey?.startsWith(detailAtlasSlicePrefix) ||
        batchTextureFormat(format, Boolean(this.orderedSurfacePipelines))
          ? GPUTextureUsage.COPY_SRC
          : 0) |
        (generateMips || source.terrainBc1 ? GPUTextureUsage.RENDER_ATTACHMENT : 0),
    };
    // Write the encoded bytes through a linear view and sample through the default sRGB view.
    if (source.terrainBc1 && format === "rgba8unorm-srgb") descriptor.viewFormats = ["rgba8unorm"];
    const direct =
      this.textureAdmission &&
      "webgl" in handle &&
      !coarseProp &&
      !generateMips &&
      levels === source.levels &&
      isDirectMaterialTexture(source);
    // A coarse resident covers the draw until the replacement's scoped
    // allocation and upload have both completed.
    // Compact uploads must downsample into their smaller allocation before
    // generating mips. The admission path uploads the selected source levels directly.
    if (this.textureAdmission && "webgl" in handle && compactFactor === 1 && (resident || direct)) {
      const recipe = this.textureReloadRecipe?.(handle);
      const accepted = this.textureAdmission.enqueue({
        key: handle,
        bytes: uploadBytes,
        residentBytes: bytes,
        valid:
          recipe || resident
            ? () =>
                (!recipe || this.textureReloadRecipe?.(handle) === recipe) &&
                (!resident ||
                  (this.textures.get(handle) === resident &&
                    (this.needsCoarsePromotion(resident) ||
                      this.needsScreenMipPromotion(resident, source))))
            : undefined,
        allocate: () => this.device.createTexture(descriptor),
        upload: (texture) => {
          this.writeTextureLevels(
            texture,
            levels === source.levels && mipLevelCount === source.mipLevelCount
              ? source
              : { ...source, levels, bytes, mipLevelCount },
          );
          const view = source.arrayLayers
            ? texture.createView({ dimension: "2d", arrayLayerCount: 1 })
            : texture.createView();
          const group = this.device.createBindGroup({
            layout: this.textureLayout,
            entries: [
              { binding: 0, resource: view },
              { binding: 1, resource: this.sampler },
              { binding: 2, resource: { buffer: this.hasDiffuse } },
            ],
          });
          return {
            texture,
            view,
            group,
            bytes,
            frame: 0,
            sourceKey,
            ordinaryDirect: direct ? true : undefined,
          };
        },
        publish: (diffuse) => {
          if (resident) this.evictTexture(handle, resident);
          if (this.textureSequence !== undefined) diffuse.useOrder = ++this.textureSequence;
          this.textures.set(handle, diffuse);
          this.shadowTextureReady(handle);
          this.textureBytes += bytes;
          this.reloadedTextureInputs.delete(handle);
          if (early) this.residentEarlyTextures.add(handle);
        },
      });
      if (accepted) this.textureRecoveryLeases.release(handle, source);
      else {
        this.deferredUpload = true;
        if (this.drawingShadowGeometry) this.shadowMaskDeferred = true;
      }
      return resident;
    }
    const texture = this.device.createTexture(descriptor);
    if (source.expandRgbaMips && source.tileLayout) {
      const encoder = (this.mipEncoder ??= this.device.createCommandEncoder({
        label: "Explore mip uploads",
      }));
      this.blockUntile.expand(encoder, texture, base, source.tileLayout, compactFactor, 0);
      this.encodeTextureMips(texture, mipLevelCount, 0, encoder);
    } else if (compactFactor > 1 && supportsStreetCompactMip(format)) {
      const encoder = (this.mipEncoder ??= this.device.createCommandEncoder({
        label: "Explore mip uploads",
      }));
      this.compactMip.encode(encoder, texture, format, base, compactFactor);
      this.encodeTextureMips(texture, mipLevelCount, 0);
    } else
      this.writeTextureLevels(
        texture,
        levels === source.levels ? source : { ...source, levels, bytes, mipLevelCount },
      );
    const view = source.cube
      ? texture.createView({ dimension: "cube" })
      : source.arrayLayers
        ? texture.createView({ dimension: "2d", arrayLayerCount: 1 })
        : texture.createView();
    const group = source.cube
      ? this.fallback.group
      : this.device.createBindGroup({
          layout: this.textureLayout,
          entries: [
            { binding: 0, resource: view },
            { binding: 1, resource: this.sampler },
            {
              binding: 2,
              resource: {
                buffer: shadow && format === "r8unorm" ? this.redShadowMask! : this.hasDiffuse,
              },
            },
          ],
        });
    const diffuse: GpuDiffuse = {
      texture,
      view,
      group,
      bytes,
      frame: this.frame,
      useOrder: this.textureSequence === undefined ? undefined : ++this.textureSequence,
      sourceKey,
      coarseProp: coarseProp ? true : undefined,
    };
    if (resident) this.evictTexture(handle, resident);
    if (coarseProp) this.coarsePropBytes += bytes;
    this.textures.set(handle, diffuse);
    this.shadowTextureReady(handle);
    if (canopy) this.canopyAtlasReclaims.delete(handle);
    if (shadow) this.shadowMaskTextureBytes += bytes;
    else if (skyline) this.skylineAtlasTextureBytes += bytes;
    else if (canopy) this.canopyAtlasTextureBytes += bytes;
    else {
      this.reloadedTextureInputs.delete(handle);
      if (early) this.residentEarlyTextures.add(handle);
    }
    this.textureBytes += bytes;
    this.textureUploadBytes += uploadBytes;
    if ("webgl" in handle) this.textureRecoveryLeases.release(handle, source);
    return diffuse;
  },

  textureRecoverySource(handle: NativeTextureInput) {
    return this.textureReloadRecipe && "webgl" in handle
      ? this.textureRecoveryLeases.get(handle, this.textureReloadRecipe)
      : undefined;
  },

  async reclaimTextureAdmission(bytes: number) {
    const candidates: {
      handle: StreetTextureHandle;
      resident: GpuDiffuse;
      recipe: object;
      source?: GpuTextureSource;
    }[] = [];
    for (const [handle, resident] of texturesInUseOrder(this)) {
      if (
        !resident.ordinaryDirect ||
        !("webgl" in handle) ||
        resident.frame === this.frame ||
        this.selectedShadowMask(handle) ||
        !this.ordinaryTextureDraws.has(handle)
      )
        continue;
      const recipe = this.textureReloadRecipe?.(handle);
      if (!recipe) continue;
      const staged = this.textureSources.get(handle);
      const source =
        staged &&
        isDirectMaterialTexture(staged) &&
        staged.sourceKey === resident.sourceKey &&
        staged.bytes === resident.bytes
          ? staged
          : undefined;
      candidates.push({ handle, resident, recipe, source });
    }
    // Try eviction order first, then the largest inactive candidates. Reserve
    // a full recovery set before destroying any of its resident textures.
    const reserveVictims = () => {
      const reserved: typeof candidates = [];
      let reclaimable = 0;
      for (const candidate of candidates) {
        const { handle, resident, recipe, source } = candidate;
        if (!this.textureRecoveryLeases.reserve(handle, recipe, resident.bytes, source)) continue;
        reserved.push(candidate);
        reclaimable += resident.bytes;
        if (reclaimable >= bytes) return reserved;
        if (reserved.length === streetWebgpuTextureAdmission.texturesPerBatch) break;
      }
      for (const { handle } of reserved) this.textureRecoveryLeases.cancel(handle);
    };
    let selected = reserveVictims();
    if (!selected) {
      candidates.sort((a, b) => b.resident.bytes - a.resident.bytes);
      selected = reserveVictims();
    }
    if (!selected)
      throw new GPUOutOfMemoryError(
        "WebGPU ran out of memory. Insufficient inactive textures could be released.",
      );
    for (const { handle, resident } of selected) this.evictTexture(handle, resident);
    await this.device.queue.onSubmittedWorkDone();
  },

  writeTextureLevels(texture: GPUTexture, source: GpuTextureSource, layer = 0) {
    const endUpload = streetRendererTrace?.("Submit texture upload", source.sourceKey ?? "Texture");
    try {
      const { levels, blockSide, blockBytes, mipLevelCount, cube, tileLayout, expandRgbaMips } =
        source;
      if (source.terrainBc1) {
        const encoder = (this.mipEncoder ??= this.device.createCommandEncoder({
          label: "Explore mip uploads",
        }));
        this.blockUntile.decodeTerrainColor(encoder, texture, levels, layer);
        return;
      }
      if (expandRgbaMips && tileLayout) {
        const encoder = (this.mipEncoder ??= this.device.createCommandEncoder({
          label: "Explore mip uploads",
        }));
        this.blockUntile.expand(encoder, texture, levels[0], tileLayout, 1, layer);
        this.encodeTextureMips(texture, mipLevelCount, layer, encoder);
        return;
      }
      // A terrain pool can have one complete tiled base followed by
      // linear mips. Slicing off that base drops the tile tag with it.
      const base = levels[0];
      const layout = tileLayout ?? base.tileLayout;
      if (layout) {
        const encoder = (this.mipEncoder ??= this.device.createCommandEncoder({
          label: "Explore mip uploads",
        }));
        this.blockUntile.encode(encoder, texture, tileLayout ? levels : [base], layout, layer);
        if (tileLayout) return;
      }
      for (const [mipLevel, level] of levels.entries()) {
        if (mipLevel === 0 && layout) continue;
        const columns = Math.ceil(level.width / blockSide),
          rows = Math.ceil(level.height / blockSide);
        const rowBytes = columns * blockBytes,
          faceBytes = rowBytes * rows;
        const layers = cube ? streetCubeFaceCount : (source.arrayLayers ?? 1);
        for (let face = 0; face < layers; face++) {
          const bytes =
            layers > 1
              ? level.bytes.subarray(face * faceBytes, (face + 1) * faceBytes)
              : level.bytes;
          this.device.queue.writeTexture(
            { texture, mipLevel, origin: [0, 0, layer + face] },
            bytes,
            { bytesPerRow: rowBytes },
            [columns * blockSide, rows * blockSide],
          );
        }
      }
      if (mipLevelCount > levels.length) this.encodeTextureMips(texture, mipLevelCount, layer);
    } finally {
      endUpload?.();
    }
  },

  encodeTextureMips(
    this: StreetWebgpuPreview,
    texture: GPUTexture,
    count: number,
    layer: number,
    encoder = (this.mipEncoder ??= this.device.createCommandEncoder({
      label: "Explore mip uploads",
    })),
  ) {
    encodeStreetTextureMips(
      this.device,
      encoder,
      this.mipPipelines.get(texture.format)!,
      this.mipSampler,
      texture,
      count,
      layer,
    );
  },

  canopyResidencyRank(handle: NativeTextureInput, key: string) {
    if ("webgl" in handle && this.isCanopyShadowInput(handle)) return -Infinity;
    return this.visibleCanopyAtlasRank.get(key) ?? Infinity;
  },

  reclaimRankedCanopyAtlases() {
    if (!this.canopyAtlasReclaims.size) return 0;
    const contenders = [...this.canopyAtlasReclaims].map(([handle, { key, bytes }]) => ({
      rank: this.canopyResidencyRank(handle, key),
      bytes,
    }));
    contenders.sort((a, b) => a.rank - b.rank);
    const victims: { handle: NativeTextureInput; entry: GpuDiffuse; rank: number }[] = [];
    for (const [handle, entry] of this.textures) {
      if (entry.frame !== this.frame && nativeCanopySource(entry.sourceKey))
        victims.push({ handle, entry, rank: this.canopyResidencyRank(handle, entry.sourceKey!) });
    }
    victims.sort((a, b) => b.rank - a.rank);
    for (const { rank, bytes } of contenders) {
      const needed =
        this.canopyAtlasTextureBytes + bytes - streetWebgpuCanopyResidency.textureBudgetBytes;
      if (needed <= 0) continue;
      let available = 0;
      for (const [index, { rank: victimRank, entry }] of victims.entries()) {
        if (victimRank <= rank) break;
        available += entry.bytes;
        if (available < needed) continue;
        for (const { handle, entry } of victims.slice(0, index + 1))
          this.evictTexture(handle, entry);
        return available;
      }
    }
    return 0;
  },

  reclaimTextureSpace() {
    let reclaimed = 0;
    if (this.reclaimShadowMaskBytes)
      for (const [handle, entry] of this.textures) {
        if (reclaimed >= this.reclaimShadowMaskBytes) break;
        if (
          "shadowOf" in handle &&
          entry.frame !== this.frame &&
          !this.selectedShadowMask(handle.shadowOf)
        ) {
          reclaimed += entry.bytes;
          this.evictTexture(handle, entry);
        }
      }
    if (this.reclaimSkylineAtlasBytes)
      for (const [handle, entry] of this.textures) {
        if (reclaimed >= this.reclaimSkylineAtlasBytes) break;
        if ("skylineOf" in handle && entry.frame !== this.frame) {
          reclaimed += entry.bytes;
          this.evictTexture(handle, entry);
        }
      }
    if (this.reclaimCanopyAtlasBytes) {
      let canopyReclaimed = 0;
      for (const [handle, entry] of this.textures) {
        if (canopyReclaimed >= this.reclaimCanopyAtlasBytes) break;
        if (nativeCanopySource(entry.sourceKey) && entry.frame !== this.frame) {
          canopyReclaimed += entry.bytes;
          this.evictTexture(handle, entry);
        }
      }
      reclaimed += canopyReclaimed;
    }
    reclaimed += this.reclaimRankedCanopyAtlases();
    if (!this.reclaimTextureBytes) return reclaimed > 0;
    if (this.releaseInactiveTerrain) {
      const before = this.textureBytes;
      this.releaseInactiveTerrain();
      reclaimed += before - this.textureBytes;
    }
    // Submit all references from this frame before destroying textures.
    // Prefer evicting resources that this frame did not use.
    if (this.orderedMeshTextureBytes && reclaimed < this.reclaimTextureBytes) {
      const before = this.orderedMeshTextureBytes;
      this.releaseOrderedMeshBatches(this.frame - 1);
      reclaimed += before - this.orderedMeshTextureBytes;
    }
    for (const batch of this.terrainTableBatches) {
      if (reclaimed >= this.reclaimTextureBytes) break;
      const before = this.terrainTableTextureBytes;
      this.releaseTerrainTable(batch);
      reclaimed += before - this.terrainTableTextureBytes;
    }
    if (this.terrainCellBatch && reclaimed < this.reclaimTextureBytes) {
      reclaimed += this.terrainCellBatch.textureBytes;
      this.releaseTerrainCellBatch();
    }
    for (const [key, entry] of this.detailArrays) {
      if (entry.frame === this.frame || reclaimed >= this.reclaimTextureBytes) break;
      reclaimed += entry.bytes;
      this.deleteDetailArray(key, entry);
    }
    for (const [handle, diffuse] of texturesInUseOrder(this)) {
      if (diffuse.frame === this.frame || reclaimed >= this.reclaimTextureBytes) break;
      // The colour pass leaves these inputs idle between cascade rebuilds.
      if ("shadowOf" in handle && this.selectedShadowMask(handle.shadowOf)) continue;
      reclaimed += diffuse.bytes;
      this.evictTexture(handle, diffuse);
    }
    // Foreground inputs can arrive when every entry was drawn in the current
    // frame. Release recoverable lower-priority inputs after submission.
    const urgent =
      Math.max(
        this.reclaimForegroundTextureBytes,
        Math.min(this.reclaimReloadedTextureBytes, streetWebgpuTextureReturnReclaimBytes),
      ) - reclaimed;
    if (urgent > 0) {
      let replaced = 0;
      const foreground = this.reclaimForegroundTextureBytes > reclaimed;
      const reloadable: { handle: StreetTextureHandle; entry: GpuDiffuse }[] = [];
      for (const [handle, entry] of this.textures) {
        if (replaced >= urgent) break;
        if (
          entry.objectFrame !== this.frame ||
          entry.surfaceFrame === this.frame ||
          !entry.sourceKey ||
          this.surfaceSourceKeys.has(entry.sourceKey) ||
          this.compactMeshSource(entry.sourceKey, entry.bytes) ||
          (!foreground && replaced + entry.bytes > streetWebgpuTextureReturnReclaimBytes)
        )
          continue;
        if (!this.textureSources.has(handle)) {
          if (foreground && "webgl" in handle && this.ordinaryTextureDraws.has(handle))
            reloadable.push({ handle, entry });
          continue;
        }
        replaced += entry.bytes;
        this.evictTexture(handle, entry);
      }
      // A settled scene may retain GPU objects after their staging payloads
      // have all been dropped. Keep a reload route for any additional victim.
      for (const { handle, entry } of reloadable) {
        if (replaced >= urgent) break;
        const recipe = this.textureReloadRecipe?.(handle);
        if (!recipe || !this.textureRecoveryLeases.reserve(handle, recipe, entry.bytes)) continue;
        replaced += entry.bytes;
        this.evictTexture(handle, entry);
      }
      if (replaced) this.objectTextureReclaimFrame = this.frame;
      reclaimed += replaced;
    }
    return reclaimed > 0;
  },
};
