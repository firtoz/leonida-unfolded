import type { TerrainDecal } from "../assets/street-mesh-types";
import type { Bounds } from "../../map/native-spatial";
import { rendererReview } from "../inspection/street-renderer-review";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import { roomParameters, streetRoomSamplerBinding } from "./street-webgpu-room-material";
import { streetWebgpuShadowMasks } from "../lighting/street-shadow-constants";
import type { StreetWebgpuStaticInputs } from "./street-webgpu-surface-layers";
import type { StreetWebgpuTerrainInputs } from "./street-webgpu-terrain";
import type { StreetWebgpuRoadInputs } from "./street-webgpu-road";
import {
  smootherAsphaltDiffuseMipBias,
  subtleRoadWearOpacityScale,
} from "../materials/street-road-material";
import { terrainSectorMeters } from "../world/street-grid";
import {
  streetStaticLayerPowerFloor,
  terrainParallaxControls,
  streetStaticDirtMode,
  streetStaticLayerMode,
} from "../materials/street-material-constants";
import type { StreetChunk, StreetRoomMaterial } from "../assets/street-mesh";
import type { TerrainLodDiffuse } from "../assets/street-mesh-types";
import { copyTerrainArrayLayer } from "./street-webgpu-terrain-batch.hot";
import type { StreetSectorReliefImage } from "../terrain/street-terrain-material";
import {
  streetWebgpuCanopyResidency,
  streetWebgpuCoarseProps,
  streetWebgpuForegroundTextureHeadroomBytes,
  streetWebgpuTextureUploadBytesPerFrame,
  streetWebgpuTextureReturnHeadroomBytes,
  streetWebgpuLayeredMaterialFloats,
  streetWebgpuMaterialArrival,
  streetWebgpuTerrainSectorPageUniform,
  streetWebgpuTerrainSectorPageMode,
  streetWebgpuTerrainProjectionMode,
  streetWebgpuTerrainReliefTextureSlot,
  streetWebgpuStaticMaterialFloats,
  streetWebgpuStaticLayerModeWord,
  streetWebgpuRoadTextureBindings,
  streetWebgpuTerrainNormalBinding,
  streetWebgpuTerrainParallaxControlBinding,
  streetWebgpuTerrainNormalSamplerBinding,
  streetWebgpuStaticDirtTextureSlot,
  streetWebgpuTerrainMaterialFloats,
  streetWebgpuDetailNormalStrengthWord,
  streetWebgpuRoadDetailArrayBinding,
  streetWebgpuRoadSurfaceSamplerBinding,
  streetWebgpuRoadTintSamplerBinding,
  streetWebgpuTerrainMaskSamplerBinding,
  streetWebgpuSurfaceMaterialBytes,
  streetWebgpuSurfaceDecalOpacityReductionWord,
} from "./street-webgpu-constants";
import type { StreetWebgpuSurface } from "./street-webgpu-pipeline-types";
import {
  type GpuDiffuse,
  type AlternateTint,
  type StreetWebgpuPropInputs,
  type ColorMip,
  type GpuDetailArray,
  untintedWear,
  fourLayerColorSlots,
  sectorColorSlots,
  pairedColorSlots,
} from "./street-webgpu-resources";
import { type StreetWebgpuPreview } from "./street-webgpu-preview";

function sameBindings<T>(a: readonly T[], b: readonly T[]) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export interface StreetWebgpuLayeredPassHotMethods {
  decalColorGroup(
    material: GpuDiffuse,
    tint: AlternateTint | undefined,
    subtle: boolean,
  ): GPUBindGroup;
  drawLayeredRoad(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    inputs: StreetWebgpuRoadInputs,
  ): boolean;
  drawTerrainSectorPage(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    color: StreetTextureHandle,
    bounds: Bounds,
    normal: StreetTextureHandle,
    relief?: {
      image: StreetSectorReliefImage;
      packed: StreetTextureHandle;
      atlas: StreetTextureHandle[];
    },
  ): boolean;
  drawLayeredTerrain(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    inputs: StreetWebgpuTerrainInputs,
  ): boolean;
  prepareLayeredTerrain(
    mesh: StreetChunk,
    inputs: StreetWebgpuTerrainInputs,
    firstMip: number,
  ): GPUBindGroup | undefined;
  drawTerrainLodDiffuse(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    material: TerrainLodDiffuse,
    primary: StreetTextureHandle,
    secondary: StreetTextureHandle,
  ): boolean;
  drawStaticLayers(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    inputs: StreetWebgpuStaticInputs,
  ): boolean;
  drawRoom(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    primary: StreetTextureHandle | null,
    material: StreetRoomMaterial,
    cube: StreetTextureHandle,
    projection: StreetTextureHandle | undefined,
    glass: (StreetTextureHandle | undefined)[] | undefined,
    lightCube?: StreetTextureHandle,
    normalMap?: StreetTextureHandle,
  ): boolean;
  drawLayeredDecal(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    primary: StreetTextureHandle,
    layers: [StreetTextureHandle, StreetTextureHandle?],
    key: object,
    retroBlend: number,
    retroPrimaryUV0: boolean,
    terrainDecal?: TerrainDecal,
    tintMasks?: [StreetTextureHandle, StreetTextureHandle],
    ranges?: StreetWebgpuPropInputs["ranges"],
  ): boolean;
  layeredViews(
    handles: readonly (StreetTextureHandle | undefined)[],
    details: readonly StreetTextureHandle[] | undefined,
    recoverVisible?: boolean,
    preserveAtlasOrder?: boolean,
    colorMip?: ColorMip,
    parallaxControl?: StreetTextureHandle,
    allowMissingDetail?: boolean,
  ):
    | {
        views: GPUTextureView[];
        inspectionLayers: GPUTexture[] | undefined;
        firstMip: number;
        detailLayers: number[];
        detailReady: boolean;
        controlView?: GPUTextureView;
      }
    | undefined;
  layeredGroup(
    material: object,
    mode: string,
    {
      views,
      firstMip,
      inspectionLayers,
      controlView,
    }: {
      views: GPUTextureView[];
      firstMip: number;
      inspectionLayers?: GPUTexture[];
      controlView?: GPUTextureView;
    },
    clampTint: boolean,
    clampMask: boolean,
    build: () => number[],
    surfaceSampler?: GPUSampler,
    terrainBatch?: "projected-road" | "layered-terrain" | "layered-road",
    terrainNormal?: GPUTextureView,
    repeatNormal?: boolean,
  ): GPUBindGroup;
  residentTextureLimit(
    priority?: boolean,
    foreground?: boolean,
    shadow?: boolean,
    visibleCanopy?: boolean,
    coarseProp?: boolean,
  ): number;
  roadDetailArray(
    handles: readonly StreetTextureHandle[],
    preserveOrder?: boolean,
  ): { entry: GpuDetailArray; layers: number[] } | undefined;
}

export const streetWebgpuLayeredPassHot: StreetWebgpuLayeredPassHotMethods &
  ThisType<StreetWebgpuPreview> = {
  decalColorGroup(material: GpuDiffuse, tint: AlternateTint | undefined, subtle: boolean) {
    const groups = subtle
      ? (material.subtleWearGroups ??= new WeakMap())
      : (material.alternateGroups ??= new WeakMap());
    const key = tint ?? untintedWear;
    const resident = groups.get(key);
    if (resident) return resident;
    const data = new ArrayBuffer(streetWebgpuSurfaceMaterialBytes);
    new Uint32Array(data).set([1, Number(Boolean(tint))]);
    const values = new Float32Array(data);
    if (tint) values.set(tint, 4);
    if (subtle)
      values[streetWebgpuSurfaceDecalOpacityReductionWord] = 1 - subtleRoadWearOpacityScale;
    const device = this.device;
    const buffer = device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(buffer, 0, data);
    const group = device.createBindGroup({
      layout: this.textureLayout,
      entries: [
        { binding: 0, resource: material.view },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: { buffer } },
      ],
    });
    groups.set(key, group);
    return group;
  },

  drawLayeredRoad(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    inputs: StreetWebgpuRoadInputs,
  ) {
    const {
      material,
      colors,
      heights,
      mask,
      atlas,
      heightMode,
      references,
      packedHeight,
      localColor,
      details,
      normals,
      tint,
      tintMode,
      tintClamp,
      control,
    } = inputs;
    if (!this.pass || !this.roadPipelines.has(surface) || colors.length !== 4) return false;
    const handles = (inputs.handles ??= [
      mask,
      colors[0],
      colors[1],
      colors[2],
      colors[3],
      heights?.[0] ?? colors[3],
      heights?.[1] ?? colors[3],
      heights?.[2] ?? colors[3],
      heights?.[3] ?? colors[3],
      normals?.[0],
      normals?.[1],
      normals?.[2],
      normals?.[3],
      control ?? tint,
    ]);
    const bound = this.layeredViews(handles, details, false, false, {
      firstMip: this.textureFirstMip(mesh),
      slots: fourLayerColorSlots,
    });
    if (!bound) return false;
    // Missing mask with a projected atlas keeps the vertex-only coverage term.
    const vertexMode = mask ? 0 : atlas && !material.vertexOnly ? 2 : 1;
    const { detailLayers } = bound;
    const diffuseMipBias =
      this.quality.smootherAsphaltTextures && heightMode === 2 && tintMode === 3 && !control
        ? smootherAsphaltDiffuseMipBias
        : 0;
    const mode = `${heightMode}:${vertexMode}:${Number(localColor)}:${tintMode ?? 0}:${Number(Boolean(tintClamp))}:${Number(Boolean(control))}:${detailLayers.join(",")}:${diffuseMipBias}`;
    const group = this.layeredGroup(
      material,
      mode,
      bound,
      Boolean(control || tintClamp),
      false,
      () => {
        const parallax = control ? material.parallax : undefined;
        return [
          ...material.primary,
          ...material.secondary,
          ...(material.primaryLayers ?? [1, 0, 0, 0]),
          ...material.powers,
          ...(material.height?.gain ?? [0, 0, 0, 0]),
          ...(material.height?.cutoff ?? [0, 0, 0, 0]),
          ...references,
          ...packedHeight,
          material.maskUV ?? 0,
          vertexMode,
          heightMode,
          Number(localColor),
          Number(Boolean(details)),
          Number(Boolean(normals)),
          control ? 0 : (tintMode ?? 0),
          Number(Boolean(parallax)),
          ...detailLayers,
          ...(material.detail?.u ?? [0, 0, 0, 0]),
          ...(material.detail?.v ?? [0, 0, 0, 0]),
          ...(material.detail?.strength ?? [0, 0, 0, 0]),
          ...(material.detail?.normalStrength ?? [0, 0, 0, 0]),
          ...(material.normals?.strength ?? [0, 0, 0, 0]),
          ...(material.tint?.scale ?? [1, 1, 1, 1]),
          ...(material.tint?.amount ?? [0, 0, 0, 0]),
          ...(material.tint?.vertexScale ?? [1, 1, 1, 1]),
          ...(material.tint?.vertexAmount ?? [0, 0, 0, 0]),
          ...(parallax
            ? [
                parallax.origin[0] - this.worldOrigin[0],
                parallax.origin[1] - this.worldOrigin[1],
                0,
                0,
              ]
            : [0, 0, 0, 0]),
          ...(parallax?.strength ?? [0, 0, 0, 0]),
          ...(parallax?.center ?? [0, 0, 0, 0]),
          ...(parallax?.refine ?? [0, 0, 0, 0]),
          diffuseMipBias,
        ];
      },
      this.roadSurfaceSampler,
      atlas && !localColor && !details && !normals && !tint && !control
        ? "projected-road"
        : "layered-road",
    );
    return this.draw(
      mesh,
      first,
      count,
      atlas ?? null,
      singleSided,
      false,
      surface,
      Boolean(atlas),
      group,
    );
  },

  drawTerrainSectorPage(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    color: StreetTextureHandle,
    bounds: Bounds,
    normal: StreetTextureHandle,
    relief?: {
      image: StreetSectorReliefImage;
      packed: StreetTextureHandle;
      atlas: StreetTextureHandle[];
    },
  ) {
    if (!this.pass || !this.terrainPipelines.has(surface)) return false;
    const handles: (StreetTextureHandle | undefined)[] = [
      undefined,
      color,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      normal,
      undefined,
      undefined,
      undefined,
      undefined,
    ];
    const colorMip = { firstMip: this.textureFirstMip(mesh), slots: sectorColorSlots };
    let bound: ReturnType<StreetWebgpuPreview["layeredViews"]>;
    let hasRelief = false;
    if (relief?.atlas.length) {
      if (!this.hasTextureInput(relief.packed))
        this.installTexture(relief.packed, relief.image, undefined, true);
      handles[streetWebgpuTerrainReliefTextureSlot] = relief.packed;
      bound = this.layeredViews(handles, relief.atlas, false, true, colorMip);
      hasRelief = Boolean(bound);
      if (!hasRelief) handles[streetWebgpuTerrainReliefTextureSlot] = undefined;
    }
    bound ??= this.layeredViews(handles, undefined, false, false, colorMip);
    if (!bound) return false;
    const group = this.layeredGroup(
      bounds,
      hasRelief ? "sector-page-relief" : "sector-page",
      bound,
      true,
      true,
      () => {
        const layout = streetWebgpuTerrainSectorPageUniform;
        const values = Array<number>(layout.floats).fill(0);
        const offset = layout.projection;
        const left = bounds[0] + mesh.origin[0];
        const bottom = bounds[1] + mesh.origin[1];
        values[offset] = left - this.worldOrigin[0];
        values[offset + 1] = bottom - this.worldOrigin[1];
        values[offset + 2] = 1 / (bounds[3] - bounds[0]);
        values[offset + 3] = 1 / (bounds[4] - bounds[1]);
        values[layout.active] = hasRelief
          ? streetWebgpuTerrainSectorPageMode.relief
          : streetWebgpuTerrainSectorPageMode.baked;
        if (hasRelief && relief) {
          const [x, y] = relief.image.origin;
          values[layout.reliefProjection] = (left - x) / terrainSectorMeters;
          values[layout.reliefProjection + 1] = 1 - (bottom - y) / terrainSectorMeters;
          values[layout.reliefProjection + 2] = (bounds[3] - bounds[0]) / terrainSectorMeters;
          values[layout.reliefProjection + 3] = -(bounds[4] - bounds[1]) / terrainSectorMeters;
        }
        return values;
      },
      this.roadSurfaceSampler,
      "layered-terrain",
    );
    return this.draw(
      mesh,
      first,
      count,
      null,
      singleSided,
      false,
      surface,
      false,
      group,
      undefined,
      true,
    );
  },

  drawLayeredTerrain(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    inputs: StreetWebgpuTerrainInputs,
  ) {
    if (!this.pass || !this.terrainPipelines.has(surface) || inputs.colors.length !== 4)
      return false;
    const firstMip = this.textureFirstMip(mesh);
    const previous = this.layeredMaterials.get(inputs.material)?.[firstMip];
    let group: GPUBindGroup | undefined;
    if (previous?.terrain?.inputs === inputs && !this.inspection?.active) {
      const { sources, control, checkedFrame } = previous.terrain;
      const { parallaxControl } = inputs;
      group = previous.group;
      // Every eviction and replacement marks the texture input frame. A
      // complete group checked since then can skip the preflight map lookups.
      const stable = this.textureInputChangeFrame < checkedFrame;
      let firstPending = 0;
      if (checkedFrame !== this.frame && this.textureInputChangeFrame < this.frame) {
        while (
          firstPending < sources.length &&
          sources[firstPending].diffuse.surfaceFrame === this.frame
        )
          firstPending++;
      }
      if (!stable) {
        // Verify all layers before refreshing any of them. Missing layers
        // can defer the entire draw, even when others remain resident.
        if (parallaxControl && this.textures.get(parallaxControl) !== control) group = undefined;
        for (let i = firstPending; i < sources.length; i++) {
          const { handle, diffuse } = sources[i];
          if (this.textures.get(handle) !== diffuse) {
            group = undefined;
            break;
          }
        }
      }
      if (group && (!stable || checkedFrame !== this.frame)) {
        for (let i = firstPending; i < sources.length; i++) {
          const { handle, diffuse } = sources[i];
          if (this.textureInputChangeFrame < this.frame && diffuse.surfaceFrame === this.frame)
            continue;
          // A mip promotion can replace the texture during this call.
          if (this.textureForDraw(handle) !== diffuse) {
            group = undefined;
            break;
          }
          diffuse.surfaceFrame = this.frame;
        }
        if (group && parallaxControl && this.textureForDraw(parallaxControl) !== control)
          group = undefined;
        if (group) previous.terrain.checkedFrame = this.frame;
      }
    }
    group ??= this.prepareLayeredTerrain(mesh, inputs, firstMip);
    if (!group) return false;
    return this.draw(
      mesh,
      first,
      count,
      inputs.sectorBlend?.texture ?? inputs.atlas ?? null,
      singleSided,
      false,
      surface,
      Boolean(inputs.atlas),
      group,
      undefined,
      true,
    );
  },

  prepareLayeredTerrain(mesh, inputs, firstMip) {
    const {
      material,
      colors,
      heights,
      mask,
      maskClamp,
      atlas,
      sectorBlend,
      parallaxControl: requestedControl,
      details,
      tint,
      vertexTint,
    } = inputs;
    // Request the control even if another texture will defer this draw.
    const available = this.useTextureInput(requestedControl);
    if (sectorBlend && (!heights || !this.useTextureInput(sectorBlend.texture))) return;
    // An SPX control can be scheduled while the upload is still pending.
    // Render the resident layers now and retry the displacement next frame.
    const parallaxControl =
      requestedControl &&
      material.spxLocal &&
      (!available ||
        (!this.textures.has(requestedControl) && !this.textureForDraw(requestedControl)))
        ? undefined
        : requestedControl;
    const parallax = parallaxControl ? material.parallax : undefined;
    const normal =
      this.supportsTerrainSurfaceNormal &&
      inputs.surfaceNormal &&
      this.useTextureInput(inputs.surfaceNormal)
        ? this.textureForDraw(inputs.surfaceNormal)
        : undefined;
    if (normal) normal.surfaceFrame = this.frame;
    const overlay = normal && material.surfaceNormal;
    // Draw the authored color layers while optional normal maps are streaming.
    const normals = inputs.normals?.map((normal) =>
      normal && this.textures.has(normal) ? normal : undefined,
    );
    const handles = [
      mask,
      colors[0],
      colors[1],
      colors[2],
      colors[3],
      heights?.[0],
      heights?.[1],
      heights?.[2],
      heights?.[3],
      normals?.[0],
      normals?.[1],
      normals?.[2],
      normals?.[3],
      tint,
    ];
    const bound = this.layeredViews(
      handles,
      parallax && !this.supportsTerrainParallaxDetail ? undefined : details,
      false,
      false,
      { firstMip, slots: fourLayerColorSlots },
      parallaxControl,
      // A late fine atlas must never hide a resident PXM or local SPX surface.
      Boolean(parallax || material.spxLocal),
    );
    if (!bound) return;
    for (const normal of inputs.normals ?? [])
      if (normal && !this.textures.has(normal) && this.useTextureInput(normal))
        this.textureForDraw(normal);
    if (
      material.spxStatic &&
      material.normals?.strength.some((gain, i) => gain > 0 && !normals?.[i])
    )
      return;
    const parallaxMode = parallax?.fixedPrimary
      ? terrainParallaxControls.fixedPrimaryMode
      : Number(Boolean(parallax));
    const mode = `${Number(Boolean(heights))}:${Number(Boolean(atlas))}:${Number(Boolean(sectorBlend))}:${Number(Boolean(tint))}:${Number(vertexTint)}:${parallaxMode}:${bound.detailLayers.join(":")}`;
    const sectorProjection = [0, 0, 0, 0];
    if (sectorBlend) {
      const [left, bottom, , right, top] = sectorBlend.bounds;
      sectorProjection[0] = left + mesh.origin[0] - this.worldOrigin[0];
      sectorProjection[1] = bottom + mesh.origin[1] - this.worldOrigin[1];
      sectorProjection[2] = 1 / (right - left);
      sectorProjection[3] = 1 / (top - bottom);
    }
    const build = () => {
      const vertex = vertexTint ? material.vertexTint : undefined,
        sector = tint ? material.tint : undefined;
      const parallaxOrigin = parallax?.origin;
      return [
        ...material.primary,
        ...sectorProjection,
        ...(material.vertexWeightUV ?? material.layerUV ?? [0, 0, 0, 0]),
        ...material.powers,
        ...material.heightGain,
        ...material.heightBias,
        ...(material.sectorReroute ?? [0, 0, 0, 0]),
        ...(parallax || material.spxStatic
          ? (material.secondaryTransform ?? [1, 1, 0, 0])
          : [0, 0, 0, 0]),
        material.maskUV ?? 0,
        Number(Boolean(material.vertexWeightUV)),
        Number(Boolean(heights)),
        sectorBlend ? streetWebgpuTerrainSectorPageMode.blend : 0,
        Number(bound.detailReady),
        Number(Boolean(normals?.some(Boolean))),
        0,
        0,
        ...bound.detailLayers,
        ...(material.detail?.u ?? [0, 0, 0, 0]),
        ...(material.detail?.v ?? [0, 0, 0, 0]),
        ...(material.detail?.strength ?? [0, 0, 0, 0]),
        ...(material.spxStatic || material.spxLocal || parallax
          ? (material.detail?.normalStrength ?? [0, 0, 0, 0])
          : [0, 0, 0, 0]),
        ...(material.normals?.strength ?? [0, 0, 0, 0]),
        ...(sector?.scale ?? [1, 1, 1, 1]),
        ...(sector?.amount ?? [0, 0, 0, 0]),
        ...(vertex?.scale ?? [1, 1, 1, 1]),
        ...(vertex?.amount ?? [0, 0, 0, 0]),
        parallaxOrigin ? parallaxOrigin[0] - this.worldOrigin[0] : 0,
        parallaxOrigin ? parallaxOrigin[1] - this.worldOrigin[1] : 0,
        0,
        0,
        ...(material.grazingRoughness ?? [0, 0, 0, 0]),
        ...(parallax?.center ?? [0, 0, 0, 0]),
        ...(parallax?.depthScale ?? [0, 0, 0, 0]),
        Number(Boolean(material.vertexBlend)),
        Number(Boolean(material.nativeLocalBlend)),
        material.spxStatic
          ? material.projectedDetail
            ? streetWebgpuTerrainProjectionMode.spxProjected
            : streetWebgpuTerrainProjectionMode.spxStatic
          : material.spxLocal && material.nativeLocalBlend
            ? streetWebgpuTerrainProjectionMode.spxLocal
            : material.projectedDetail && atlas
              ? streetWebgpuTerrainProjectionMode.detail
              : material.standaloneDpm && material.sectorHeightBlend && !material.sectorPage
                ? streetWebgpuTerrainProjectionMode.localDpm
                : streetWebgpuTerrainProjectionMode.none,
        Number(Boolean(material.sectorHeightBlend)),
        Number(Boolean(sector)),
        sector?.uv ?? 1,
        Number(Boolean(sector?.inset)),
        Number(Boolean(sector?.maskAlpha)),
        Number(Boolean(vertex)),
        Number(Boolean(vertex?.beforeSector)),
        Number(Boolean(vertex?.maskAlpha)),
        parallaxMode,
        ...(sector?.mode ?? [0, 0, 0, 0]),
        ...(vertex?.mode ?? [0, 0, 0, 0]),
        ...(vertex?.invertAlpha ?? [0, 0, 0, 0]),
        ...Array.from({ length: 4 }, (_, i) => Number(Boolean(normals?.[i]))),
        // Terrain uses the static surface vector for its per-layer transmission.
        ...(material.transmission ?? [0, 0, 0, 0]),
        // Local terrain stores its two detail roughness slopes in the unused static
        // and decal flags. The march and control vectors carry signed relief.
        ...(material.detail?.roughnessLow ?? [0, 0, 0, 0]),
        ...(material.reliefScale ?? [0, 0, 0, 0]),
        ...(material.reliefBias ?? [0, 0, 0, 0]),
        // A surface normal has a separate UV transform, strength and frame.
        ...(overlay?.transform ?? [0, 0, 0, 0]),
        ...(overlay?.strengths ?? [0, 0, 0, 0]),
        overlay?.uv ?? 0,
        Number(overlay?.inset ?? false),
        Number(overlay?.usePrimary ?? false),
        0,
        ...(material.detail?.roughnessHigh ?? [0, 0, 0, 0]),
      ];
    };
    const group = this.layeredGroup(
      material,
      mode,
      bound,
      !material.tint?.repeat,
      maskClamp,
      build,
      this.roadSurfaceSampler,
      // Terrain PXM uses a separate height march that the table shader does
      // not implement. Road parallax has its own branch in the shared shader.
      parallax || material.spxStatic || (material.spxLocal && details) || overlay
        ? undefined
        : "layered-terrain",
      normal?.view,
      overlay?.repeat,
    );
    // Cache only complete groups. Preserve the original touch order, with
    // the surface normal first and the non-surface control texture last.
    if (
      !details &&
      !sectorBlend &&
      requestedControl === parallaxControl &&
      (!inputs.surfaceNormal || normal) &&
      !inputs.normals?.some((normal, i) => normal && !normals?.[i])
    ) {
      const sources: { handle: StreetTextureHandle; diffuse: GpuDiffuse }[] = [];
      if (inputs.surfaceNormal && normal)
        sources.push({ handle: inputs.surfaceNormal, diffuse: normal });
      for (const handle of handles) {
        if (!handle) continue;
        const diffuse = this.textures.get(handle);
        if (!diffuse) return group;
        sources.push({ handle, diffuse });
      }
      const control = parallaxControl && this.textures.get(parallaxControl);
      if (parallaxControl && !control) return group;
      this.layeredMaterials.get(material)![firstMip].terrain = {
        inputs,
        sources,
        control,
        checkedFrame: this.frame,
      };
    }
    return group;
  },

  drawTerrainLodDiffuse(mesh, first, count, singleSided, surface, material, primary, secondary) {
    if (!this.pass || !this.staticPipelines.has(surface)) return false;
    const firstMip = this.textureFirstMip(mesh);
    const previous = this.layeredMaterials.get(material)?.[firstMip];
    const pair = previous?.terrainLodDiffuse;
    let group: GPUBindGroup | undefined;
    if (
      pair &&
      !this.inspection?.active &&
      this.textures.get(primary) === pair.primary &&
      this.textures.get(secondary) === pair.secondary
    ) {
      // Match visible-layer recovery and texture lifetimes without rebuilding
      // the complete static layout. Either draw lookup can promote a mip.
      const primarySource = this.textureSources.get(primary);
      const secondarySource = this.textureSources.get(secondary);
      if (primarySource) primarySource.frame = this.frame;
      if (secondarySource) secondarySource.frame = this.frame;
      if (
        this.textureForDraw(primary) === pair.primary &&
        this.textureForDraw(secondary) === pair.secondary
      ) {
        pair.primary.surfaceFrame = pair.secondary.surfaceFrame = this.frame;
        group = previous.group;
      }
    }
    if (!group) {
      const handles = new Array<StreetTextureHandle | undefined>(
        streetWebgpuRoadTextureBindings - 1,
      ).fill(undefined);
      handles[0] = primary;
      handles[1] = secondary;
      const bound = this.layeredViews(handles, undefined, true, false, {
        firstMip,
        slots: pairedColorSlots,
      });
      if (!bound) return false;
      group = this.layeredGroup(
        material,
        "terrainLodDiffuse",
        bound,
        false,
        false,
        () => {
          const values = new Array<number>(streetWebgpuStaticMaterialFloats).fill(0);
          values[streetWebgpuStaticLayerModeWord] = streetStaticLayerMode.terrainLodDiffuse;
          return values;
        },
        this.sampler,
      );
      const primaryDiffuse = this.textures.get(primary);
      const secondaryDiffuse = this.textures.get(secondary);
      if (primaryDiffuse && secondaryDiffuse)
        this.layeredMaterials.get(material)![firstMip].terrainLodDiffuse = {
          primary: primaryDiffuse,
          secondary: secondaryDiffuse,
        };
    }
    return this.draw(
      mesh,
      first,
      count,
      null,
      singleSided,
      false,
      surface,
      false,
      group,
      undefined,
      false,
      "static",
    );
  },

  drawStaticLayers(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    inputs: StreetWebgpuStaticInputs,
  ) {
    if (!this.pass || !this.staticPipelines.has(surface)) return false;
    const { material, layers, details, normals, noise, parallax } = inputs;
    let dirt = inputs.dirt;
    const handles = [
      ...layers,
      details[0]?.texture,
      details[1]?.texture,
      dirt,
      undefined,
      normals?.[0],
      normals?.[1],
      undefined,
      undefined,
      noise,
    ];
    const colorMip = { firstMip: this.textureFirstMip(mesh), slots: pairedColorSlots };
    let bound = this.layeredViews(handles, undefined, true, false, colorMip);
    if (
      !bound &&
      dirt &&
      !material.authoredProp &&
      (material.pavementDirtGain !== undefined || material.dirtOverlayUv1)
    ) {
      // A pending optional pavement layer must not interrupt the base draw.
      dirt = undefined;
      handles[streetWebgpuStaticDirtTextureSlot] = undefined;
      bound = this.layeredViews(handles, undefined, true, false, colorMip);
    }
    if (!bound) return false;
    const surfaceSampler =
      this.authoredPavementDetail && material.pavementDirtGain !== undefined
        ? this.roadSurfaceSampler
        : this.sampler;
    const mode = [
      Number(this.authoredPavementDetail),
      Number(Boolean(details[0])),
      Number(Boolean(details[1])),
      Number(Boolean(normals)),
      Number(Boolean(dirt)),
      Number(parallax),
    ].join(":");
    const group = this.layeredGroup(
      material,
      mode,
      bound,
      false,
      false,
      () => {
        const shared = new Array<number>(streetWebgpuTerrainMaterialFloats).fill(0);
        if (this.authoredPavementDetail && normals && material.detailNormalStrength) {
          const [primary, secondary] = material.detailNormalStrength;
          shared[streetWebgpuDetailNormalStrengthWord] = details[0] ? primary : 0;
          shared[streetWebgpuDetailNormalStrengthWord + 1] = details[1] ? secondary : 0;
        }
        const dirtMode = !dirt
          ? streetStaticDirtMode.disabled
          : material.pavementDirtGain !== undefined
            ? streetStaticDirtMode.pavement
            : material.dirtDirect
              ? streetStaticDirtMode.direct
              : material.dirtOverlayUv1
                ? streetStaticDirtMode.overlayUv1
                : streetStaticDirtMode.overlay;
        return [
          ...shared,
          1 / Math.max(streetStaticLayerPowerFloor, material.weightPower ** 2),
          material.layerControl,
          dirtMode,
          material.pavementDirtGain ?? 0,
          Number(Boolean(material.controlUV0)),
          Number(Boolean(normals)),
          Number(Boolean(normals && material.groundedNormalFrame)),
          material.authoredProp
            ? streetStaticLayerMode.authoredProp
            : material.pavementDirtGain !== undefined
              ? streetStaticLayerMode.pavement
              : streetStaticLayerMode.standard,
          ...((parallax && material.parallax) || [0, 0, 0, 0]),
          ...(material.controlChannels ?? [0, 0, 1, 0]),
          ...(material.paletteStrength ?? [1, 1]),
          ...(material.secondaryScale ?? [1, 1]),
          ...(details[0]?.settings ?? [0, 0, 0, 0]),
          ...(details[1]?.settings ?? [0, 0, 0, 0]),
        ];
      },
      surfaceSampler,
    );
    return this.draw(
      mesh,
      first,
      count,
      null,
      singleSided,
      false,
      surface,
      false,
      group,
      undefined,
      false,
      "static",
    );
  },

  drawRoom(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    primary: StreetTextureHandle | null,
    material: StreetRoomMaterial,
    cube: StreetTextureHandle,
    projection: StreetTextureHandle | undefined,
    glass: (StreetTextureHandle | undefined)[] | undefined,
    lightCube?: StreetTextureHandle,
    normalMap?: StreetTextureHandle,
  ) {
    if (!this.pass || !this.roomPipelines.has(surface)) return false;
    // A decoded handle can still be waiting for a GPU upload. Only the
    // color cube is required. Illumination, projection and the pane's
    // micro-normal can arrive independently, including after eviction.
    const resolve = (handle: StreetTextureHandle | undefined) =>
      handle && this.useTextureInput(handle) ? this.textureForDraw(handle) : undefined;
    const room = resolve(cube);
    if (!room) return false;
    const image = resolve(projection);
    const layers = glass?.map(resolve);
    const light = resolve(lightCube);
    const normal = resolve(normalMap);
    const hasGlass = !material.optics && layers?.length === 5 && layers.every(Boolean);
    const glassInputs = material.optics || hasGlass ? layers : undefined;
    // Bind the sRGB base in the ordinary diffuse slot. This leaves room for
    // both tint masks within the 16 sampled textures per fragment stage.
    const base = !!(material.optics && glassInputs?.[0]);
    const curtain = base
      ? glass![0]!
      : primary && this.prepareLodHandoffColor(primary)
        ? primary
        : null;
    // The generic fallback is 2D. Bind the resident color cube in the
    // second cube slot until the lighting view is ready and gate its use.
    const views = [
      room,
      image,
      glassInputs?.[5],
      glassInputs?.[1],
      glassInputs?.[2],
      glassInputs?.[3],
      glassInputs?.[4],
      light ?? room,
      normal,
    ].map((texture) => {
      if (texture) texture.surfaceFrame = this.frame;
      return (texture ?? this.fallback).view;
    });
    let bound = this.roomMaterials.get(material);
    if (
      !bound ||
      bound.projection !== Boolean(image) ||
      bound.glass !== hasGlass ||
      bound.base !== base ||
      bound.light !== Boolean(light) ||
      !views.every((view, i) => view === bound!.views[i])
    ) {
      const uniform = roomParameters(material, !!image, glassInputs, !!light, !!normal);
      // Only ease a layer that was absent on a visible room. Keep independent
      // deadlines when two uploads for the same pane arrive in different frames.
      const arrival = uniform.subarray(uniform.length - 4);
      if (bound && material.optics) {
        const end =
          this.frameUniform[streetWebgpuMaterialArrival.clockWord] +
          streetWebgpuMaterialArrival.durationMs;
        if (light) arrival[0] = bound.light ? bound.arrival[0] : end;
        if (glassInputs?.[1])
          arrival[1] = bound.views[3] === this.fallback.view ? end : bound.arrival[1];
        if (image) arrival[2] = bound.projection ? bound.arrival[2] : end;
        if (normal) arrival[3] = bound.views[8] === this.fallback.view ? end : bound.arrival[3];
        this.materialFadeUntil = Math.max(this.materialFadeUntil, ...arrival);
      }
      const buffer = this.device.createBuffer({
        size: uniform.byteLength,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this.device.queue.writeBuffer(buffer, 0, uniform);
      const group = this.device.createBindGroup({
        layout: this.roomLayout,
        entries: [
          { binding: 0, resource: { buffer } },
          ...views.map((resource, i) => ({ binding: i + 1, resource })),
          { binding: streetRoomSamplerBinding, resource: this.clampSampler },
        ],
      });
      bound = {
        views,
        projection: Boolean(image),
        glass: hasGlass,
        base,
        light: Boolean(light),
        arrival,
        group,
      };
      this.roomMaterials.set(material, bound);
    }
    return this.draw(
      mesh,
      first,
      count,
      curtain,
      singleSided,
      false,
      surface,
      false,
      bound.group,
      undefined,
      false,
      "room",
    );
  },

  drawLayeredDecal(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    primary: StreetTextureHandle,
    layers: [StreetTextureHandle, StreetTextureHandle?],
    key: object,
    retroBlend: number,
    retroPrimaryUV0: boolean,
    terrainDecal?: TerrainDecal,
    tintMasks?: [StreetTextureHandle, StreetTextureHandle],
    ranges?: StreetWebgpuPropInputs["ranges"],
  ) {
    const compact = Boolean(
      mesh.instances ||
      (surface !== "groundDecal" &&
        (mesh.kind === "prop" || mesh.kind === "structure") &&
        !mesh.interior &&
        !this.geometry.get(mesh)?.road),
    );
    const pipelines = mesh.instances
      ? this.placedLayeredDecals.get(mesh.instances.affine ? "affine" : "rigid")
      : compact
        ? this.compactDecalPipelines
        : this.layeredDecalPipelines;
    if (!this.pass || !pipelines?.has(surface) || ranges?.length === 0) return false;
    const bound = this.layeredViews(
      [layers[0], layers[1], tintMasks?.[0], tintMasks?.[1], ...new Array<undefined>(10)],
      undefined,
      false,
      false,
      { firstMip: this.textureFirstMip(mesh), slots: layers[1] ? [0] : pairedColorSlots },
    );
    if (!bound) return false;
    const group = this.layeredGroup(key, "decal", bound, false, false, () => {
      // Single-layer decals use the first two vectors of the shared road material.
      if (terrainDecal) return [...terrainDecal.coverage, ...terrainDecal.surface];
      return [
        ...new Array<number>(streetWebgpuStaticMaterialFloats).fill(0),
        retroBlend,
        Number(retroPrimaryUV0),
        Number(Boolean(layers[1])),
        Number(Boolean(tintMasks)),
      ];
    });
    return this.draw(
      mesh,
      first,
      count,
      primary,
      singleSided,
      false,
      surface,
      false,
      group,
      undefined,
      false,
      compact ? "compactDecal" : "decal",
      mesh.instances ? { ranges } : undefined,
    );
  },

  layeredViews(
    handles: readonly (StreetTextureHandle | undefined)[],
    details: readonly StreetTextureHandle[] | undefined,
    recoverVisible = false,
    preserveAtlasOrder = false,
    colorMip?: ColorMip,
    parallaxControl?: StreetTextureHandle,
    allowMissingDetail = false,
  ) {
    let ready = true;
    for (const handle of handles) {
      if (!handle) continue;
      if (!this.useTextureInput(handle)) {
        ready = false;
        if (recoverVisible) this.missingVisibleColorInputs.add(handle);
      } else if (recoverVisible) {
        // Keep a recovered layer in use while the remaining inputs arrive.
        const source = this.textureSources.get(handle);
        if (source) source.frame = this.frame;
      }
    }
    if (!ready) return;
    const detailIndex = Math.min(streetWebgpuRoadDetailArrayBinding - 1, handles.length);
    const views = new Array<GPUTextureView>(handles.length + 1);
    const inspectionLayers = this.inspection?.active ? ([] as GPUTexture[]) : undefined;
    for (let i = 0; i < handles.length; i++) {
      const handle = handles[i];
      const texture = handle ? this.textureForDraw(handle) : this.fallback;
      if (!texture) return;
      if (handle) {
        texture.surfaceFrame = this.frame;
        inspectionLayers?.push(texture.texture);
      }
      const view =
        colorMip?.firstMip && colorMip.slots.includes(i)
          ? this.colorMipMaterial(texture, colorMip.firstMip).view
          : texture.view;
      views[i < detailIndex ? i : i + 1] = view;
      if (this.layeredViewTextures.has(view)) continue;
      this.layeredViewTextures.set(view, texture.texture);
      if (this.terrainTablePipeline) {
        const mip =
          view === texture.view
            ? 0
            : Math.min(colorMip!.firstMip, texture.texture.mipLevelCount - 1);
        this.terrainTableSources.set(view, { texture: texture.texture, mip });
      }
    }
    const control = parallaxControl && this.textureForDraw(parallaxControl);
    if (parallaxControl && !control) return;
    if (control) inspectionLayers?.push(control.texture);
    let sharedControl: GPUTextureView | undefined;
    if (control && !this.supportsTerrainParallaxDetail) {
      sharedControl = this.parallaxControlViews.get(control.texture);
      if (!sharedControl) {
        sharedControl = control.texture.createView({ dimension: "2d-array" });
        this.parallaxControlViews.set(control.texture, sharedControl);
      }
    }
    const detailArray = details ? this.roadDetailArray(details, preserveAtlasOrder) : undefined;
    if (details && !detailArray && !allowMissingDetail) return;
    views[detailIndex] = sharedControl ?? detailArray?.entry.view ?? this.emptyDetailArray;
    if (detailArray) inspectionLayers?.push(detailArray.entry.texture);
    return {
      views,
      inspectionLayers,
      firstMip: colorMip?.firstMip ?? 0,
      detailLayers: detailArray?.layers ?? [0, 0, 0, 0],
      detailReady: Boolean(detailArray),
      controlView: this.supportsTerrainParallaxDetail ? control?.view : undefined,
    };
  },

  layeredGroup(
    this: StreetWebgpuPreview,
    material: object,
    mode: string,
    {
      views,
      firstMip,
      inspectionLayers,
      controlView,
    }: {
      views: GPUTextureView[];
      firstMip: number;
      inspectionLayers?: GPUTexture[];
      controlView?: GPUTextureView;
    },
    clampTint: boolean,
    clampMask: boolean,
    build: () => number[],
    surfaceSampler = this.roadSurfaceSampler,
    terrainBatch?: "projected-road" | "layered-terrain" | "layered-road",
    terrainNormal?: GPUTextureView,
    repeatNormal = false,
  ) {
    let variants = this.layeredMaterials.get(material);
    if (!variants) this.layeredMaterials.set(material, (variants = []));
    // Draws sharing a material can land in different distance bands in the same frame.
    const resident = variants[firstMip];
    const tintSampler = clampTint ? this.clampSampler : this.sampler;
    const maskSampler = clampMask ? this.clampSampler : this.sampler;
    if (
      resident &&
      resident.mode === mode &&
      resident.tintSampler === tintSampler &&
      resident.maskSampler === maskSampler &&
      resident.surfaceSampler === surfaceSampler &&
      resident.terrainNormal === terrainNormal &&
      resident.controlView === controlView &&
      sameBindings(views, resident.views)
    ) {
      if (inspectionLayers) this.inspectionLayers.set(resident.group, inspectionLayers);
      return resident.group;
    }
    const values = new Float32Array(streetWebgpuLayeredMaterialFloats);
    values.set(build());
    const buffer = this.device.createBuffer({
      size: values.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(buffer, 0, values);
    const group = this.device.createBindGroup({
      layout: this.roadLayout,
      entries: [
        { binding: 0, resource: { buffer } },
        ...views.map((resource, i) => ({ binding: i + 1, resource })),
        {
          binding: streetWebgpuRoadTintSamplerBinding,
          resource: tintSampler,
        },
        {
          binding: streetWebgpuTerrainMaskSamplerBinding,
          resource: maskSampler,
        },
        { binding: streetWebgpuRoadSurfaceSamplerBinding, resource: surfaceSampler },
        ...(this.supportsTerrainParallaxDetail
          ? [
              {
                binding: streetWebgpuTerrainParallaxControlBinding,
                resource: controlView ?? this.fallback.view,
              },
            ]
          : []),
        ...(this.supportsTerrainSurfaceNormal
          ? [
              {
                binding: streetWebgpuTerrainNormalBinding,
                resource: terrainNormal ?? this.fallback.view,
              },
              {
                binding: streetWebgpuTerrainNormalSamplerBinding,
                resource: repeatNormal ? this.sampler : this.clampSampler,
              },
            ]
          : []),
      ],
    });
    variants[firstMip] = {
      views,
      mode,
      tintSampler,
      maskSampler,
      surfaceSampler,
      terrainNormal,
      controlView,
      group,
    };
    if (
      (terrainBatch === "layered-terrain" &&
        (rendererReview.layeredTerrainBatch || this.terrainTablePipeline)) ||
      (terrainBatch === "layered-road" && this.terrainTablePipeline)
    ) {
      this.layeredTerrainBindings.set(group, {
        views,
        words: new Uint32Array(values.buffer),
        maskSampler,
        tintSampler,
        surfaceSampler,
        sectorPage:
          terrainBatch === "layered-terrain" &&
          values[streetWebgpuTerrainSectorPageUniform.active] !== 0,
        roadMaterial: terrainBatch === "layered-road",
      });
    }
    if (terrainBatch === "projected-road")
      this.terrainRoadRows.set(group, {
        values,
        views: views.slice(0, streetWebgpuRoadDetailArrayBinding - 1),
      });
    if (inspectionLayers) this.inspectionLayers.set(group, inspectionLayers);
    return group;
  },

  residentTextureLimit(
    priority = false,
    foreground = false,
    shadow = false,
    visibleCanopy = false,
    coarseProp = false,
  ) {
    const canopyHeadroom =
      !visibleCanopy && this.visibleCanopyAtlasRank.size
        ? Math.max(
            0,
            streetWebgpuCanopyResidency.visibleAtlasHeadroomBytes - this.canopyAtlasTextureBytes,
          )
        : 0;
    const coarseHeadroom =
      !coarseProp && this.coarsePropKeys.size
        ? Math.max(0, streetWebgpuCoarseProps.headroomBytes - this.coarsePropBytes)
        : 0;
    const packedHeadroom = Math.max(0, this.packedCanopyWantedBytes - this.packedCanopyBytes);
    const limit =
      this.pressure && Number.isFinite(this.pressure.limit)
        ? Math.min(this.residency.textureBytes, this.pressure.limit - this.geometryBytes)
        : this.residency.textureBytes;
    if (foreground) return limit - canopyHeadroom - coarseHeadroom - packedHeadroom;
    const headroom =
      priority || shadow || !this.earlySurfaceSourceKeys.size
        ? streetWebgpuForegroundTextureHeadroomBytes
        : streetWebgpuTextureReturnHeadroomBytes;
    const shadowHeadroom =
      !shadow && (this.nearShadow || this.distantShadow)
        ? Math.max(0, streetWebgpuShadowMasks.textureHeadroomBytes - this.shadowMaskTextureBytes)
        : 0;
    return limit - headroom - shadowHeadroom - canopyHeadroom - coarseHeadroom - packedHeadroom;
  },

  roadDetailArray(handles: readonly StreetTextureHandle[], preserveOrder = false) {
    if (preserveOrder ? !handles.length : handles.length !== 4) return;
    const unique = [...new Set(handles)].map((handle) => {
      let id = this.detailIds.get(handle);
      if (id === undefined) {
        id = ++this.nextDetailId;
        this.detailIds.set(handle, id);
      }
      return { handle, id };
    });
    if (!preserveOrder) unique.sort((a, b) => a.id - b.id);
    const sourceIds = unique.map(({ id }) => id);
    const key = sourceIds.join(",");
    const layers = handles.map((handle) => unique.findIndex((entry) => entry.handle === handle));
    const cached = this.detailArrays.get(key);
    if (cached) {
      if (cached.frame !== this.frame) {
        cached.frame = this.frame;
        this.detailArrays.delete(key);
        this.detailArrays.set(key, cached);
      }
      return { entry: cached, layers };
    }
    // The source cache can release a detail slice once its ordinary GPU
    // texture is resident. A later combination of layers can still use the
    // complete mip chain, even after the CPU copy has been dropped.
    const sources = unique.map(({ handle }) => {
      const staged = this.textureSources.get(handle);
      if (staged) {
        const { width, height } = staged.levels[0];
        return {
          width,
          height,
          format: staged.format,
          mipLevelCount: staged.mipLevelCount,
          bytes: staged.bytes,
          staged,
        };
      }
      const resident = this.textures.get(handle);
      if (
        resident &&
        !resident.retired &&
        !resident.coarseProp &&
        resident.texture.usage & GPUTextureUsage.COPY_SRC
      ) {
        const { width, height, format, mipLevelCount } = resident.texture;
        return { width, height, format, mipLevelCount, bytes: resident.bytes, resident };
      }
      this.missingTextureInputs.add(handle);
      return undefined;
    });
    if (!sources.every((source) => source !== undefined)) return;
    const { width, height, format, mipLevelCount } = sources[0];
    if (
      !sources.every(
        (source) =>
          source.format === format &&
          source.mipLevelCount === mipLevelCount &&
          source.width === width &&
          source.height === height,
      )
    )
      return;
    const bytes = sources.reduce((sum, source) => sum + source.bytes, 0);
    if (bytes > this.residency.textureBytes) return;
    const needed = this.textureBytes + bytes - this.residentTextureLimit();
    if (needed > 0) {
      this.reclaimTextureBytes = Math.max(this.reclaimTextureBytes, needed);
      return;
    }
    if (
      this.textureUploadBytes &&
      this.textureUploadBytes + bytes > streetWebgpuTextureUploadBytesPerFrame
    ) {
      this.deferredUpload = true;
      return;
    }
    const generate = sources.some(
      (source) => source.staged && source.staged.levels.length < mipLevelCount,
    );
    const texture = this.device.createTexture({
      size: [width, height, sources.length],
      format,
      mipLevelCount,
      usage:
        GPUTextureUsage.COPY_SRC |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.TEXTURE_BINDING |
        (generate ? GPUTextureUsage.RENDER_ATTACHMENT : 0),
    });
    for (const [layer, source] of sources.entries()) {
      if (source.staged) this.writeTextureLevels(texture, source.staged, layer);
      else {
        const resident = source.resident;
        // Use the ordinary touch path to protect this frame and refresh LRU order.
        this.textureForDraw(unique[layer].handle);
        const encoder = (this.mipEncoder ??= this.device.createCommandEncoder({
          label: "Explore detail uploads",
        }));
        copyTerrainArrayLayer(encoder, texture, layer, { texture: resident.texture, mip: 0 });
      }
    }
    const entry = {
      texture,
      view: texture.createView({ dimension: "2d-array" }),
      bytes,
      frame: this.frame,
      sourceIds,
    };
    this.detailArrays.set(key, entry);
    this.terrainTableDetailSources.set(entry.view, texture);
    this.textureBytes += bytes;
    this.textureUploadBytes += bytes;
    return { entry, layers };
  },
};
