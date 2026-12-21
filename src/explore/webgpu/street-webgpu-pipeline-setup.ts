import { motionFieldLayout, StreetWebgpuMotionField } from "./street-webgpu-motion-field";
import { streetRoomSamplerBinding } from "./street-webgpu-room-material";
import { ExploreMemory } from "./street-webgpu-memory";
import { rendererReview } from "../inspection/street-renderer-review";
import { createCanopyCullingPipeline } from "./street-webgpu-canopy-culling";
import { createPlantLevelPipeline } from "./street-webgpu-plant-levels";
import { StreetWebgpuVertexPacker } from "./street-webgpu-vertex-packing";
import { StreetWebgpuBlockUntile } from "./street-webgpu-block-untile";
import {
  createStreetGpuResourceTable,
  StreetWebgpuTextureTable,
  type StreetGpuResourceTable,
} from "./street-webgpu-bindless";
import type { StreetWebgpuQualityOptions } from "./street-webgpu-quality";
import {
  streetWebgpuStartupBatch,
  streetWebgpuStartupCompiler,
  type StreetWebgpuStartup,
} from "./street-webgpu-startup";
import { StreetWebgpuAntialiasingPass } from "./street-webgpu-antialiasing";
import { StreetWebgpuOcclusion } from "./street-webgpu-occlusion";
import { StreetWebgpuDirectionalAmbient } from "./street-webgpu-directional-ambient";
import { StreetWebgpuContactShadows } from "./street-webgpu-contact-shadows";
import { streetFoliageCoverage } from "../foliage/street-foliage-coverage-constants";
import { StreetWebgpuFoliageCoverage } from "./street-webgpu-foliage-coverage";
import { StreetWebgpuFoliageRays } from "./street-webgpu-foliage-rays";
import { streetWebgpuFoliageRays as foliageRayConstants } from "./street-webgpu-foliage-ray-constants";
import { StreetWebgpuCompactMip } from "./street-webgpu-compact-mip";
import { streetWebgpuInteriorBinding, streetWebgpuInteriorShader } from "./street-webgpu-interior";
import { streetWebgpuCanopyShader } from "./street-webgpu-canopy";
import {
  StreetWebgpuWaterReflection,
  streetWebgpuReflectionShader,
} from "./street-webgpu-water-reflection";
import { streetAffineInstanceLayout } from "../world/street-instance-layout";
import {
  StreetWebgpuShadows,
  streetWebgpuAffineVertexBuffer,
  streetWebgpuCanopyShapeBuffer,
  streetWebgpuRigidVertexBuffer,
  streetWebgpuRedShadowMaskFlag,
  streetWebgpuLocalShadowMapTextureCount,
  streetWebgpuShadowMapTextureCount,
} from "./street-webgpu-shadows";
import { streetDirectionalAmbient, streetLocalShadow } from "../lighting/street-shadow-constants";
import { StreetWebgpuSky } from "./street-webgpu-sky";
import { StreetWebgpuWater } from "./street-webgpu-water";
import { StreetWebgpuWaterMoments } from "./street-webgpu-water-moments";
import { streetWaterRoughness } from "../water/street-water-constants";
import { streetWebgpuTerrainTableShader, terrainTableArrayBindings } from "./street-webgpu-terrain";
import { streetWebgpuRoadBatchShader } from "./street-webgpu-road";
import { streetSkylineDepthBias } from "../world/street-stencil-constants";
import { streetDecalDepthBias } from "../materials/street-material-constants";
import {
  streetWebgpuBindless,
  streetWebgpuCanopyCulling,
  streetWebgpuDecalVertexLayout,
  streetWebgpuDepthBiasUnits,
  streetWebgpuDepthCompare,
  streetWebgpuDepthFormat,
  streetWebgpuSkylineDepthOffset,
  type StreetWebgpuResidency,
  streetWebgpuFrameGpuFloats,
  streetWebgpuInstancePaletteLayout,
  streetWebgpuRoadDetailArrayBinding,
  streetWebgpuRoadSurfaceAnisotropy,
  streetWebgpuRoadSurfaceSamplerBinding,
  streetWebgpuTerrainNormalBinding,
  streetWebgpuTerrainNormalSamplerBinding,
  streetWebgpuRoadTextureBindings,
  streetWebgpuRoadTintSamplerBinding,
  streetWebgpuTerrainMaskSamplerBinding,
  streetWebgpuRoadVertexLayout,
  streetWebgpuSurfaceMaterialBytes,
  streetWebgpuTerrainTable as terrainTable,
  streetWebgpuOverviewBatch as overviewBatch,
  streetWebgpuOrderedMeshBatch as orderedMesh,
  streetWebgpuPropTangentStrideBytes,
  streetWebgpuTerrainCellBatch as terrainBatchLayout,
  streetWebgpuUnifiedTerrain as unifiedTerrain,
  streetWebgpuVertexLayout,
  streetWebgpuPackedTintAttributes as packedTintAttributes,
  streetWebgpuVegetationColorAnisotropy,
  streetWebgpuPlantSurface,
  streetWebgpuFoliageEdgePass,
  streetEnvironmentBrdf,
  streetTerrainNoise,
} from "./street-webgpu-constants";
import {
  shader,
  frameShader,
  colorShader,
  visibilityShader,
  layeredPlacement,
  mipShader,
  waterShader,
  atmosphereShader,
} from "./street-webgpu-scene-shader";
import {
  type SurfaceState,
  type LayeredPipeline,
  type PropVertexMode,
  decalBlend,
  surfacesByKind,
  type OrderedMeshSurface,
  type FoliageEdgePass,
  type FoliageEdgePipeline,
  type StreetWebgpuSurface,
  type SkylinePipeline,
  type SurfacePipeline,
  type BindlessOpaque,
} from "./street-webgpu-pipeline-types";
import type { StreetWebgpuPreview } from "./street-webgpu-preview";
import {
  prepareSkylineVariants,
  StreetPipelineVariants,
  type StreetPipelineResolver,
} from "./street-webgpu-pipeline-variants";

export async function prepareStreetWebgpu(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  onError: (message: string) => void,
  residency: StreetWebgpuResidency,
  adapter: GPUAdapter,
  enableBindless: boolean,
  quality?: StreetWebgpuQualityOptions,
  onStartup?: (progress: StreetWebgpuStartup) => void,
  onPipelineReady?: () => void,
) {
  const context = canvas.getContext("webgpu");
  if (!context) throw Error("The WebGPU canvas is unavailable.");
  const shadowTextureSlots =
    streetWebgpuRoadTextureBindings + 1 + streetWebgpuShadowMapTextureCount;
  const maxTextureSlots = adapter.limits.maxSampledTexturesPerShaderStage;
  const localShadowTextureSlots = shadowTextureSlots + streetWebgpuLocalShadowMapTextureCount;
  const supportsLocalShadowDetail =
    maxTextureSlots >= localShadowTextureSlots &&
    adapter.limits.maxTextureDimension2D >= streetLocalShadow.textureSize;
  const localShadows = supportsLocalShadowDetail;
  const supportsOverheadOcclusion =
    supportsLocalShadowDetail &&
    maxTextureSlots >= localShadowTextureSlots + streetWebgpuLocalShadowMapTextureCount;
  const overheadOcclusion = supportsOverheadOcclusion;
  const receiveShadows = maxTextureSlots >= shadowTextureSlots;
  const activeShadowTextureSlots =
    shadowTextureSlots +
    (Number(localShadows) + Number(overheadOcclusion)) * streetWebgpuLocalShadowMapTextureCount;
  const supportsDirectFoliageRays =
    !rendererReview.ambientOcclusion && maxTextureSlots > activeShadowTextureSlots;
  const supportsTerrainLipShadows =
    localShadows &&
    maxTextureSlots >=
      activeShadowTextureSlots +
        Number(supportsDirectFoliageRays) +
        streetWebgpuLocalShadowMapTextureCount;
  const bindlessFeature = streetWebgpuBindless.feature as GPUFeatureName;
  const useBindless = enableBindless && adapter.features.has(bindlessFeature);
  const requiredFeatures: GPUFeatureName[] = ["texture-compression-bc", "depth32float-stencil8"];
  const cullCanopies =
    (!rendererReview.active || rendererReview.onlyOpaqueSelection) &&
    adapter.features.has(streetWebgpuCanopyCulling.feature);
  if (cullCanopies) requiredFeatures.push(streetWebgpuCanopyCulling.feature);
  if (useBindless) requiredFeatures.push(bindlessFeature);
  if (adapter.features.has("timestamp-query")) requiredFeatures.push("timestamp-query");
  const otherTerrainTextures =
    1 +
    Number(supportsDirectFoliageRays) +
    (receiveShadows ? streetWebgpuShadowMapTextureCount : 0) +
    (Number(localShadows) + Number(overheadOcclusion) + Number(supportsTerrainLipShadows)) *
      streetWebgpuLocalShadowMapTextureCount;
  // Keep existing shadow support when only the base terrain layers fit.
  const layeredTextures = streetWebgpuRoadTextureBindings + otherTerrainTextures;
  const supportsTerrainSurfaceNormal = maxTextureSlots > layeredTextures;
  onStartup?.({ label: "Requesting the GPU device" });
  const device = await adapter.requestDevice({
    requiredFeatures,
    requiredLimits:
      receiveShadows || rendererReview.layeredTerrainTable || supportsTerrainSurfaceNormal
        ? {
            maxSampledTexturesPerShaderStage: rendererReview.layeredTerrainTable
              ? maxTextureSlots
              : layeredTextures + Number(supportsTerrainSurfaceNormal),
          }
        : undefined,
  });
  let opaqueModule: GPUShaderModule | undefined;
  try {
    ExploreMemory.install(device);
    const compilePipeline = streetWebgpuStartupCompiler(device);
    const format = navigator.gpu.getPreferredCanvasFormat();
    const sky = await StreetWebgpuSky.create(device, format, quality, onStartup);
    onStartup?.({ label: "Preparing scene lighting" });
    const foliageCoverage = new StreetWebgpuFoliageCoverage(device);
    const directionalAmbient = new StreetWebgpuDirectionalAmbient(
      device,
      quality?.directionalGroundOcclusion === true,
    );
    const opaqueCode = shader(
      receiveShadows,
      false,
      !!foliageCoverage,
      localShadows,
      !!directionalAmbient,
      overheadOcclusion,
      localShadows,
      supportsDirectFoliageRays,
      supportsTerrainLipShadows,
      supportsTerrainSurfaceNormal,
    );
    const module = (opaqueModule = device.createShaderModule({
      label: "Explore opaque preview",
      code: opaqueCode,
    }));
    const camera = device.createBuffer({
      size: streetWebgpuFrameGpuFloats * Float32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const motionField = new StreetWebgpuMotionField(device);
    // Packed linear RGBA8 keeps the shared world field out of the material
    // texture slots. The zero-initialized buffer adds no rain if unavailable.
    const terrainNoise = device.createBuffer({
      label: "Explore terrain noise",
      size: streetTerrainNoise.bytes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const cameraLayout = device.createBindGroupLayout({
      entries: [
        ...motionFieldLayout(),
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: "uniform" },
        },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
        ...(supportsDirectFoliageRays
          ? [
              {
                binding: foliageRayConstants.materialMaskBinding,
                visibility: GPUShaderStage.FRAGMENT,
                texture: { sampleType: "float" as const },
              },
            ]
          : []),
        {
          binding: 2,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: { type: "read-only-storage" },
        },
        {
          binding: streetTerrainNoise.frameBinding,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: { type: "read-only-storage" },
        },
        {
          binding: streetEnvironmentBrdf.frameBinding,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: { type: "read-only-storage" },
        },
        {
          binding: streetWebgpuInteriorBinding,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: { type: "uniform" },
        },
        ...(foliageCoverage
          ? [
              {
                binding: streetFoliageCoverage.frameBinding,
                visibility: GPUShaderStage.FRAGMENT,
                buffer: { type: "read-only-storage" as const },
              },
            ]
          : []),
        ...(directionalAmbient
          ? [
              {
                binding: streetDirectionalAmbient.fieldBinding,
                visibility: GPUShaderStage.FRAGMENT,
                buffer: { type: "read-only-storage" as const },
              },
              {
                binding: streetDirectionalAmbient.controlBinding,
                visibility: GPUShaderStage.FRAGMENT,
                buffer: { type: "uniform" as const },
              },
            ]
          : []),
      ],
    });
    const surfaceBindings: GPUBindGroupLayoutEntry[] = [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
      {
        binding: 2,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: "uniform" },
      },
    ];
    const textureLayout = device.createBindGroupLayout({ entries: surfaceBindings });
    const propTextureLayout = device.createBindGroupLayout({
      entries: [
        ...surfaceBindings,
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
        {
          binding: streetWebgpuPlantSurface.specBinding,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: "float" },
        },
      ],
    });
    const shadows = receiveShadows
      ? await StreetWebgpuShadows.create(
          device,
          motionField,
          textureLayout,
          localShadows,
          overheadOcclusion,
          supportsTerrainLipShadows,
          onStartup,
          compilePipeline,
        )
      : undefined;
    const emptyLayout = shadows ? device.createBindGroupLayout({ entries: [] }) : undefined;
    const canopyParamsBinding = {
      binding: 0,
      visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
      buffer: { type: "uniform" },
    } as const;
    const canopyLayout = device.createBindGroupLayout({ entries: [canopyParamsBinding] });
    const vertexStorageBuffers =
      device.limits.maxStorageBuffersInVertexStage ?? device.limits.maxStorageBuffersPerShaderStage;
    const canopyRemapLayout =
      (cullCanopies || rendererReview.canopyInstanceRemap) && vertexStorageBuffers > 0
        ? device.createBindGroupLayout({
            entries: [
              canopyParamsBinding,
              {
                binding: 1,
                visibility: GPUShaderStage.VERTEX,
                buffer: { type: "read-only-storage" },
              },
            ],
          })
        : undefined;
    const canopyModule = device.createShaderModule({
      label: "Explore canopy atlas",
      code:
        frameShader +
        streetWebgpuInteriorShader +
        colorShader +
        visibilityShader(receiveShadows, undefined, localShadows) +
        streetWebgpuCanopyShader,
    });
    const canopyPipelineLayout = (parameters: GPUBindGroupLayout) =>
      device.createPipelineLayout({
        bindGroupLayouts: shadows
          ? [cameraLayout, textureLayout, parameters, shadows.samplingLayout]
          : [cameraLayout, textureLayout, parameters],
      });
    const layout = device.createPipelineLayout({
      bindGroupLayouts: shadows
        ? [cameraLayout, textureLayout, emptyLayout!, shadows.samplingLayout]
        : [cameraLayout, textureLayout],
    });
    const propNormalLayout = device.createPipelineLayout({
      bindGroupLayouts: shadows
        ? [cameraLayout, propTextureLayout, emptyLayout!, shadows.samplingLayout]
        : [cameraLayout, propTextureLayout],
    });
    const { paletteBinding, placementBinding, maskBinding } = streetWebgpuInstancePaletteLayout;
    const propPaletteLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: paletteBinding,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: "read-only-storage" },
        },
        {
          binding: placementBinding,
          visibility: GPUShaderStage.VERTEX,
          buffer: { type: "read-only-storage" },
        },
        {
          binding: maskBinding,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: "float" },
        },
      ],
    });
    const palettePipelineLayouts = [textureLayout, propTextureLayout].map((materialLayout) =>
      device.createPipelineLayout({
        bindGroupLayouts: shadows
          ? [cameraLayout, materialLayout, propPaletteLayout, shadows.samplingLayout]
          : [cameraLayout, materialLayout, propPaletteLayout],
      }),
    );
    const maskedPaletteLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: maskBinding,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: "float" },
        },
      ],
    });
    const maskedPalettePipelineLayouts = [textureLayout, propTextureLayout].map((materialLayout) =>
      device.createPipelineLayout({
        bindGroupLayouts: shadows
          ? [cameraLayout, materialLayout, maskedPaletteLayout, shadows.samplingLayout]
          : [cameraLayout, materialLayout, maskedPaletteLayout],
      }),
    );
    const roadLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: "uniform" },
        },
        ...Array.from({ length: streetWebgpuRoadTextureBindings }, (_, i) => ({
          binding: i + 1,
          visibility: GPUShaderStage.FRAGMENT,
          texture: {
            sampleType: "float" as const,
            viewDimension:
              i + 1 === streetWebgpuRoadDetailArrayBinding
                ? ("2d-array" as const)
                : ("2d" as const),
          },
        })),
        {
          binding: streetWebgpuRoadTintSamplerBinding,
          visibility: GPUShaderStage.FRAGMENT,
          sampler: { type: "filtering" },
        },
        {
          binding: streetWebgpuTerrainMaskSamplerBinding,
          visibility: GPUShaderStage.FRAGMENT,
          sampler: { type: "filtering" },
        },
        {
          binding: streetWebgpuRoadSurfaceSamplerBinding,
          visibility: GPUShaderStage.FRAGMENT,
          sampler: { type: "filtering" },
        },
        ...(supportsTerrainSurfaceNormal
          ? [
              {
                binding: streetWebgpuTerrainNormalBinding,
                visibility: GPUShaderStage.FRAGMENT,
                texture: { sampleType: "float" as const },
              },
              {
                binding: streetWebgpuTerrainNormalSamplerBinding,
                visibility: GPUShaderStage.FRAGMENT,
                sampler: { type: "filtering" as const },
              },
            ]
          : []),
      ],
    });
    const roadPipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: shadows
        ? [cameraLayout, textureLayout, roadLayout, shadows.samplingLayout]
        : [cameraLayout, textureLayout, roadLayout],
    });
    const roomLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: "cube" } },
        ...Array.from({ length: 6 }, (_, i) => ({
          binding: i + 2,
          visibility: GPUShaderStage.FRAGMENT,
          texture: {},
        })),
        { binding: 8, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: "cube" } },
        { binding: 9, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        {
          binding: streetRoomSamplerBinding,
          visibility: GPUShaderStage.FRAGMENT,
          sampler: { type: "filtering" },
        },
      ],
    });
    const roomPipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: shadows
        ? [cameraLayout, textureLayout, roomLayout, shadows.samplingLayout]
        : [cameraLayout, textureLayout, roomLayout],
    });
    const propVertexEntry = {
      ordinary: "vertexMain",
      rigid: "vertexRigid",
      normal: "vertexPropNormal",
      rigidNormal: "vertexRigidNormal",
      rigidPalette: "vertexRigidPalette",
      rigidPaletteNormal: "vertexRigidPaletteNormal",
      maskedPalette: "vertexMain",
      maskedPaletteNormal: "vertexPropNormal",
      rigidMaskedPalette: "vertexRigid",
      rigidMaskedPaletteNormal: "vertexRigidNormal",
      affine: "vertexAffine",
      affineNormal: "vertexAffineNormal",
      packedTint: "vertexPackedTint",
      packedTintNormal: "vertexPackedTintNormal",
    } as const;
    const propTangentBuffer: GPUVertexBufferLayout = {
      arrayStride: streetWebgpuPropTangentStrideBytes,
      attributes: [{ shaderLocation: 8, format: "snorm16x4", offset: 0 }],
    };
    const affineControlsBuffer: GPUVertexBufferLayout = {
      ...streetWebgpuAffineVertexBuffer,
      attributes: [
        ...streetWebgpuAffineVertexBuffer.attributes,
        {
          shaderLocation: packedTintAttributes.instanceColor,
          format: "float32x4",
          offset: streetAffineInstanceLayout.extrasOffsetBytes,
        },
      ],
    };
    const packedTintVertexBuffer: GPUVertexBufferLayout = {
      arrayStride: packedTintAttributes.vertexStrideBytes,
      attributes: [
        { shaderLocation: packedTintAttributes.vertexTint, format: "float32x2", offset: 0 },
      ],
    };
    const pipelineDescriptor = (
      state: Omit<SurfaceState, "reference">,
      singleSided: boolean,
      cutout: boolean,
      layered?: LayeredPipeline,
      prop?: PropVertexMode,
      offsetSkyline = false,
    ): GPURenderPipelineDescriptor => {
      const hasPropNormal =
        prop === "normal" ||
        prop === "rigidNormal" ||
        prop === "rigidPaletteNormal" ||
        prop === "maskedPaletteNormal" ||
        prop === "rigidMaskedPaletteNormal" ||
        prop === "affineNormal" ||
        prop === "packedTintNormal";
      const hasPackedTint = prop === "packedTint" || prop === "packedTintNormal";
      const hasPalette = prop === "rigidPalette" || prop === "rigidPaletteNormal";
      const rigidMaskedPalette =
        prop === "rigidMaskedPalette" || prop === "rigidMaskedPaletteNormal";
      const hasMaskedPalette =
        rigidMaskedPalette || prop === "maskedPalette" || prop === "maskedPaletteNormal";
      const affine = prop === "affine" || prop === "affineNormal";
      const instances =
        hasPackedTint || (affine && !layered)
          ? affineControlsBuffer
          : affine
            ? streetWebgpuAffineVertexBuffer
            : prop === "rigid" || prop === "rigidNormal" || hasPalette || rigidMaskedPalette
              ? streetWebgpuRigidVertexBuffer
              : undefined;
      const compactDecal = layered === "compactDecal";
      const placedDecal = compactDecal && (prop === "rigid" || prop === "affine");
      const vertexEntry = placedDecal
        ? prop === "rigid"
          ? "vertexRigidLayeredDecal"
          : "vertexAffineLayeredDecal"
        : compactDecal
          ? "vertexCompactDecal"
          : layered === "room"
            ? "vertexRoom"
            : layered
              ? "vertexRoad"
              : prop
                ? propVertexEntry[prop]
                : "vertexMain";
      const placementLocations = [
        layeredPlacement.position,
        layeredPlacement.rotationOrRow0,
        layeredPlacement.scaleOrRow1,
        layeredPlacement.row2,
      ];
      const poseLayout =
        placedDecal && instances
          ? {
              ...instances,
              attributes: Array.from(instances.attributes, (attribute, index) => ({
                ...attribute,
                shaderLocation: placementLocations[index],
              })),
            }
          : instances;
      const decalAttributes = [
        {
          shaderLocation: layeredPlacement.secondaryUv,
          format: "float32x2" as const,
          offset: streetWebgpuDecalVertexLayout.uvOffsetBytes,
        },
        {
          shaderLocation: layeredPlacement.blend,
          format: "unorm8x4" as const,
          offset: streetWebgpuDecalVertexLayout.blendOffsetBytes,
        },
      ];
      const stencilFace = {
        compare: state.compare ?? "always",
        passOp: state.passOp ?? "replace",
      } as const;
      return {
        layout:
          layered === "room"
            ? roomPipelineLayout
            : layered
              ? roadPipelineLayout
              : hasPalette
                ? palettePipelineLayouts[Number(hasPropNormal)]
                : hasMaskedPalette
                  ? maskedPalettePipelineLayouts[Number(hasPropNormal)]
                  : hasPropNormal
                    ? propNormalLayout
                    : layout,
        vertex: {
          module,
          entryPoint: vertexEntry,
          constants: {
            fullDecalTint: Number(Boolean(state.tint)),
            ...(state.frontOnlyDecal ? { frontOnlyDecal: 1 } : undefined),
            ...(layered && layered !== "room" && !compactDecal
              ? { layeredVertexTint: Number(layered === "static" || layered === "decal") }
              : undefined),
          },
          buffers: [
            {
              arrayStride: streetWebgpuVertexLayout.strideBytes,
              attributes: [
                {
                  shaderLocation: 0,
                  format: "float32x4",
                  offset: streetWebgpuVertexLayout.pointOffsetBytes,
                },
                {
                  shaderLocation: 1,
                  format: "float32x2",
                  offset: streetWebgpuVertexLayout.uvOffsetBytes,
                },
                {
                  shaderLocation: 2,
                  format: "snorm16x4",
                  offset: streetWebgpuVertexLayout.normalOffsetBytes,
                },
                {
                  shaderLocation: 3,
                  format: "unorm8x4",
                  offset: streetWebgpuVertexLayout.tintOffsetBytes,
                },
              ],
            },
            ...(layered
              ? [
                  {
                    arrayStride: compactDecal
                      ? streetWebgpuDecalVertexLayout.strideBytes
                      : streetWebgpuRoadVertexLayout.strideBytes,
                    attributes: compactDecal
                      ? decalAttributes
                      : [
                          {
                            shaderLocation: 4,
                            format: "float32x2" as const,
                            offset: streetWebgpuRoadVertexLayout.secondaryUvOffsetBytes,
                          },
                          {
                            shaderLocation: 5,
                            format: "float32x2" as const,
                            offset: streetWebgpuRoadVertexLayout.thirdUvOffsetBytes,
                          },
                          {
                            shaderLocation: 6,
                            format: "unorm8x4" as const,
                            offset: streetWebgpuRoadVertexLayout.weightsOffsetBytes,
                          },
                          {
                            shaderLocation: 7,
                            format: "snorm16x4" as const,
                            offset: streetWebgpuRoadVertexLayout.tangentOffsetBytes,
                          },
                          {
                            shaderLocation: 8,
                            format: "snorm16x4" as const,
                            offset: streetWebgpuRoadVertexLayout.secondaryTangentOffsetBytes,
                          },
                          {
                            shaderLocation: 9,
                            format: "unorm8x4" as const,
                            offset: streetWebgpuRoadVertexLayout.decalBlendOffsetBytes,
                          },
                        ],
                  },
                ]
              : []),
            ...(poseLayout ? [poseLayout] : []),
            ...(hasPropNormal ? [propTangentBuffer] : []),
            ...(hasPackedTint ? [packedTintVertexBuffer] : []),
          ],
        },
        fragment: {
          module,
          entryPoint: layered
            ? (
                {
                  terrain: "fragmentTerrain",
                  road: "fragmentRoad",
                  static: "fragmentStaticLayers",
                  decal: "fragmentLayeredDecal",
                  compactDecal: "fragmentLayeredDecal",
                  room: "fragmentRoom",
                } as const
              )[layered]
            : state.overviewCoverage
              ? "fragmentOverview"
              : state.topology === "line-list"
                ? "fragmentNavigation"
                : hasPalette
                  ? hasPropNormal
                    ? "fragmentInstancePaletteNormal"
                    : "fragmentInstancePalette"
                  : hasMaskedPalette
                    ? hasPropNormal
                      ? "fragmentMaskedPaletteNormal"
                      : "fragmentMaskedPalette"
                    : hasPropNormal
                      ? "fragmentPropNormal"
                      : "fragmentMain",
          targets: [{ format, blend: state.blend ? decalBlend : undefined }],
          constants: {
            alphaCutout: Number(cutout),
            groundSurface: Number(Boolean(state.groundSurface)),
            alphaBlend: Number(Boolean(state.blend)),
            fullDecalTint: Number(Boolean(state.tint)),
            ...(hasPackedTint ? { packedVegetationTint: 1 } : undefined),
            ...((layered === "decal" || compactDecal) && state.frontOnlyDecal
              ? { frontOnlyDecal: 1 }
              : undefined),
          },
        },
        primitive: {
          topology: state.topology ?? "triangle-list",
          cullMode: singleSided ? "back" : "none",
        },
        depthStencil: {
          format: streetWebgpuDepthFormat,
          depthWriteEnabled: !state.blend,
          depthCompare: streetWebgpuDepthCompare,
          // Negated: with reversed depth a positive bias moves toward the eye.
          // Skylines take their constant offset in the vertex shader instead.
          depthBias:
            -streetWebgpuDepthBiasUnits * (state.blend ? streetDecalDepthBias.constant : 0),
          depthBiasSlopeScale: -(state.blend
            ? streetDecalDepthBias.slope
            : offsetSkyline
              ? streetSkylineDepthBias.slope
              : 0),
          stencilFront: stencilFace,
          stencilBack: stencilFace,
          stencilReadMask: state.readMask ?? 0,
          stencilWriteMask: state.writeMask,
        },
      };
    };
    const descriptors = new WeakMap<GPURenderPipeline, GPURenderPipelineDescriptor>();
    const streamed = new StreetPipelineVariants(device, descriptors, onError);
    streamed.onReady = onPipelineReady;
    let overviewBatchPipeline: StreetWebgpuPreview["overviewBatchPipeline"];
    if (rendererReview.terrainFillBatch) {
      onStartup?.({ label: "Compiling distant terrain shaders" });
      const coverageLayout = device.createBindGroupLayout({
        entries: [
          {
            binding: overviewBatch.coverageBinding,
            visibility: GPUShaderStage.FRAGMENT,
            buffer: { type: "read-only-storage" },
          },
        ],
      });
      const coveragePipelineLayout = device.createPipelineLayout({
        bindGroupLayouts: shadows
          ? [cameraLayout, textureLayout, coverageLayout, shadows.samplingLayout]
          : [cameraLayout, textureLayout, coverageLayout],
      });
      const coverageModule = device.createShaderModule({
        label: "Explore overview terrain batch",
        code:
          opaqueCode +
          `
            struct OverviewTile {
              origin: vec2<f32>,
              mask: u32,
              padding: u32,
            }
            @group(${overviewBatch.coverageGroup}) @binding(${overviewBatch.coverageBinding})
            var<storage, read> overviewTiles: array<OverviewTile>;

            @vertex fn vertexOverviewBatch(
              @location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
              @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>,
              @location(${overviewBatch.tileLocation}) tile: u32,
            ) -> Vertex {
              var v = buildVertex(point, uv, normal, tint, 0u);
              v.flags = tile;
              return v;
            }

            @fragment fn fragmentOverviewBatch(v: Vertex) -> @location(0) vec4<f32> {
              let tile = overviewTiles[v.flags];
              if (coveredOverviewCell(v.world.xy, tile.origin, tile.mask)) { discard; }
              return shadeSurface(v, vec4(1.0), false, false, vec3(0.0), false);
            }`,
      });
      const base = pipelineDescriptor(surfacesByKind.overview, true, false);
      const descriptor: GPURenderPipelineDescriptor = {
        ...base,
        layout: coveragePipelineLayout,
        vertex: {
          ...base.vertex,
          module: coverageModule,
          entryPoint: "vertexOverviewBatch",
          buffers: [
            ...(base.vertex.buffers ?? []),
            {
              arrayStride: overviewBatch.vertexStrideBytes,
              attributes: [
                { shaderLocation: overviewBatch.tileLocation, format: "uint32", offset: 0 },
              ],
            },
          ],
        },
        fragment: {
          ...base.fragment!,
          module: coverageModule,
          entryPoint: "fragmentOverviewBatch",
        },
      };
      const pipeline = await compilePipeline(descriptor).catch(() => undefined);
      if (pipeline) {
        descriptors.set(pipeline, descriptor);
        overviewBatchPipeline = { layout: coverageLayout, pipeline };
      }
    }
    let terrainTablePipeline: StreetWebgpuPreview["terrainTablePipeline"];
    if (rendererReview.layeredTerrainTable) {
      onStartup?.({ label: "Compiling terrain shaders", detail: "Blending ground textures" });
      device.pushErrorScope("validation");
      const arrayBindings = terrainTableArrayBindings(
        device.limits.maxSampledTexturesPerShaderStage - otherTerrainTextures,
      );
      const array = { sampleType: "float", viewDimension: "2d-array" } as const;
      const tableLayout = device.createBindGroupLayout({
        entries: [
          {
            binding: terrainTable.tableBinding,
            visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
            buffer: { type: "read-only-storage" },
          },
          ...arrayBindings.map((binding) => ({
            binding,
            visibility: GPUShaderStage.FRAGMENT,
            texture: array,
          })),
          ...[streetWebgpuRoadTintSamplerBinding, streetWebgpuRoadSurfaceSamplerBinding].map(
            (binding) => ({
              binding,
              visibility: GPUShaderStage.FRAGMENT,
              sampler: { type: "filtering" as const },
            }),
          ),
        ],
      });
      const layout = device.createPipelineLayout({
        bindGroupLayouts: shadows
          ? [cameraLayout, textureLayout, tableLayout, shadows.samplingLayout]
          : [cameraLayout, textureLayout, tableLayout],
      });
      const tableModule = device.createShaderModule({
        label: "Explore layered terrain table",
        code:
          "diagnostic(off, derivative_uniformity);\n" +
          opaqueCode +
          streetWebgpuTerrainTableShader(arrayBindings),
      });
      const variants = await Promise.all(
        [false, true].map(async (singleSided) => {
          const base = pipelineDescriptor(surfacesByKind.terrain, singleSided, false, "terrain");
          const descriptor: GPURenderPipelineDescriptor = {
            ...base,
            layout,
            vertex: {
              ...base.vertex,
              module: tableModule,
              entryPoint: "vertexTerrainTable",
              buffers: [
                ...(base.vertex.buffers ?? []),
                {
                  arrayStride: terrainTable.metadataStrideBytes,
                  attributes: [
                    {
                      shaderLocation: terrainTable.metadataLocation,
                      format: "uint32x2",
                      offset: 0,
                    },
                  ],
                },
              ],
            },
            fragment: {
              ...base.fragment!,
              module: tableModule,
              entryPoint: "fragmentTerrainTable",
              constants: {
                ...base.fragment!.constants,
                terrainTableCullBackFaces: Number(!singleSided),
              },
            },
          };
          const pipeline = await compilePipeline(descriptor).catch(() => undefined);
          if (pipeline) descriptors.set(pipeline, descriptor);
          return pipeline;
        }),
      );
      const error = await device.popErrorScope();
      if (!error && variants.every((pipeline) => pipeline !== undefined))
        terrainTablePipeline = { layout: tableLayout, variants, arrayBindings };
      else
        console.warn(
          "Explore terrain table unavailable",
          error,
          (await tableModule.getCompilationInfo()).messages.map((message) => message.message),
        );
    }
    const arrayLayout = device.createBindGroupLayout({
      entries: [terrainBatchLayout.primaryBinding, terrainBatchLayout.secondaryBinding].map(
        (binding) => ({
          binding,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { viewDimension: "2d-array" },
        }),
      ),
    });
    const arrayPipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: shadows
        ? [cameraLayout, textureLayout, arrayLayout, shadows.samplingLayout]
        : [cameraLayout, textureLayout, arrayLayout],
    });
    const makeCellVariants = (
      surface: OrderedMeshSurface,
      layout: GPUPipelineLayout,
      cellModule = module,
      fragmentEntry = "fragmentTerrainCells",
    ) =>
      Promise.all(
        (surface === "object" ? [false, true] : [false]).flatMap((cutout) =>
          [false, true].map(async (singleSided) => {
            const base = pipelineDescriptor(surfacesByKind[surface], singleSided, cutout);
            const descriptor: GPURenderPipelineDescriptor = {
              ...base,
              label: `Explore ${surface} batch`,
              layout,
              vertex: {
                ...base.vertex,
                module: cellModule,
                entryPoint: "vertexTerrainCells",
                buffers: [
                  ...Array.from(base.vertex.buffers ?? []),
                  {
                    arrayStride: terrainBatchLayout.materialStrideBytes,
                    attributes: [
                      {
                        shaderLocation: terrainBatchLayout.materialLocation,
                        format: "uint32x2",
                        offset: 0,
                      },
                    ],
                  },
                ],
              },
              fragment: {
                ...base.fragment!,
                module: cellModule,
                entryPoint: fragmentEntry,
              },
            };
            const pipeline = await compilePipeline(descriptor);
            descriptors.set(pipeline, descriptor);
            return pipeline;
          }),
        ),
      );
    onStartup?.({ label: "Compiling terrain shaders", detail: "Preparing terrain tiles" });
    const terrainCellVariants = await makeCellVariants("terrain", arrayPipelineLayout);
    let orderedSurfacePipelines: StreetWebgpuPreview["orderedSurfacePipelines"];
    if (
      rendererReview.orderedMeshBatch ||
      rendererReview.terrainDecalBatch ||
      rendererReview.terrainOpaqueBatch
    ) {
      onStartup?.({ label: "Compiling surface shaders" });
      device.pushErrorScope("validation");
      const bindings = Array.from({ length: orderedMesh.textureBanks }, (_, i) => i);
      const layout = device.createBindGroupLayout({
        entries: bindings.map((binding) => ({
          binding,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { viewDimension: "2d-array" },
        })),
      });
      const pipelineLayout = device.createPipelineLayout({
        bindGroupLayouts: shadows
          ? [cameraLayout, textureLayout, layout, shadows.samplingLayout]
          : [cameraLayout, textureLayout, layout],
      });
      const meshModule = device.createShaderModule({
        label: "Explore ordered opaque meshes",
        code:
          "diagnostic(off, derivative_uniformity);\n" +
          opaqueCode +
          `
${bindings
  .slice(2)
  .map(
    (binding) =>
      `@group(${terrainBatchLayout.bindGroup}) @binding(${binding}) var cellArray${binding}: texture_2d_array<f32>;`,
  )
  .join("\n")}
@fragment fn fragmentOrderedMesh(v: Vertex) -> @location(0) vec4f {
  let layer = i32(v.flags >> ${terrainBatchLayout.layerShift}u);
  var color = vec4f(0.0);
  switch (v.flags >> ${orderedMesh.bankShift}u) & ${orderedMesh.bankMask}u {
    ${bindings.map((binding) => `case ${binding}u: { color = textureSample(cellArray${binding}, baseSampler, v.uv, layer); }`).join("\n")}
    default: {}
  }
  return shadeOrdinarySurface(v, color);
}`,
      });
      const surfaces: OrderedMeshSurface[] = [];
      if (rendererReview.orderedMeshBatch) surfaces.push("object");
      if (rendererReview.terrainOpaqueBatch) surfaces.push("terrain");
      if (rendererReview.terrainDecalBatch) surfaces.push("groundDecal", "groundPaletteDecal");
      const pipelines = await Promise.all(
        surfaces.map(async (surface) => {
          const variants = await makeCellVariants(
            surface,
            pipelineLayout,
            meshModule,
            "fragmentOrderedMesh",
          );
          return [surface, { layout, variants }] as const;
        }),
      ).catch(() => undefined);
      const error = await device.popErrorScope();
      if (!error && pipelines) orderedSurfacePipelines = new Map(pipelines);
      else console.warn("Explore ordered surface batches unavailable", error);
    }
    onStartup?.({ label: "Compiling terrain shaders", detail: "Combining roads and terrain" });
    device.pushErrorScope("validation");
    const unifiedLayout = device.createBindGroupLayout({
      entries: [
        ...[terrainBatchLayout.primaryBinding, terrainBatchLayout.secondaryBinding].map(
          (binding) => ({
            binding,
            visibility: GPUShaderStage.FRAGMENT,
            texture: { viewDimension: "2d-array" as const },
          }),
        ),
        {
          binding: unifiedTerrain.tableBinding,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: { type: "read-only-storage" },
        },
        {
          binding: unifiedTerrain.samplerBinding,
          visibility: GPUShaderStage.FRAGMENT,
          sampler: { type: "filtering" },
        },
        ...Array.from({ length: unifiedTerrain.textureSlots }, (_, i) => ({
          binding: unifiedTerrain.textureBindingStart + i,
          visibility: GPUShaderStage.FRAGMENT,
          texture: {},
        })),
      ],
    });
    const unifiedPipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: shadows
        ? [cameraLayout, textureLayout, unifiedLayout, shadows.samplingLayout]
        : [cameraLayout, textureLayout, unifiedLayout],
    });
    const unifiedModule = device.createShaderModule({
      label: "Explore unified terrain",
      // The row ID is flat per triangle and the texture accesses use the
      // original implicit gradients. Only this pipeline uses the row switch.
      code:
        "diagnostic(off, derivative_uniformity);\n" +
        opaqueCode +
        streetWebgpuRoadBatchShader +
        `
@vertex fn vertexUnifiedTerrain(@location(0) point: vec4f, @location(1) uv: vec2f,
    @location(2) normal: vec4f, @location(3) tint: vec4f,
    @location(${terrainBatchLayout.materialLocation}) indices: vec2u,
    @location(${unifiedTerrain.secondaryUvLocation}) secondary: vec2f,
    @location(${unifiedTerrain.thirdUvLocation}) third: vec2f,
    @location(${unifiedTerrain.weightsLocation}) weights: vec4f) -> Vertex {
  var v = buildVertex(point, uv, normal, tint, indices.x);
  v.flags |= indices.y;
  if ((indices.y >> ${unifiedTerrain.materialShift}u) != 0u) {
    v.uv = uv;
    v.layerUvs = vec4f(secondary, third);
    v.roadWeights = weights;
  }
  return v;
}
@fragment fn fragmentUnifiedTerrain(v: Vertex) -> @location(0) vec4f {
  let row = v.flags >> ${unifiedTerrain.materialShift}u;
  if (row == 0u) {
    return shadeTerrainCell(v);
  }
  let material = roadBatchRows[row - 1u];
  return shadeProjectedRoadBatch(v, material.material, material.slots);
}
`,
    });
    const unifiedVariants = await Promise.all(
      terrainCellVariants.map(async (pipeline) => {
        const base = descriptors.get(pipeline)!;
        const descriptor: GPURenderPipelineDescriptor = {
          ...base,
          label: "Explore unified terrain",
          layout: unifiedPipelineLayout,
          vertex: {
            ...base.vertex,
            module: unifiedModule,
            entryPoint: "vertexUnifiedTerrain",
            buffers: [
              Array.from(base.vertex.buffers ?? [])[0],
              {
                arrayStride: unifiedTerrain.vertexStrideBytes,
                attributes: [
                  {
                    shaderLocation: terrainBatchLayout.materialLocation,
                    format: "uint32x2",
                    offset: 0,
                  },
                  {
                    shaderLocation: unifiedTerrain.secondaryUvLocation,
                    format: "float32x2",
                    offset: unifiedTerrain.secondaryUvOffsetBytes,
                  },
                  {
                    shaderLocation: unifiedTerrain.thirdUvLocation,
                    format: "float32x2",
                    offset: unifiedTerrain.thirdUvOffsetBytes,
                  },
                  {
                    shaderLocation: unifiedTerrain.weightsLocation,
                    format: "unorm8x4",
                    offset: unifiedTerrain.weightsOffsetBytes,
                  },
                ],
              },
            ],
          },
          fragment: {
            ...base.fragment!,
            module: unifiedModule,
            entryPoint: "fragmentUnifiedTerrain",
          },
        };
        const variant = await compilePipeline(descriptor);
        descriptors.set(variant, descriptor);
        return variant;
      }),
    ).catch(() => undefined);
    const unifiedValidation = await device.popErrorScope();
    const bridgeCoverageVariants = new WeakMap<
      GPURenderPipeline,
      Map<number, StreetPipelineResolver>
    >();
    const bridgeCoveragePipeline = (base: GPURenderPipeline, mask: number) => {
      let variants = bridgeCoverageVariants.get(base);
      if (!variants) bridgeCoverageVariants.set(base, (variants = new Map()));
      let variant = variants.get(mask);
      if (!variant) {
        const original = descriptors.get(base)!;
        const depthStencil = original.depthStencil!;
        const descriptor = {
          ...original,
          depthStencil: {
            ...depthStencil,
            stencilWriteMask: (depthStencil.stencilWriteMask ?? 0) | mask,
          },
        };
        variant = streamed.create(descriptor);
        variants.set(mask, variant);
      }
      return variant();
    };
    const foliageVariants = new WeakMap<
      GPURenderPipeline,
      Map<FoliageEdgePass, StreetPipelineResolver>
    >();
    const foliageEdgePipeline: FoliageEdgePipeline = (base, foliageEdgePass) => {
      let variants = foliageVariants.get(base);
      if (!variants) {
        variants = new Map();
        foliageVariants.set(base, variants);
      }
      const resident = variants.get(foliageEdgePass);
      if (resident) return resident();
      const descriptor = descriptors.get(base)!;
      const fragment = descriptor.fragment!;
      const edge = foliageEdgePass === streetWebgpuFoliageEdgePass.edge;
      const historyDepth = foliageEdgePass === streetWebgpuFoliageEdgePass.historyDepth;
      const variantDescriptor: GPURenderPipelineDescriptor = {
        ...descriptor,
        fragment: {
          ...fragment,
          constants: { ...fragment.constants, foliageEdgePass },
          targets: edge
            ? Array.from(fragment.targets, (target) => target && { ...target, blend: decalBlend })
            : historyDepth
              ? Array.from(fragment.targets, (target) => target && { ...target, writeMask: 0 })
              : fragment.targets,
        },
        depthStencil: historyDepth
          ? { ...descriptor.depthStencil!, depthWriteEnabled: true, stencilWriteMask: 0 }
          : edge
            ? { ...descriptor.depthStencil!, depthWriteEnabled: false, stencilWriteMask: 0 }
            : descriptor.depthStencil,
      };
      const variant = streamed.create(variantDescriptor);
      variants.set(foliageEdgePass, variant);
      return variant();
    };
    const portalVariants = new WeakMap<GPURenderPipeline, StreetPipelineResolver>();
    const portalPipeline = (base: GPURenderPipeline) => {
      let variant = portalVariants.get(base);
      if (!variant) {
        const descriptor = descriptors.get(base)!,
          fragment = descriptor.fragment!;
        variant = streamed.create({
          ...descriptor,
          fragment: {
            ...fragment,
            constants: { ...fragment.constants, interiorPortalEnabled: 1 },
          },
        });
        portalVariants.set(base, variant);
      }
      return variant();
    };
    const compileSurface = async (descriptor: GPURenderPipelineDescriptor) => {
      const result = await compilePipeline(descriptor);
      descriptors.set(result, descriptor);
      return result;
    };
    // The stencil reference is set per draw, outside the pipeline.
    const surfacePipelineKey = (
      state: Omit<SurfaceState, "reference">,
      singleSided: boolean,
      cutout: boolean,
      layered?: LayeredPipeline,
      prop?: PropVertexMode,
    ) => JSON.stringify([state, singleSided, cutout, layered, prop]);
    const surfacePipelines = new Map<string, Promise<GPURenderPipeline>>();
    const pipeline = (
      surface: StreetWebgpuSurface,
      singleSided: boolean,
      cutout: boolean,
      layered?: LayeredPipeline,
      prop?: PropVertexMode,
    ) => {
      const { reference: _, ...state } = surfacesByKind[surface];
      const key = surfacePipelineKey(state, singleSided, cutout, layered, prop);
      let compiled = surfacePipelines.get(key);
      if (!compiled) {
        compiled = compileSurface(pipelineDescriptor(state, singleSided, cutout, layered, prop));
        surfacePipelines.set(key, compiled);
      }
      return compiled;
    };
    const deferredPipelines = new Map<string, StreetPipelineResolver>();
    const deferredVariants = (
      surface: StreetWebgpuSurface,
      withCutout: boolean,
      layered?: LayeredPipeline,
      prop?: PropVertexMode,
    ) => {
      const { reference: _, ...state } = surfacesByKind[surface];
      const variant = (singleSided: boolean, cutout: boolean) => {
        const key = surfacePipelineKey(state, singleSided, cutout, layered, prop);
        let resolve = deferredPipelines.get(key);
        if (!resolve) {
          const descriptor = pipelineDescriptor(state, singleSided, cutout, layered, prop);
          resolve = streamed.create(descriptor);
          deferredPipelines.set(key, resolve);
        }
        return resolve;
      };
      const variants = [variant(false, false), variant(true, false)];
      if (withCutout) variants.push(variant(false, true), variant(true, true));
      return variants;
    };
    const describeSkyline = (...[state, singleSided, cutout]: Parameters<SkylinePipeline>) => {
      const descriptor = pipelineDescriptor(
        state,
        singleSided,
        cutout,
        undefined,
        undefined,
        state.offset,
      );
      if (state.offset)
        descriptor.vertex = {
          ...descriptor.vertex,
          constants: {
            ...descriptor.vertex.constants,
            skylineDepthOffset: streetWebgpuSkylineDepthOffset,
          },
        };
      return descriptor;
    };
    const mipModule = device.createShaderModule({
      label: "Explore RGBA mip generation",
      code: mipShader,
    });
    const scene = streetWebgpuStartupBatch("Preparing scene shader groups", onStartup);
    const surfaces = Object.keys(surfacesByKind) as StreetWebgpuSurface[];
    const surfacePromises = surfaces.map(async (surface) => {
      // Interactive views can draw the base surface while a decal, overlay
      // or unusual combination of layer and receiver finishes compiling.
      const primary =
        surface === "object" ||
        surface === "road" ||
        surface === "terrain" ||
        surface === "terrainFallback" ||
        surface === "fill";
      if (surface === "overview" || (onPipelineReady && !primary))
        return [surface, deferredVariants(surface, false)] as const;
      const variants = [pipeline(surface, false, false), pipeline(surface, true, false)];
      if (surface === "object" || surface === "road")
        variants.push(pipeline(surface, false, true), pipeline(surface, true, true));
      return [surface, await Promise.all(variants)] as const;
    });
    const roadSurfaces = ["terrain", "terrainFallback", "road"] as const;
    const mipFormats = [
      "rgba8unorm",
      "rgba8unorm-srgb",
      "rg8unorm",
      "rg16float",
      ...(shadows ? ["r8unorm" as const] : []),
    ] as const;
    const layeredPipelines = (kinds: readonly StreetWebgpuSurface[], mode: LayeredPipeline) =>
      Promise.all(
        kinds.map(async (surface): Promise<readonly [StreetWebgpuSurface, SurfacePipeline[]]> => {
          const primary =
            (mode === "terrain" && (surface === "terrain" || surface === "terrainFallback")) ||
            (mode === "road" && surface === "road") ||
            (mode === "static" && surface === "object");
          if (onPipelineReady && !primary) return [surface, deferredVariants(surface, false, mode)];
          return [
            surface,
            await Promise.all([
              pipeline(surface, false, false, mode),
              pipeline(surface, true, false, mode),
            ]),
          ];
        }),
      );
    // These variants depend on streamed material or placement data. Resolve
    // the exact descriptor on the first draw that selects it.
    const props = (
      [
        "rigid",
        "normal",
        "rigidNormal",
        "rigidPalette",
        "rigidPaletteNormal",
        "maskedPalette",
        "maskedPaletteNormal",
        "rigidMaskedPalette",
        "rigidMaskedPaletteNormal",
        "affine",
        "affineNormal",
        "packedTint",
        "packedTintNormal",
      ] as const
    ).map((mode) => [mode, deferredVariants("object", true, undefined, mode)] as const);
    const rigidDecals = (["decal", "frontDecal", "paletteDecal", "frontPaletteDecal"] as const).map(
      (surface) => [surface, deferredVariants(surface, false, undefined, "rigid")] as const,
    );
    const placedDecals = ["decal", "frontDecal"] as const;
    const placedLayeredDecals = (["rigid", "affine"] as const).map(
      (mode) =>
        [
          mode,
          new Map(
            placedDecals.map(
              (surface) =>
                [surface, deferredVariants(surface, false, "compactDecal", mode)] as const,
            ),
          ),
        ] as const,
    );
    const roomEntries = ([...roadSurfaces, "object"] as const).map(
      (surface) => [surface, deferredVariants(surface, false, "room")] as const,
    );
    const canopyDescriptor = (remap: boolean): GPURenderPipelineDescriptor => ({
      label: "Explore canopy view reprojection",
      layout: canopyPipelineLayout(remap ? canopyRemapLayout! : canopyLayout),
      vertex: {
        module: canopyModule,
        entryPoint: remap ? "vertexCanopyRemap" : "vertexCanopy",
        buffers: [
          {
            arrayStride: streetWebgpuVertexLayout.strideBytes,
            attributes: [
              {
                shaderLocation: 0,
                format: "float32x4",
                offset: streetWebgpuVertexLayout.pointOffsetBytes,
              },
              {
                shaderLocation: 1,
                format: "float32x2",
                offset: streetWebgpuVertexLayout.uvOffsetBytes,
              },
            ],
          },
          remap
            ? {
                arrayStride: Uint32Array.BYTES_PER_ELEMENT,
                stepMode: "instance",
                attributes: [{ shaderLocation: 4, format: "uint32", offset: 0 }],
              }
            : {
                ...streetWebgpuAffineVertexBuffer,
                attributes: [
                  ...streetWebgpuAffineVertexBuffer.attributes,
                  {
                    shaderLocation: 9,
                    format: "float32x4",
                    offset: streetAffineInstanceLayout.extrasOffsetBytes,
                  },
                ],
              },
          streetWebgpuCanopyShapeBuffer,
        ],
      },
      fragment: { module: canopyModule, entryPoint: "fragmentCanopy", targets: [{ format }] },
      primitive: { topology: "triangle-list" },
      depthStencil: {
        format: streetWebgpuDepthFormat,
        depthCompare: streetWebgpuDepthCompare,
        depthWriteEnabled: true,
        stencilWriteMask: 0,
      },
    });
    const [
      entries,
      roadEntries,
      terrainEntries,
      staticEntries,
      decalEntries,
      compactDecalEntries,
      mipEntries,
      water,
      waterReflection,
      canopyPipeline,
      canopyRemapPipeline,
      canopyCullPipeline,
      plantLevelPipeline,
      contactShadows,
      foliageRays,
      compactMip,
      blockUntile,
      vertexPacker,
      antialiasingPass,
      opaqueOcclusion,
      skylinePipeline,
    ] = await scene.all([
      scene.track("surfaces", Promise.all(surfacePromises)),
      scene.track("roads", layeredPipelines([...roadSurfaces, "object"], "road")),
      scene.track("terrain", layeredPipelines([...roadSurfaces, "object"], "terrain")),
      scene.track("structures", layeredPipelines([...roadSurfaces, "object"], "static")),
      scene.track("decals", layeredPipelines(["groundDecal", "decal", "frontDecal"], "decal")),
      scene.track("decals", layeredPipelines(["decal", "frontDecal"], "compactDecal")),
      scene.track(
        "textures",
        Promise.all(
          mipFormats.map(
            async (format) =>
              [
                format,
                await compilePipeline({
                  layout: "auto",
                  vertex: { module: mipModule, entryPoint: "vertexMain" },
                  fragment: {
                    module: mipModule,
                    entryPoint: "fragmentMain",
                    targets: [{ format }],
                  },
                }),
              ] as const,
          ),
        ),
      ),
      scene.track(
        "water",
        (async () => {
          const coverage = rendererReview.waterHeightCoverage;
          const shadowsInLayout = shadows
            ? streetWebgpuShadowMapTextureCount +
              Number(localShadows) +
              Number(overheadOcclusion) +
              Number(supportsTerrainLipShadows)
            : 0;
          const { smooth, additional } = streetWaterRoughness.textureSlots;
          const required = smooth + additional + Number(coverage) + shadowsInLayout;
          const moments =
            device.limits.maxSampledTexturesPerShaderStage >= required
              ? await StreetWebgpuWaterMoments.create(device).catch(() => undefined)
              : undefined;
          return StreetWebgpuWater.create(
            device,
            format,
            device.createShaderModule({
              label: "Explore water",
              code: waterShader(receiveShadows, localShadows, Boolean(moments)),
            }),
            cameraLayout,
            shadows?.samplingLayout,
            coverage,
            moments,
            compilePipeline,
          );
        })(),
      ),
      scene.track(
        "reflections",
        StreetWebgpuWaterReflection.create(
          device,
          device.createShaderModule({
            label: "Explore reflection",
            code: frameShader + colorShader + atmosphereShader + streetWebgpuReflectionShader,
          }),
          cameraLayout,
          textureLayout,
        ),
      ),
      scene.track("trees", compileSurface(canopyDescriptor(false))),
      canopyRemapLayout
        ? scene.track(
            "trees",
            compileSurface(canopyDescriptor(true)).catch(() => undefined),
          )
        : undefined,
      canopyRemapLayout && cullCanopies
        ? scene.track(
            "trees",
            createCanopyCullingPipeline(device).catch(() => undefined),
          )
        : undefined,
      cullCanopies
        ? scene.track(
            "plant levels",
            createPlantLevelPipeline(device).catch(() => undefined),
          )
        : undefined,
      scene.track("contact shadows", StreetWebgpuContactShadows.create(device, format)),
      // The existing URL AO diagnostic takes precedence over the quality preference.
      !rendererReview.ambientOcclusion
        ? scene.track("foliage", StreetWebgpuFoliageRays.create(device, format))
        : undefined,
      scene.track("textures", StreetWebgpuCompactMip.create(device)),
      scene.track("textures", StreetWebgpuBlockUntile.create(device)),
      scene.track("geometry", StreetWebgpuVertexPacker.create(device)),
      scene.track("antialiasing", StreetWebgpuAntialiasingPass.create(device, format)),
      scene.track("depth", StreetWebgpuOcclusion.create(device)),
      scene.track(
        "skyline",
        prepareSkylineVariants(
          streamed,
          describeSkyline,
          onPipelineReady ? compileSurface : undefined,
        ),
      ),
    ]);
    const pipelines = new Map<StreetWebgpuSurface, SurfacePipeline[]>(entries);
    const propPipelines = new Map<PropVertexMode, SurfacePipeline[]>([
      ["ordinary", pipelines.get("object")!],
      ...props,
    ]);
    const mipSampler = device.createSampler({ minFilter: "linear", magFilter: "linear" });
    context.configure({
      device,
      format,
      alphaMode: "opaque",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    const repeatSampler = {
      addressModeU: "repeat",
      addressModeV: "repeat",
      magFilter: "linear",
      minFilter: "linear",
      mipmapFilter: "linear",
    } as const;
    const sampler = device.createSampler(repeatSampler);
    let bindless: BindlessOpaque | undefined;
    if (useBindless) {
      onStartup?.({ label: "Compiling shared texture shaders" });
      let table: StreetGpuResourceTable | undefined;
      device.pushErrorScope("validation");
      try {
        table = createStreetGpuResourceTable(device);
        if (!table) throw Error("The WebGPU texture table is unavailable.");
        const bindlessModule = device.createShaderModule({
          label: "Explore bindless opaque",
          code: shader(
            receiveShadows,
            true,
            !!foliageCoverage,
            localShadows,
            !!directionalAmbient,
            overheadOcclusion,
            localShadows,
            supportsDirectFoliageRays,
            supportsTerrainLipShadows,
          ),
        });
        const bindlessLayoutDescriptor = {
          bindGroupLayouts: shadows ? [cameraLayout, shadows.samplingLayout] : [cameraLayout],
          usesResourceTable: true,
        };
        const bindlessLayout = device.createPipelineLayout(bindlessLayoutDescriptor);
        const compile = (singleSided: boolean) => {
          const descriptor = pipelineDescriptor(surfacesByKind.object, singleSided, false);
          return compilePipeline({
            ...descriptor,
            label: "Explore bindless opaque",
            layout: bindlessLayout,
            vertex: { ...descriptor.vertex, module: bindlessModule },
            fragment: { ...descriptor.fragment!, module: bindlessModule },
          });
        };
        const pipelines = await Promise.all([compile(false), compile(true)]);
        bindless = { pipelines, textures: new StreetWebgpuTextureTable(table, sampler) };
      } catch (error) {
        table?.destroy();
        await device.popErrorScope();
        throw error;
      }
      const problem = await device.popErrorScope();
      if (problem) {
        table.destroy();
        throw Error(problem.message);
      }
    }
    const roadSurfaceSampler = rendererReview.roadTrilinear
      ? sampler
      : device.createSampler({
          ...repeatSampler,
          label: "Explore tiled road surface",
          maxAnisotropy: streetWebgpuRoadSurfaceAnisotropy,
        });
    const vegetationColorSampler = device.createSampler({
      ...repeatSampler,
      label: "Explore mesh vegetation color",
      maxAnisotropy: streetWebgpuVegetationColorAnisotropy,
    });
    const clampSampler = device.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      mipmapFilter: "linear",
    });
    const texture = device.createTexture({
      size: [1, 1],
      format: "rgba8unorm",
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING,
    });
    const hasDiffuse = device.createBuffer({
      size: streetWebgpuSurfaceMaterialBytes,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const redShadowMask = shadows
      ? device.createBuffer({
          size: streetWebgpuSurfaceMaterialBytes,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        })
      : undefined;
    const noDiffuse = device.createBuffer({
      size: streetWebgpuSurfaceMaterialBytes,
      usage: GPUBufferUsage.UNIFORM,
    });
    device.queue.writeBuffer(hasDiffuse, 0, new Uint32Array([1]));
    if (redShadowMask)
      device.queue.writeBuffer(redShadowMask, 0, new Uint32Array([streetWebgpuRedShadowMaskFlag]));
    const view = texture.createView();
    const fallback = {
      texture,
      view,
      bytes: 4,
      frame: 0,
      group: device.createBindGroup({
        layout: textureLayout,
        entries: [
          { binding: 0, resource: view },
          { binding: 1, resource: sampler },
          { binding: 2, resource: { buffer: noDiffuse } },
        ],
      }),
    };
    const constructorArgs = [
      canvas,
      context,
      device,
      camera,
      cameraLayout,
      foliageCoverage,
      directionalAmbient,
      textureLayout,
      propTextureLayout,
      propPaletteLayout,
      maskedPaletteLayout,
      sampler,
      clampSampler,
      roadSurfaceSampler,
      vegetationColorSampler,
      hasDiffuse,
      redShadowMask,
      pipelines,
      bindless,
      skylinePipeline,
      bridgeCoveragePipeline,
      propPipelines,
      foliageEdgePipeline,
      new Map(rigidDecals),
      new Map(roadEntries),
      new Map(terrainEntries),
      new Map(staticEntries),
      new Map(decalEntries),
      new Map(compactDecalEntries),
      new Map(placedLayeredDecals),
      roadLayout,
      supportsTerrainSurfaceNormal,
      new Map(roomEntries),
      roomLayout,
      new Map(mipEntries),
      mipSampler,
      compactMip,
      blockUntile,
      vertexPacker,
      fallback,
      texture.createView({ dimension: "2d-array" }),
      canopyPipeline,
      canopyLayout,
      canopyRemapLayout &&
      canopyRemapPipeline &&
      (canopyCullPipeline || rendererReview.canopyInstanceRemap)
        ? { layout: canopyRemapLayout, pipeline: canopyRemapPipeline, cull: canopyCullPipeline }
        : undefined,
      shadows,
      supportsLocalShadowDetail,
      supportsOverheadOcclusion,
      supportsDirectFoliageRays,
      motionField,
      terrainNoise,
      sky,
      water,
      waterReflection,
      contactShadows,
      foliageRays,
      portalPipeline,
      residency,
      onError,
      plantLevelPipeline,
    ] as const;
    return {
      constructorArgs,
      streamed,
      antialiasingPass,
      opaqueOcclusion,
      descriptors,
      terrainTablePipeline,
      overviewBatchPipeline,
      terrainCellBatchPipeline: { layout: arrayLayout, variants: terrainCellVariants },
      orderedSurfacePipelines,
      unifiedTerrainPipeline:
        unifiedVariants && !unifiedValidation
          ? { layout: unifiedLayout, variants: unifiedVariants }
          : undefined,
      fail,
    };
  } catch (error) {
    return fail(error);
  }

  async function fail(error: unknown): Promise<never> {
    const compilation = await opaqueModule?.getCompilationInfo().catch(() => undefined);
    const problem = compilation?.messages.find((message) => message.type === "error");
    device.destroy();
    if (problem)
      throw Error(`${opaqueModule?.label} WGSL line ${problem.lineNum}: ${problem.message}`, {
        cause: error,
      });
    throw error;
  }
}
