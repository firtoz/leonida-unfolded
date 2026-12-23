import { rendererReview } from "../inspection/street-renderer-review";
import { decodedMaskSlice } from "../materials/street-material-mask";
import type { StreetWebgpuQualityOptions } from "../webgpu/street-webgpu-quality";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import { streetWebgpuStaticLayerRetentionMeters } from "../webgpu/street-webgpu-constants";
import type { StreetWebgpuPreview } from "../webgpu/street-webgpu-preview";
import {
  streetCubeFaceCount,
  streetInteriorCubePrefix,
  streetRoomCubeUnit,
  type StreetCubeTexture,
} from "../environment/street-cube-texture";
import {
  authoredDiffusePrefix,
  detailAtlasSlicePrefix,
  dynamicTerrainPrefix,
  isTerrainBlockChain,
  isTerrainColorChain,
  terrainColorPrefix,
  terrainColorBytes,
  terrainNativeColorPrefix,
  isTerrainSurfaceChain,
  materialMaskChainPrefix,
  materialMaskPrefix,
  roomGlassTexturePrefix,
  streetBlueNoiseId,
  terrainNormalPrefix,
  batchReliefPrefix,
  batchSurfacePrefix,
  layeredBatchPrefix,
  terrainParallaxControlPrefix,
  terrainChannels,
  terrainSurfaceMip,
  terrainHeightPrefix,
  terrainTexturePrefix,
  terrainWeightPrefix,
  type StreetBlockTexture,
  type StreetTerrainHeightUpload,
  type StreetTextureImage,
} from "../terrain/street-terrain-material";
import {
  roadControlPrefix,
  roadHeightPrefix,
  roadSurfacePrefix,
  roadTintPrefix,
  roadSurfaceTintPrefix,
  roadWeightPrefix,
  roadHeightBlueAlpha,
  type RoadHeightMip,
} from "../materials/street-road-material";
import { streetDistance } from "../streaming/street-priority";
import {
  closeMaterialPrefix,
  compressedMaterialFormats,
  compressedRoadColorFormats,
} from "../streaming/street-capacity";
import { streetWaterHeightCoveragePrefix } from "../water/street-water-constants";
import type { StreetWaterHeightCoverage } from "../water/street-inland-water";
import type { StreetWaterOptics } from "../water/street-water-optics";
import { uploadStreetWaterMips, type StreetWaterMaterials } from "../water/street-water-materials";
import {
  canopyAtlasPrefix,
  nativeCanopyAtlasPrefix,
  type StreetCanopyShadowMip,
} from "../foliage/street-canopy-atlas";
import type { StreetLighting } from "../lighting/street-lighting";
import type { Chunk } from "./street-world-types";
import { type StreetWorld } from "./street-world";
import {
  terrainTextureBudget,
  largestTerrainWeight,
  terrainTintPrefix,
} from "./street-world-render-inputs.hot";

type LightingState = Pick<
  StreetLighting,
  | "sunDirection"
  | "sunlight"
  | "waveStrength"
  | "plantWind"
  | "plantWindPhase"
  | "plantWindResponse"
>;

export interface StreetWorldTexturesMethods {
  refreshTextures(): void;
  setLighting(lighting?: LightingState): void;
  setLiveGraphicsQuality(quality: StreetWebgpuQualityOptions): StreetWebgpuPreview | undefined;
  setWaterOptics(source: StreetWaterOptics): boolean;
  setWaterTileRegion(source?: StreetWaterOptics): boolean;
  deleteWaterOptics(optics: StreetWorld["waterOptics"]): void;
  uploadWaterOptics(source: StreetWaterOptics):
    | { source: StreetWaterOptics; scattering?: undefined; extinction?: undefined }
    | {
        source: StreetWaterOptics;
        scattering: WebGLTexture | undefined;
        extinction: WebGLTexture | undefined;
      };
  setWaterMaterials(source: StreetWaterMaterials): boolean;
  deleteMaterialTexture(texture: StreetTextureHandle): void;
  rememberNativeStaticTextures(
    chunk: Chunk,
    handles: readonly (StreetTextureHandle | undefined)[],
  ): void;
  retainsNativeStaticTexture(texture: StreetTextureHandle): boolean;
  trimTerrainTextures(previous?: ReadonlySet<string>): void;
  stageNativeColor(
    texture: StreetTextureHandle,
    id: string,
    ground: boolean,
    image: StreetTextureImage | null,
    compressed: StreetBlockTexture | undefined,
    baseOnly: boolean,
    srgb: boolean,
    authoredMips?: boolean,
    mipSide?: number,
    screenUpgrade?: boolean,
  ): void;
  stageNativeRoadControl(
    texture: StreetTextureHandle,
    id: string,
    ground: boolean,
    image: StreetTextureImage,
  ): void;
  terrainColorBlockFormats(id: string): Record<"bc1" | "bc7", number | undefined> | undefined;
  textureRequestCompression(id: string, ground: boolean): number | undefined;
  restoreNativeTexture(
    serial: number,
    image: StreetTextureImage | null,
    compressed?: StreetBlockTexture,
    roadHeightMips?: RoadHeightMip[],
    cube?: StreetCubeTexture,
    canopyShadowMips?: StreetCanopyShadowMip[],
    waterCoverage?: StreetWaterHeightCoverage,
    packedTerrainHeight?: StreetTerrainHeightUpload,
  ): void;
  installTexture(
    id: string,
    image: StreetTextureImage | null,
    ground: boolean,
    compressed?: StreetBlockTexture,
    cube?: StreetCubeTexture,
    roadHeightMips?: RoadHeightMip[],
    nativeReload?: number,
    canopyShadowMips?: StreetCanopyShadowMip[],
    waterCoverage?: StreetWaterHeightCoverage,
    mipSide?: number,
    packedTerrainHeight?: StreetTerrainHeightUpload,
  ): void;
}

// Arrivals can invalidate demand before the next plan is due. Stop
// resubmitting the missing input from the old plan in the meantime.
function terrainTextureMissing(world: StreetWorld, id: string) {
  world.terrainMissing.add(id);
  world.terrainWanted.delete(id);
  world.layeredMaterialWanted.delete(id);
  if (world.foregroundTerrainTextures.includes(id))
    world.foregroundTerrainTextures = world.foregroundTerrainTextures.filter((key) => key !== id);
  world.textureSelectionDirty = true;
}

export const streetWorldTextures: StreetWorldTexturesMethods & ThisType<StreetWorld> = {
  refreshTextures() {
    this.terrainReturns?.clear();
    if (this.occlusionReview) this.occlusionRevision++;
    this.shadowRevision++;
    this.reflectionMaterials++;
    this.textureView = undefined;
    this.pendingTexturePlan = undefined;
    for (const texture of this.textures.values()) if (texture) this.deleteMaterialTexture(texture);
    for (const texture of this.closeTextures.values())
      if (texture) this.deleteMaterialTexture(texture);
    for (const texture of this.groundTextures.values())
      if (texture) this.deleteMaterialTexture(texture);
    for (const texture of this.terrainTextures.values()) this.deleteMaterialTexture(texture);
    for (const texture of this.canopyTextures.values())
      if (texture) this.deleteMaterialTexture(texture);
    this.nativeReloads.clear();
    this.nativeReloadFocus.clear();
    this.visibleReloadNext = false;
    this.yieldToVisibleQueue = false;
    this.nearbyFoliageInputs?.clear();
    this.textures.clear();
    this.pending.clear();
    this.materialMipTargets.clear();
    this.materialMipUpgrades.clear();
    this.foregroundRoadPending.clear();
    this.closeTextures.clear();
    this.closeWanted.clear();
    this.closeGroundWanted.clear();
    this.closeRequested.clear();
    this.canopyTextures.clear();
    this.canopyPending.clear();
    this.canopyWanted.clear();
    this.groundTextures.clear();
    this.groundPending.clear();
    this.terrainTextures.clear();
    this.terrainPending.clear();
    this.foregroundTerrainTextures = [];
    this.terrainMissing.clear();
    this.terrainWeightSizes.clear();
    this.terrainTextureSizes.clear();
    this.terrainTextureBytes = 0;
  },

  setLighting(lighting?: LightingState) {
    const enabled = lighting !== undefined;
    const direction = lighting && lighting.sunlight[0] > 0 ? lighting.sunDirection : undefined;
    const wind = lighting?.plantWind;
    const response = lighting?.plantWindResponse;
    const windChanged =
      this.shadowWindPhase !== lighting?.plantWindPhase ||
      response?.[0] !== this.shadowWindResponse?.[0] ||
      response?.[1] !== this.shadowWindResponse?.[1] ||
      response?.[2] !== this.shadowWindResponse?.[2] ||
      wind?.[0] !== this.shadowWind?.[0] ||
      wind?.[1] !== this.shadowWind?.[1];
    const previous = this.shadowLightDirection;
    const sameDirection =
      direction === previous ||
      (direction && previous && direction.every((value, axis) => value === previous[axis]));
    const waveStrength = Math.fround(lighting?.waveStrength ?? 1);
    if (
      this.lightingMaterials === enabled &&
      sameDirection &&
      !windChanged &&
      waveStrength === this.occlusionWaveStrength
    )
      return;
    this.lightingMaterials = enabled;
    this.shadowLightDirection = direction;
    if (windChanged) {
      this.shadowWind = wind;
      this.shadowWindResponse = response;
      this.shadowWindPhase = lighting?.plantWindPhase;
      this.shadowRevision++;
    }
    this.occlusionWaveStrength = waveStrength;
    this.streamShadowAxes = undefined;
    this.invalidateRenderingDepth();
  },

  setLiveGraphicsQuality(quality: StreetWebgpuQualityOptions) {
    const preview = this.webgpuPreview;
    if (!preview) return;
    this.invalidateRenderingDepth();
    const needsCoverage = quality.foliageCoverage && !preview.usesFoliageCoverage;
    const handoff = preview.usesFoliageShadowHandoff;
    const terrainLips = preview.usesTerrainLipShadows;
    const detail = preview.usesLocalShadowDetail;
    const meshLod = preview.meshLodScale;
    const foliageLod = preview.foliageLodScale;
    const bands = preview.distanceQuality;
    preview.setLiveQuality(quality);
    const lodChanged =
      meshLod !== preview.meshLodScale ||
      foliageLod !== preview.foliageLodScale ||
      bands?.nearMeters !== preview.distanceQuality?.nearMeters ||
      bands?.farMeters !== preview.distanceQuality?.farMeters;
    if (lodChanged) this.visibilityPlan = undefined;
    if (terrainLips && !preview.usesTerrainLipShadows) this.terrainLipShadows.stop();
    if (
      handoff !== preview.usesFoliageShadowHandoff ||
      terrainLips !== preview.usesTerrainLipShadows ||
      detail !== preview.usesLocalShadowDetail ||
      lodChanged
    )
      this.shadowRevision++;
    if (needsCoverage)
      for (const { mesh, bounds } of this.chunks.values())
        preview.updateFoliageCoverage(mesh, bounds);
    this.textureSelectionDirty = true;
    return preview;
  },

  setWaterOptics(source: StreetWaterOptics) {
    if (this.waterOptics?.source === source) return false;
    this.deleteWaterOptics(this.waterOptics);
    if (this.usesNativeRenderer) {
      this.waterOptics = { source };
      return Boolean(this.webgpuPreview?.setWaterOptics(source));
    }
    this.waterOptics = this.uploadWaterOptics(source);
    return Boolean(this.waterOptics.scattering && this.waterOptics.extinction);
  },

  setWaterTileRegion(source?: StreetWaterOptics) {
    if (this.waterTileRegion?.source === source) return false;
    this.deleteWaterOptics(this.waterTileRegion);
    if (this.usesNativeRenderer) {
      this.waterTileRegion = source ? { source } : undefined;
      this.webgpuPreview?.setWaterOptics(source, true);
    } else this.waterTileRegion = source ? this.uploadWaterOptics(source) : undefined;
    return true;
  },

  deleteWaterOptics(optics: StreetWorld["waterOptics"]) {
    if (optics?.scattering) this.gl?.deleteTexture(optics.scattering);
    if (optics?.extinction) this.gl?.deleteTexture(optics.extinction);
  },

  uploadWaterOptics(source: StreetWaterOptics) {
    const { gl } = this;
    if (!gl) return { source };
    const format = gl.getExtension(
      "EXT_texture_compression_bptc",
    )?.COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT;
    if (!format) return { source };
    const upload = ({ width, height, bytes }: StreetWaterOptics["scattering"]) => {
      const texture = gl.createTexture();
      if (!texture) return;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.compressedTexImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, bytes);
      return texture;
    };
    gl.activeTexture(gl.TEXTURE2);
    const scattering = upload(source.scattering),
      extinction = upload(source.extinction);
    gl.activeTexture(gl.TEXTURE1);
    return { source, scattering, extinction };
  },

  setWaterMaterials(source: StreetWaterMaterials) {
    if (this.waterMaterials?.source === source) return false;
    const { gl } = this;
    if (this.waterMaterials?.bump) gl?.deleteTexture(this.waterMaterials.bump);
    if (this.waterMaterials?.foam) gl?.deleteTexture(this.waterMaterials.foam);
    if (this.usesNativeRenderer) {
      this.waterMaterials = { source };
      return Boolean(this.webgpuPreview?.setWaterMaterials(source));
    }
    if (!gl) return false;
    const bc3 = gl.getExtension("WEBGL_compressed_texture_s3tc")?.COMPRESSED_RGBA_S3TC_DXT5_EXT;
    const bc7 = this.gpuMaterialFormats.bc7;
    gl.activeTexture(gl.TEXTURE11);
    const bump = uploadStreetWaterMips(gl, source.bump, bc3);
    gl.activeTexture(gl.TEXTURE4);
    const foam = uploadStreetWaterMips(gl, source.foam, bc7);
    gl.activeTexture(gl.TEXTURE1);
    this.waterMaterials = { source, bump, foam };
    return Boolean(bump || foam);
  },

  deleteMaterialTexture(texture: StreetTextureHandle) {
    const relief = this.sectorReliefs.get(texture);
    if (relief) {
      this.webgpuPreview?.deleteTexture(relief.packed);
      this.sectorReliefs.delete(texture);
    }
    const normal = this.detailNormals.get(texture);
    if (normal) {
      this.nativeTextureRecipes.delete(normal);
      this.webgpuPreview?.deleteTexture(normal);
      if (normal.webgl) this.gl?.deleteTexture(normal.webgl);
      this.detailNormals.delete(texture);
    }
    this.nativeTextureRecipes.delete(texture);
    this.webgpuPreview?.deleteTexture(texture);
    if (texture.webgl) this.gl?.deleteTexture(texture.webgl);
  },

  rememberNativeStaticTextures(
    chunk: Chunk,
    handles: readonly (StreetTextureHandle | undefined)[],
  ) {
    if (chunk.drawDistance > streetWebgpuStaticLayerRetentionMeters ** 2) return;
    for (const handle of handles) {
      if (!handle) continue;
      let owners = this.nativeStaticTextureOwners.get(handle);
      if (!owners) this.nativeStaticTextureOwners.set(handle, (owners = new Set()));
      owners.add(chunk.mesh.id);
    }
  },

  retainsNativeStaticTexture(texture: StreetTextureHandle) {
    const eye = this.streamCamera?.eye,
      owners = this.nativeStaticTextureOwners.get(texture);
    if (!eye || !owners) return false;
    let nearby = false;
    for (const id of owners) {
      const chunk = this.chunks.get(id);
      if (!chunk) owners.delete(id);
      else if (streetDistance(chunk.bounds, eye) <= streetWebgpuStaticLayerRetentionMeters ** 2)
        nearby = true;
    }
    return nearby;
  },

  trimTerrainTextures(previous) {
    const retained = this.terrainReturns?.prepare(previous);
    if (this.loading || this.terrainTextureBytes <= terrainTextureBudget) {
      retained?.balance();
      return;
    }
    for (const [id, texture] of this.terrainTextures) {
      // Keep a painted nearby layer group intact while the camera turns away.
      // Native device residency and regional chunk ownership still apply.
      if (this.terrainWanted.has(id) || this.retainsNativeStaticTexture(texture)) continue;
      const bytes = this.terrainTextureSizes.get(id) ?? 0;
      if (!previous?.has(id) || !retained?.keep(id, texture, bytes))
        this.deleteMaterialTexture(texture);
      this.terrainTextures.delete(id);
      this.terrainTextureBytes -= bytes;
      this.terrainTextureSizes.delete(id);
      if (this.terrainTextureBytes <= terrainTextureBudget) break;
    }
    retained?.balance();
  },

  stageNativeColor(
    texture: StreetTextureHandle,
    id: string,
    ground: boolean,
    image: StreetTextureImage | null,
    compressed: StreetBlockTexture | undefined,
    baseOnly: boolean,
    srgb: boolean,
    authoredMips = true,
    mipSide?: number,
    screenUpgrade = false,
  ) {
    const preview = this.webgpuPreview;
    if (!preview?.acceptsStreamingSources) return;
    this.nativeTextureRecipes.set(texture, {
      id,
      ground,
      kind: "color",
      format: compressed?.format,
      baseOnly,
      srgb,
      authoredMips,
      expandRgbaMips: compressed?.expandRgbaMips,
      mipSide,
    });
    preview.installTexture(
      texture,
      image && !authoredMips ? { ...image, authoredMips: undefined } : image,
      compressed,
      baseOnly,
      srgb,
      id,
      false,
      ground && id.startsWith("0x"),
      screenUpgrade,
    );
  },

  stageNativeRoadControl(
    texture: StreetTextureHandle,
    id: string,
    ground: boolean,
    image: StreetTextureImage,
  ) {
    const preview = this.webgpuPreview;
    if (!preview?.acceptsStreamingSources) return;
    const red = new Uint8Array(image.width * image.height);
    for (let i = 0; i < red.length; i++) red[i] = image.rgba[i * 4];
    this.nativeTextureRecipes.set(texture, { id, ground, kind: "roadControl" });
    preview.installRoadControl(texture, image.width, image.height, red, id);
  },

  terrainColorBlockFormats(id: string) {
    if (id.startsWith(authoredDiffusePrefix)) return this.gpuRoadColorFormats;
    if (id.startsWith(materialMaskChainPrefix)) return this.gpuMaterialFormats;
  },

  textureRequestCompression(id: string, ground: boolean) {
    const native = this.usesNativeRenderer;
    const { bc1, bc7, tiled } = compressedMaterialFormats;
    if (id.startsWith(terrainTexturePrefix)) {
      if (id.startsWith(terrainWeightPrefix))
        return native || this.gpuMaterialFormats.bc1 ? bc1 : undefined;
      if (
        (native || this.roomGlassCompression !== undefined) &&
        id.startsWith(roomGlassTexturePrefix)
      )
        return bc7;
      if (native && (id.startsWith(terrainHeightPrefix) || isTerrainBlockChain(id))) {
        if (isTerrainColorChain(id))
          return !ground &&
            rendererReview.terrainBlockUpload &&
            this.webgpuPreview?.blockUntile?.terrainColors
            ? bc1 | (rendererReview.terrainUntile ? tiled : 0)
            : undefined;
        const height = id.startsWith(terrainHeightPrefix);
        const untile =
          rendererReview.terrainUntile &&
          (height || (rendererReview.terrainBlockUpload && isTerrainSurfaceChain(id)));
        return (height ? bc7 : bc1 | bc7) | (untile ? tiled : 0);
      }
      const formats = this.terrainColorBlockFormats(id);
      if (formats) return (formats.bc1 ? bc1 : 0) | (formats.bc7 ? bc7 : 0);
      return;
    }
    const material = native ? bc1 | bc7 : this.materialCompression;
    if (id.startsWith(closeMaterialPrefix)) {
      const roadColor = native
        ? compressedRoadColorFormats.bc1 | compressedRoadColorFormats.bc7
        : this.roadColorCompression;
      return id.startsWith(closeMaterialPrefix + roadSurfacePrefix)
        ? roadColor
        : ground
          ? 0
          : native
            ? material | tiled
            : material;
    }
    if (ground) return;
    if (native && id.startsWith("0x")) return material | tiled;
    const format = id.startsWith(roadHeightPrefix)
      ? bc1 | bc7
      : id.startsWith("0x") || id.startsWith(roadWeightPrefix)
        ? bc1
        : 0;
    return material & format || undefined;
  },

  restoreNativeTexture(
    serial: number,
    image: StreetTextureImage | null,
    compressed?: StreetBlockTexture,
    roadHeightMips?: RoadHeightMip[],
    cube?: StreetCubeTexture,
    canopyShadowMips?: StreetCanopyShadowMip[],
    waterCoverage?: StreetWaterHeightCoverage,
    packedTerrainHeight?: StreetTerrainHeightUpload,
  ) {
    const pending = this.nativeReloads.get(serial);
    this.nativeReloads.delete(serial);
    const preview = this.webgpuPreview;
    if (!pending || !preview?.acceptsStreamingSources) return;
    const { recipe, handle } = pending,
      { id } = recipe;
    if (this.nativeTextureRecipes.get(handle) !== recipe) return;
    if (pending.canopyDetail) {
      if (recipe.kind === "color" && image)
        preview.installDetailedCanopy(handle, image, id, recipe.srgb);
      return;
    }
    if (pending.canopyShadow) {
      if (canopyShadowMips && preview.installPackedCanopyShadow(handle, canopyShadowMips))
        this.shadowRevision++;
      return;
    }
    if (pending.shadowMask) {
      if (
        recipe.kind !== "color" ||
        !preview.wantsShadowMask(handle) ||
        !(recipe.format && !recipe.expandRgbaMips ? compressed?.format === recipe.format : image)
      )
        return;
      const rgba = image && !recipe.authoredMips ? { ...image, authoredMips: undefined } : image;
      if (
        preview.installShadowMask(
          handle,
          rgba,
          recipe.format ? compressed : undefined,
          recipe.baseOnly,
        )
      )
        this.shadowRevision++;
      return;
    }
    if (pending.skyline) {
      if (
        recipe.kind === "color" &&
        this.nativeSkylineReloadWanted.has(id) &&
        !preview.hasTextureInput(handle) &&
        (recipe.format && !recipe.expandRgbaMips ? compressed?.format === recipe.format : image)
      )
        preview.installSkylineAtlas(
          handle,
          image,
          recipe.format ? compressed : undefined,
          recipe.baseOnly,
          recipe.srgb,
          id,
        );
      return;
    }
    const canopyShadow = preview.isCanopyShadowInput(handle);
    if (
      (!this.nativeReloadWanted.has(id) &&
        !this.nativeReloadFocus.has(id) &&
        !canopyShadow &&
        !(pending.visibleColor && preview.wantsVisibleColorTexture(handle))) ||
      preview.hasTextureReloadInput(handle)
    )
      return;
    switch (recipe.kind) {
      case "color":
        if (
          (recipe.format ? compressed?.format === recipe.format : image) ||
          (isTerrainColorChain(id) && !compressed && image?.authoredMips?.length)
        )
          preview.installTexture(
            handle,
            image && !recipe.authoredMips ? { ...image, authoredMips: undefined } : image,
            recipe.format ? compressed : undefined,
            recipe.baseOnly,
            recipe.srgb,
            id,
            true,
          );
        break;
      case "terrainRG":
        if (packedTerrainHeight) {
          const { levels, generateMips } = packedTerrainHeight;
          preview.installRoadHeight(handle, levels, generateMips, id);
        } else if (image) {
          const mips = image.baseLevelOnly ? [] : (image.authoredMips ?? []);
          preview.installRoadHeight(
            handle,
            [image, ...mips].map((level) =>
              recipe.channel === 2 ? terrainSurfaceMip(level) : terrainChannels(level, 0),
            ),
            !image.baseLevelOnly && !mips.length,
            id,
            true,
          );
        }
        break;
      case "roadHeight":
        if (recipe.authored) {
          if (roadHeightMips?.length) preview.installRoadHeight(handle, roadHeightMips, false, id);
        } else if (image)
          preview.installRoadHeight(handle, [terrainChannels(image, 2)], !image.baseLevelOnly, id);
        break;
      case "roadControl":
        if (image) {
          const red = new Uint8Array(image.width * image.height);
          for (let i = 0; i < red.length; i++) red[i] = image.rgba[i * 4];
          preview.installRoadControl(handle, image.width, image.height, red, id);
        }
        break;
      case "generatedNormal":
        if (image?.detailNormal)
          preview.installRoadHeight(
            handle,
            [{ width: image.width, height: image.height, channels: image.detailNormal }],
            true,
            id,
          );
        break;
      case "roomCube":
        if (cube) preview.installRoomCube(handle, cube, id);
        break;
      case "waterCoverage":
        if (waterCoverage) preview.installWaterHeightCoverage(handle, waterCoverage, id);
        break;
    }
    preview.markReloadedTexture(handle);
    if (canopyShadow && preview.hasTextureInput(handle)) this.shadowRevision++;
  },

  installTexture(
    id: string,
    image: StreetTextureImage | null,
    ground: boolean,
    compressed?: StreetBlockTexture,
    cube?: StreetCubeTexture,
    roadHeightMips?: RoadHeightMip[],
    nativeReload?: number,
    canopyShadowMips?: StreetCanopyShadowMip[],
    waterCoverage?: StreetWaterHeightCoverage,
    mipSide?: number,
    packedTerrainHeight?: StreetTerrainHeightUpload,
  ) {
    if (nativeReload !== undefined) {
      this.restoreNativeTexture(
        nativeReload,
        image,
        compressed,
        roadHeightMips,
        cube,
        canopyShadowMips,
        waterCoverage,
        packedTerrainHeight,
      );
      return;
    }
    if (id.startsWith(streetWaterHeightCoveragePrefix)) {
      if (!this.terrainPending.delete(id)) return;
      const preview = this.webgpuPreview;
      if (!waterCoverage || !preview?.acceptsStreamingSources)
        return terrainTextureMissing(this, id);
      const texture: StreetTextureHandle = { webgl: null },
        size = waterCoverage.bytes.byteLength;
      this.terrainTextures.set(id, texture);
      this.terrainTextureSizes.set(id, size);
      this.terrainTextureBytes += size;
      this.nativeTextureRecipes.set(texture, { id, ground, kind: "waterCoverage" });
      preview.installWaterHeightCoverage(texture, waterCoverage, id);
      this.trimTerrainTextures();
      return;
    }
    const { gl } = this;
    const legacy = gl && !this.usesNativeRenderer;
    if (this.occlusionReview) this.occlusionRevision++;
    if (!ground && (image || compressed) && this.shadowMaterials?.has(id)) this.shadowRevision++;
    if (!ground && (image || compressed) && id.startsWith("0x")) this.reflectionMaterials++;
    if (id.startsWith(streetInteriorCubePrefix)) {
      if (!this.terrainPending.delete(id)) return;
      const format =
        cube?.format === "bc1-srgb"
          ? gl?.getExtension("WEBGL_compressed_texture_s3tc_srgb")
              ?.COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT
          : cube?.format === "bc7-unorm"
            ? gl?.getExtension("EXT_texture_compression_bptc")?.COMPRESSED_RGBA_BPTC_UNORM_EXT
            : gl?.getExtension("EXT_texture_compression_bptc")
                ?.COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT;
      const texture: StreetTextureHandle = {
        webgl: legacy && cube && format !== undefined ? gl.createTexture() : null,
      };
      if (!cube || (legacy && (!texture.webgl || format === undefined)))
        return terrainTextureMissing(this, id);
      const size = cube.levels.reduce((total, level) => total + level.blocks.byteLength, 0);
      if (legacy) {
        gl.activeTexture(gl.TEXTURE0 + streetRoomCubeUnit);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, texture.webgl);
        for (const [level, { side, blocks }] of cube.levels.entries()) {
          const stride = blocks.length / streetCubeFaceCount;
          for (let face = 0; face < streetCubeFaceCount; face++)
            gl.compressedTexImage2D(
              gl.TEXTURE_CUBE_MAP_POSITIVE_X + face,
              level,
              format!,
              side,
              side,
              0,
              blocks.subarray(face * stride, (face + 1) * stride),
            );
        }
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAX_LEVEL, cube.levels.length - 1);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
        gl.activeTexture(gl.TEXTURE1);
      }
      this.terrainTextures.set(id, texture);
      this.terrainTextureSizes.set(id, size);
      this.terrainTextureBytes += size;
      if (this.webgpuPreview?.acceptsStreamingSources) {
        this.nativeTextureRecipes.set(texture, { id, ground, kind: "roomCube" });
        this.webgpuPreview.installRoomCube(texture, cube, id);
      }
      this.trimTerrainTextures();
      return;
    }
    if (id.startsWith(terrainTexturePrefix)) {
      if (!this.terrainPending.delete(id)) return;
      const preview = this.webgpuPreview;
      if (packedTerrainHeight && preview && this.usesNativeRenderer) {
        const { levels, generateMips } = packedTerrainHeight;
        const inputBytes = levels.reduce((sum, level) => sum + level.channels.byteLength, 0);
        const bytes = generateMips ? Math.ceil((inputBytes * 4) / 3) : inputBytes;
        const texture: StreetTextureHandle = { webgl: null };
        this.nativeTextureRecipes.set(texture, { id, ground, kind: "terrainRG", channel: 2 });
        preview.installRoadHeight(texture, levels, generateMips, id);
        this.terrainTextures.set(id, texture);
        this.terrainTextureSizes.set(id, bytes);
        this.terrainTextureBytes += bytes;
        this.trimTerrainTextures();
        return;
      }
      const roomGlass = id.startsWith(roomGlassTexturePrefix);
      const weights = id.startsWith(terrainWeightPrefix);
      const mask = id.startsWith(materialMaskChainPrefix);
      const recordedSlice =
        mask && this.usesNativeRenderer && compressed?.format === "bc7"
          ? compressed.maskSlice
          : undefined;
      if (mask && !this.materialMaskSlices.has(id)) {
        const slice = image ? decodedMaskSlice(image) : recordedSlice;
        if (slice !== undefined) {
          this.materialMaskSlices.set(id, slice);
          if (slice !== null) this.textureSelectionDirty = true;
        }
      }
      const expandColor =
        !image &&
        this.usesNativeRenderer &&
        compressed?.format === "bc1" &&
        isTerrainColorChain(id);
      const linearBlocks =
        !image &&
        this.usesNativeRenderer &&
        (recordedSlice !== undefined ||
          id.startsWith(layeredBatchPrefix) ||
          id.startsWith(terrainNormalPrefix) ||
          (expandColor && id.startsWith(terrainColorPrefix)) ||
          id.startsWith(terrainHeightPrefix));
      const diffuseBlocks =
        (!image && this.usesNativeRenderer && id.startsWith(authoredDiffusePrefix)) ||
        (expandColor && id.startsWith(terrainNativeColorPrefix));
      const standaloneFormat =
        weights && compressed?.format === "bc1"
          ? this.gpuMaterialFormats.bc1
          : roomGlass && compressed?.format === "bc7"
            ? this.roomGlassCompression
            : undefined;
      if (
        compressed &&
        (standaloneFormat !== undefined ||
          (!legacy &&
            (linearBlocks ||
              diffuseBlocks ||
              (weights && compressed.format === "bc1") ||
              (roomGlass && compressed.format === "bc7"))))
      ) {
        const texture: StreetTextureHandle = { webgl: legacy ? gl.createTexture() : null };
        const bytes = compressed.levels.reduce(
          (total, level) =>
            total + (expandColor ? terrainColorBytes(level) : level.blocks.byteLength),
          0,
        );
        if (legacy) {
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, texture.webgl);
          for (const [level, { width, height, blocks }] of compressed.levels.entries()) {
            gl.compressedTexImage2D(
              gl.TEXTURE_2D,
              level,
              standaloneFormat!,
              width,
              height,
              0,
              blocks,
            );
          }
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, compressed.levels.length - 1);
          gl.texParameteri(
            gl.TEXTURE_2D,
            gl.TEXTURE_MIN_FILTER,
            weights ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR,
          );
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        }
        if (weights) {
          if (legacy) {
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          }
          const { width, height } = compressed.levels[0],
            pixels = width * height;
          if (this.loading && pixels !== (this.terrainWeightSizes.get(id) ?? largestTerrainWeight))
            this.textureSelectionDirty = true;
          this.terrainWeightSizes.set(id, pixels);
        }
        this.terrainTextures.set(id, texture);
        this.terrainTextureSizes.set(id, bytes);
        this.terrainTextureBytes += bytes;
        this.stageNativeColor(
          texture,
          id,
          ground,
          null,
          compressed,
          weights || (linearBlocks && compressed.levels.length === 1),
          !weights && !linearBlocks,
        );
        this.trimTerrainTextures();
        return;
      }
      if (!image) return terrainTextureMissing(this, id);
      if (id.startsWith(terrainWeightPrefix)) {
        const pixels = image.width * image.height;
        if (this.loading && pixels !== (this.terrainWeightSizes.get(id) ?? largestTerrainWeight))
          this.textureSelectionDirty = true;
        this.terrainWeightSizes.set(id, pixels);
      }
      const texture: StreetTextureHandle = { webgl: legacy ? gl.createTexture() : null };
      if (legacy) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, texture.webgl);
      }
      const batchRelief =
        this.webgpuPreview && rendererReview.groundContacts && id.startsWith(batchReliefPrefix);
      const packedRG =
        id.startsWith(terrainNormalPrefix) || (id.startsWith(batchSurfacePrefix) && !batchRelief);
      const twoChannels = packedRG || id.startsWith(terrainHeightPrefix);
      const tint = id.startsWith(terrainTintPrefix);
      const diffuse =
        id.startsWith(terrainTexturePrefix + "diffuse:") ||
        id.startsWith(terrainNativeColorPrefix) ||
        id.startsWith(authoredDiffusePrefix);
      const srgb = tint || diffuse || roomGlass;
      const baseLevelOnly = image.baseLevelOnly;
      const blockFormat = compressed && this.terrainColorBlockFormats(id)?.[compressed.format];
      const nativePacked =
        twoChannels && this.webgpuPreview && !compressed ? ([] as RoadHeightMip[]) : undefined;
      const uploadLevel = (level: number, { width, height, rgba }: StreetTextureImage) => {
        if (twoChannels) {
          const packed =
            nativePacked && !packedRG
              ? terrainSurfaceMip({ width, height, rgba })
              : terrainChannels({ width, height, rgba }, packedRG ? 0 : 2);
          if (legacy)
            gl.texImage2D(
              gl.TEXTURE_2D,
              level,
              gl.RG8,
              width,
              height,
              0,
              gl.RG,
              gl.UNSIGNED_BYTE,
              nativePacked && !packedRG
                ? terrainChannels({ width, height, rgba }, 2).channels
                : packed.channels,
            );
          if (!baseLevelOnly || level === 0) nativePacked?.push(packed);
        } else if (legacy)
          gl.texImage2D(
            gl.TEXTURE_2D,
            level,
            srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8,
            width,
            height,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            rgba,
          );
      };
      if (legacy && twoChannels) gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      const mips = image.authoredMips ?? [];
      const authoredChain =
        roomGlass || mips.length > 0 || baseLevelOnly || id === streetBlueNoiseId;
      let bytes = 0;
      if (compressed && (blockFormat !== undefined || !legacy)) {
        for (const [level, { width, height, blocks }] of compressed.levels.entries()) {
          if (legacy)
            gl.compressedTexImage2D(gl.TEXTURE_2D, level, blockFormat!, width, height, 0, blocks);
          bytes += blocks.byteLength;
        }
        if (legacy)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, compressed.levels.length - 1);
      } else {
        uploadLevel(0, image);
        if (legacy) {
          if (authoredChain) gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, mips.length);
          else gl.generateMipmap(gl.TEXTURE_2D);
        }
        for (const [level, mip] of mips.entries()) uploadLevel(level + 1, mip);
        const pixelBytes = packedRG || (twoChannels && !nativePacked) ? 2 : 4;
        bytes = authoredChain
          ? mips.reduce((size, mip) => size + mip.width * mip.height, image.width * image.height) *
            pixelBytes
          : Math.ceil((image.width * image.height * pixelBytes * 4) / 3);
      }
      if (legacy) {
        if (tint || id.startsWith(terrainWeightPrefix)) {
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        }
        gl.texParameteri(
          gl.TEXTURE_2D,
          gl.TEXTURE_MIN_FILTER,
          image.baseLevelOnly ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR,
        );
        if (
          this.anisotropy &&
          (diffuse || id.startsWith(terrainColorPrefix) || id.startsWith(detailAtlasSlicePrefix))
        )
          gl.texParameterf(
            gl.TEXTURE_2D,
            this.anisotropy.TEXTURE_MAX_ANISOTROPY_EXT,
            Math.min(4, this.groundAnisotropy),
          );
        if (twoChannels) gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      }
      if (nativePacked?.length) {
        this.nativeTextureRecipes.set(texture, {
          id,
          ground,
          kind: "terrainRG",
          channel: packedRG ? 0 : 2,
        });
        this.webgpuPreview?.installRoadHeight(texture, nativePacked, !authoredChain, id);
      } else if (id.startsWith(terrainParallaxControlPrefix))
        this.stageNativeRoadControl(texture, id, ground, image);
      else if (
        compressed ||
        batchRelief ||
        tint ||
        diffuse ||
        roomGlass ||
        id === streetBlueNoiseId ||
        id.startsWith(terrainWeightPrefix) ||
        id.startsWith(terrainColorPrefix) ||
        id.startsWith(detailAtlasSlicePrefix) ||
        id.startsWith(materialMaskChainPrefix) ||
        id.startsWith(materialMaskPrefix) ||
        id.startsWith(layeredBatchPrefix) ||
        id.startsWith(terrainTexturePrefix + "layer-control:")
      )
        this.stageNativeColor(
          texture,
          id,
          ground,
          image,
          compressed,
          Boolean(image.baseLevelOnly),
          srgb,
        );
      this.terrainTextures.set(id, texture);
      this.terrainTextureSizes.set(id, bytes);
      this.terrainTextureBytes += bytes;
      this.trimTerrainTextures();
      return;
    }
    const upgrade = this.materialMipUpgrades.get(id);
    if (!ground && upgrade !== undefined) {
      this.materialMipUpgrades.delete(id);
      if (!this.pending.delete(id)) return;
      const current = this.textures.get(id);
      if (current) {
        this.materialMipAttempts.set(current, upgrade);
        if (image || compressed) {
          if (image?.alphaCutout || compressed?.alphaCutout) this.alphaTextures.add(current);
          this.stageNativeColor(
            current,
            id,
            false,
            image,
            compressed,
            false,
            false,
            false,
            mipSide,
            true,
          );
        }
      }
      return;
    }
    const close = id.startsWith(closeMaterialPrefix),
      canopy = id.startsWith(canopyAtlasPrefix);
    const key = close ? id.slice(closeMaterialPrefix.length) : id;
    const roadColor = key.startsWith(roadSurfacePrefix);
    const textures = canopy
      ? this.canopyTextures
      : close
        ? this.closeTextures
        : ground
          ? this.groundTextures
          : this.textures;
    if (close) {
      if (!this.closeRequested.delete(key)) return;
      if (!this.closeWanted.has(key)) return;
      if (this.webgpuPreview?.acceptsStreamingSources) this.textureSelectionDirty = true;
    } else if (
      !(canopy ? this.canopyPending : ground ? this.groundPending : this.pending).delete(id)
    )
      return;
    if (
      !ground &&
      !close &&
      !canopy &&
      this.foregroundRoadPending.delete(id) &&
      !this.foregroundRoadPending.size
    )
      this.textureSelectionDirty = true;
    if (roadHeightMips?.length) {
      const texture: StreetTextureHandle = { webgl: legacy ? gl.createTexture() : null };
      if (legacy) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, texture.webgl);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        for (const [level, { width, height, channels }] of roadHeightMips.entries())
          gl.texImage2D(
            gl.TEXTURE_2D,
            level,
            gl.RG8,
            width,
            height,
            0,
            gl.RG,
            gl.UNSIGNED_BYTE,
            channels,
          );
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, roadHeightMips.length - 1);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      }
      textures.set(key, texture);
      if (this.webgpuPreview?.acceptsStreamingSources) {
        this.nativeTextureRecipes.set(texture, { id, ground, kind: "roadHeight", authored: true });
        this.webgpuPreview.installRoadHeight(texture, roadHeightMips, false, id);
      }
      return;
    }
    const roadLuminance = compressed?.roadColorLuminance;
    const compressedFormat = compressed
      ? (roadLuminance === undefined ? this.gpuMaterialFormats : this.gpuRoadColorFormats)[
          compressed.format
        ]
      : undefined;
    if (compressed && (!legacy || compressedFormat)) {
      const texture: StreetTextureHandle = { webgl: legacy ? gl.createTexture() : null };
      const mask = id.startsWith(roadWeightPrefix);
      const height = id.startsWith(roadHeightPrefix);
      if (legacy) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, texture.webgl);
        for (const [level, { width, height, blocks }] of compressed.levels.entries())
          gl.compressedTexImage2D(
            gl.TEXTURE_2D,
            level,
            compressedFormat!,
            width,
            height,
            0,
            blocks,
          );
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, compressed.levels.length - 1);
        gl.texParameteri(
          gl.TEXTURE_2D,
          gl.TEXTURE_MIN_FILTER,
          mask ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR,
        );
        if (!mask && !height && this.anisotropy)
          gl.texParameterf(
            gl.TEXTURE_2D,
            this.anisotropy.TEXTURE_MAX_ANISOTROPY_EXT,
            Math.min(4, this.groundAnisotropy),
          );
      }
      if (height) this.compressedRoadHeights.add(texture);
      if (roadLuminance !== undefined) this.roadColorLuminance.set(texture, roadLuminance);
      const resident = this.textures.get(key);
      if (compressed.alphaCutout || (resident && this.alphaTextures.has(resident)))
        this.alphaTextures.add(texture);
      textures.set(key, texture);
      if (!canopy) this.stageNativeColor(texture, id, ground, null, compressed, mask, false);
      return;
    }
    if (image && id.startsWith(dynamicTerrainPrefix)) {
      const limit =
        this.webgpuPreview?.maxTextureDimension2D ??
        (gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : 0);
      if (image.width > limit || image.height > limit) image = null;
    }
    if (!image) {
      // Keep failed lookups until an explicit texture refresh. The number of
      // resident textures can exceed the old cap in dense views, which made
      // the queue repeatedly retry visible materials it had already checked.
      textures.set(key, null);
      this.textureSelectionDirty = true;
      return;
    }
    const texture: StreetTextureHandle = { webgl: legacy ? gl.createTexture() : null };
    if (legacy) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, texture.webgl);
    }
    const roadHeight = id.startsWith(roadHeightPrefix);
    const roadSurfaceTint = id.startsWith(roadSurfaceTintPrefix);
    const srgb = id.startsWith(roadTintPrefix) || roadSurfaceTint;
    if (roadHeight) {
      const channels = roadHeightBlueAlpha(image.rgba);
      if (this.webgpuPreview?.acceptsStreamingSources) {
        this.nativeTextureRecipes.set(texture, { id, ground, kind: "roadHeight", authored: false });
        this.webgpuPreview.installRoadHeight(
          texture,
          [{ width: image.width, height: image.height, channels }],
          !image.baseLevelOnly,
          id,
        );
      }
      if (legacy) {
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RG8,
          image.width,
          image.height,
          0,
          gl.RG,
          gl.UNSIGNED_BYTE,
          channels,
        );
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      }
    } else if (id.startsWith(roadControlPrefix)) {
      this.stageNativeRoadControl(texture, id, ground, image);
      if (legacy) {
        const red = new Uint8Array(image.width * image.height);
        for (let i = 0; i < red.length; i++) red[i] = image.rgba[i * 4];
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.R8,
          image.width,
          image.height,
          0,
          gl.RED,
          gl.UNSIGNED_BYTE,
          red,
        );
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      }
    } else if (legacy)
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8,
        image.width,
        image.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        image.rgba,
      );
    const refinedRoadColor = close && roadColor;
    const authoredMips =
      ground || refinedRoadColor || roadSurfaceTint || id.startsWith(nativeCanopyAtlasPrefix)
        ? image.authoredMips
        : undefined;
    if (legacy) {
      if (canopy || id.startsWith(roadTintPrefix) || id.startsWith(roadControlPrefix)) {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }
      if ((ground || roadSurfaceTint) && authoredMips?.length)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, authoredMips.length);
      if (id.startsWith(nativeCanopyAtlasPrefix))
        gl.texParameteri(
          gl.TEXTURE_2D,
          gl.TEXTURE_MAX_LEVEL,
          authoredMips?.length ??
            Math.max(0, Math.floor(Math.log2(Math.min(image.width, image.height) / 16))),
        );
      gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_MIN_FILTER,
        image.baseLevelOnly ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR,
      );
      if (image.baseLevelOnly) gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 0);
      if (!roadHeight && !roadSurfaceTint && !image.baseLevelOnly && this.anisotropy)
        gl.texParameterf(
          gl.TEXTURE_2D,
          this.anisotropy.TEXTURE_MAX_ANISOTROPY_EXT,
          ground && !roadColor ? this.groundAnisotropy : Math.min(4, this.groundAnisotropy),
        );
      if (authoredMips?.length) {
        const tail = authoredMips.at(-1)!;
        // Projected roads still use a 1×1 color reference. Keep the generated
        // tail below the last authored level for that approximation.
        if (refinedRoadColor && Math.max(tail.width, tail.height) > 1)
          gl.generateMipmap(gl.TEXTURE_2D);
        for (const [index, mip] of authoredMips.entries())
          gl.texImage2D(
            gl.TEXTURE_2D,
            index + 1,
            srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8,
            mip.width,
            mip.height,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            mip.rgba,
          );
      } else if (!image.baseLevelOnly) gl.generateMipmap(gl.TEXTURE_2D);
    }
    if (image.alphaCutout) this.alphaTextures.add(texture);
    textures.set(key, texture);
    if (id.startsWith(dynamicTerrainPrefix)) this.textureSelectionDirty = true;
    if (this.webgpuPreview && image.sectorRelief) {
      this.sectorReliefs.set(texture, {
        image: image.sectorRelief,
        packed: { webgl: null },
        atlasIds: image.sectorRelief.slices.map((slice) => detailAtlasSlicePrefix + slice),
      });
      this.textureSelectionDirty = true;
    }
    if (textures === this.groundTextures)
      this.terrainThumbnails.install(texture, image, image.authoredMips);
    if (
      (!canopy || id.startsWith(nativeCanopyAtlasPrefix)) &&
      !roadHeight &&
      !id.startsWith(roadControlPrefix)
    )
      this.stageNativeColor(
        texture,
        id,
        ground,
        image,
        undefined,
        false,
        srgb,
        authoredMips === image.authoredMips,
        mipSide,
      );
    if (
      !close &&
      !canopy &&
      !ground &&
      image.detailNormal?.length === image.width * image.height * 2
    ) {
      const normal: StreetTextureHandle = { webgl: legacy ? gl.createTexture() : null };
      if (legacy) {
        gl.bindTexture(gl.TEXTURE_2D, normal.webgl);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RG8,
          image.width,
          image.height,
          0,
          gl.RG,
          gl.UNSIGNED_BYTE,
          image.detailNormal,
        );
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
      this.detailNormals.set(texture, normal);
      if (this.webgpuPreview?.acceptsStreamingSources) {
        this.nativeTextureRecipes.set(normal, { id, ground, kind: "generatedNormal" });
        this.webgpuPreview.installRoadHeight(
          normal,
          [{ width: image.width, height: image.height, channels: image.detailNormal }],
          true,
          id,
        );
      }
    }
  },
};
