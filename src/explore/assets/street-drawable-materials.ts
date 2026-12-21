import {
  materialBBindingHash,
  tintPaletteBindingHash,
  layerOneDiffuseBindingHash,
  layerTwoDiffuseBindingHash,
  layerOneMaterialBBindingHash,
  layerTwoMaterialBBindingHash,
  layerControlBindingHash,
  opaqueMaterialBTexture,
  pxmGroundDirtEffect,
  twoSidedDirtEffect,
  clothDirtEffect,
  batchDirtEffect,
  windClothEffect,
  dualLayerPropEffect,
  pavementDirtLayout,
  staticDetailSliceLayout,
  staticGroundDirtLayout,
  staticGroundNormalLayout,
  staticPropMaterialLayout,
  layerOneNormalBindingHash,
  layerTwoNormalBindingHash,
  layerOneMaterialABindingHash,
  layerTwoMaterialABindingHash,
  dirtBindingHash,
  detailArrayBindingHash,
  terrainLodTwoLayerDiffuse,
  roomTextureBindings,
  roomLightResponse,
  roomControlValues,
  roomLayerBlend,
  roomTransmission,
  roomVertexFrame,
  diffuseBindingHash,
  normalBindingHash,
  neutralSurfaceNormalTexture,
  type RoomMaterialLayout,
} from "../materials/street-material-constants";
import { materialMaskChainPrefix, terrainTexturePrefix } from "../terrain/street-terrain-material";
import type { Placement } from "./street-placement";
import {
  colorBinding,
  textureDescriptorKey,
  reflectedColorBinding,
} from "./street-mesh-layer-materials";
import { systemReference, graphics } from "./street-drawable-pointers";
import type {
  AppearanceBuilder,
  TerrainLodDiffuse,
  SurfaceDecalBlend,
  SurfaceInstancePalette,
  StreetRoomMaterial,
  StaticMaterialLayers,
  StaticLayerDetail,
  PropMaterialLayers,
} from "./street-mesh-types";
import {
  materialUVCoordinates,
  dynamicTangentStream,
  terrainTangentStream,
} from "./street-drawable-vertices";

import { uvStream, packedVertexColor } from "./street-drawable-vertices";

export function colorChannel(
  gpu: DataView,
  vertex: number,
  count: number,
  descriptor: number,
  component: number,
) {
  const offset = packedVertexColor(gpu, vertex, count, descriptor);
  if (offset !== undefined)
    return Uint8Array.from({ length: count }, (_, i) => gpu.getUint8(offset + i * 4 + component));
}

export function appendTerrainLodDiffuse(
  data: DataView,
  material: number,
  gpu: DataView,
  vertex: number,
  count: number,
  first: number,
  appearance: AppearanceBuilder,
): TerrainLodDiffuse | undefined {
  const { secondarySlot, colorDescriptor, blendComponent, secondaryUvDescriptor } =
    terrainLodTwoLayerDiffuse;
  const weights = colorChannel(gpu, vertex, count, colorDescriptor, blendComponent);
  if (!weights?.some((weight) => weight !== 0)) return;
  const secondary = colorBinding(data, material, secondarySlot);
  if (!secondary) return;
  const coordinates = materialUVCoordinates(gpu, vertex, count, secondaryUvDescriptor);
  if (!coordinates) return;
  (appearance.terrainTintUV ??= []).push({ first, values: coordinates });
  (appearance.decalBlend ??= []).push({ first, values: weights });
  return { secondary };
}

function localTintPalette(data: DataView, gpu: DataView, group: number, key: string) {
  const start = systemReference(data, group + 0x30, 8);
  if (start < 0) return;
  for (let row = start; row + 8 <= data.byteLength; row += 8) {
    const descriptor = systemReference(data, row, 0x40);
    if (descriptor < 0) return;
    if (textureDescriptorKey(data, descriptor) !== key) continue;
    const width = data.getUint16(descriptor + 0x38, true);
    const shift = 8 - (width & 7);
    const offset = data.getUint32(descriptor + 0x18, true) - graphics;
    if (
      width >> shift < 1 ||
      data.getUint16(descriptor + 0x3a, true) !== 1 ||
      data.getUint8(descriptor + 0x3f) !== 29 ||
      data.getUint32(descriptor + 0x1c, true) ||
      offset < 0 ||
      offset + width * 4 > gpu.byteLength
    )
      return;
    return new Uint8Array(gpu.buffer, gpu.byteOffset + offset, width * 4);
  }
}

export function readSurfaceDecalBlend(
  data: DataView,
  gpu: DataView,
  binding: number,
  vertex: number,
  count: number,
  base: number,
  appearance: AppearanceBuilder,
  placement: Placement,
): SurfaceDecalBlend | undefined {
  const table = systemReference(data, binding + 8, 8),
    constants = systemReference(data, table, 0x11c);
  if (constants < 0 || placement.propLayerControl !== 255 || placement.propDirtControl !== 255)
    return;
  const f = (offset: number) => data.getFloat32(constants + offset, true);
  // This permutation uses UV0 for layer 0 and control blue, UV1 for layer 1
  // and dirt, and full authored instance weights for both.
  if (
    f(0x44) !== 2 ||
    [0x14, 0x48, 0x4c, 0x68, 0x78, 0x88, 0x90, 0x98, 0xa0, 0xb4, 0xb8].some((at) => f(at) !== 1) ||
    [0x6c, 0x70, 0x74, 0x7c, 0x84, 0x8c, 0x94, 0x9c, 0xc0, 0xc4, 0x114, 0x118].some(
      (at) => f(at) !== 0,
    )
  )
    return;
  // Both packed masks are the verified constant 4×4 texture. This effect
  // multiplies palette strength by one minus mask alpha, which is zero here.
  if (
    [layerOneMaterialBBindingHash, layerTwoMaterialBBindingHash].some(
      (hash) => reflectedColorBinding(data, binding, hash) !== opaqueMaterialBTexture,
    )
  )
    return;
  const reciprocal = 1 / Math.max(0.001, f(0x80) ** 2);
  const control = reflectedColorBinding(data, binding, layerControlBindingHash),
    dirt = reflectedColorBinding(data, binding, dirtBindingHash);
  const coordinates = materialUVCoordinates(gpu, vertex, count, 0x10),
    color = packedVertexColor(gpu, vertex, count, 0x30);
  if (!control || !dirt || !coordinates || color === undefined || !Number.isFinite(reciprocal))
    return;
  const weights = new Uint8Array(gpu.buffer, gpu.byteOffset + color, 4 * count).slice();
  (appearance.road ??= []).push({ first: base, coordinates, weights });
  return {
    control: terrainTexturePrefix + "layer-control:" + control,
    dirt: terrainTexturePrefix + "diffuse:" + dirt,
    reciprocal,
  };
}

export function hasZeroDecalColorOpacity(data: DataView, binding: number) {
  const buffers = systemReference(data, binding + 8, 8);
  const constants = systemReference(data, buffers, 0xbc);
  // The deferred blend permutation exports base-color opacity scaled by b8.
  // Other material targets can still receive this decal.
  return (
    constants >= 0 &&
    data.getFloat32(constants + 0xb0, true) === 0 &&
    data.getFloat32(constants + 0xb8, true) === 0
  );
}

export function standardDecalTint(
  data: DataView,
  gpu: DataView,
  group: number,
  binding: number,
  vertex: number,
  count: number,
  base: number,
  selector: number,
  appearance: AppearanceBuilder,
) {
  const buffers = systemReference(data, binding + 8, 8);
  const constants = systemReference(data, buffers, 0x98);
  // The basic deferred decal uses mask alpha directly at these settings.
  if (
    constants < 0 ||
    data.getFloat32(constants + 0x90, true) !== 1 ||
    data.getFloat32(constants + 0x94, true) !== 0
  )
    return;
  const mask = reflectedColorBinding(data, binding, materialBBindingHash);
  const colors = mask && vertexPaletteColors(data, gpu, group, binding, vertex, count, selector);
  if (!mask || !colors) return;
  (appearance.terrainColors ??= []).push({ first: base, values: colors });
  return terrainTexturePrefix + "material-mask:" + mask;
}

export function terrainDecalTint(
  data: DataView,
  gpu: DataView,
  group: number,
  binding: number,
  vertex: number,
  count: number,
  base: number,
  weights: Uint8Array,
  appearance: AppearanceBuilder,
): [string, string] | undefined {
  const buffers = systemReference(data, binding + 8, 8);
  const constants = buffers < 0 ? -1 : systemReference(data, buffers, 0x128);
  if (
    constants < 0 ||
    data.getFloat32(constants + 0x34, true) !== 1 ||
    data.getFloat32(constants + 0x6c, true) !== 1 ||
    weights.some((value, i) => i % 4 === 1 && value !== 0)
  )
    return;
  const key = reflectedColorBinding(data, binding, tintPaletteBindingHash);
  const mask0 = reflectedColorBinding(data, binding, layerOneMaterialBBindingHash),
    mask1 = reflectedColorBinding(data, binding, layerTwoMaterialBBindingHash);
  const palette = key && localTintPalette(data, gpu, group, key);
  const color = packedVertexColor(gpu, vertex, count, 4);
  if (!palette || palette.length < 256 * 4 || !mask0 || !mask1 || color === undefined) return;
  // Static terrain selects palette block zero. The vertex shader converts
  // each RGB value to linear before it interpolates across the triangle.
  const values = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    const index = gpu.getUint8(color + 4 * i + 2) * 4;
    values.set(palette.subarray(index, index + 4), i * 4);
  }
  (appearance.terrainColors ??= []).push({ first: base, values });
  return [
    terrainTexturePrefix + "material-mask:" + mask0,
    terrainTexturePrefix + "material-mask:" + mask1,
  ];
}

export function vertexPaletteColors(
  data: DataView,
  gpu: DataView,
  group: number,
  binding: number,
  vertex: number,
  count: number,
  selector?: number,
  restrictBank = false,
) {
  const key = reflectedColorBinding(data, binding, tintPaletteBindingHash);
  const color = packedVertexColor(gpu, vertex, count, 4);
  const palette = key && localTintPalette(data, gpu, group, key);
  if (!palette || color === undefined) return;
  const width = palette.length / 4;
  const shift = 8 - (width & 7);
  const banks = width >> shift;
  // A single variant is independent of the placement's tint selection.
  if (!banks || (selector === undefined && banks !== 1)) return;
  const bank = Math.min(selector ?? 0, banks - 1) << shift;
  const values = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    const code = gpu.getUint8(color + i * 4 + 2);
    if (restrictBank && code >= 1 << shift) return;
    const index = bank + code;
    if (index >= width) return;
    values.set(palette.subarray(index * 4, index * 4 + 4), i * 4);
  }
  return values;
}

export function readInstanceSurfacePalette(
  data: DataView,
  gpu: DataView,
  group: number,
  binding: number,
  vertex: number,
  count: number,
  base: number,
  appearance: AppearanceBuilder,
): SurfaceInstancePalette | undefined {
  const paletteKey = reflectedColorBinding(data, binding, tintPaletteBindingHash);
  const palette =
    paletteKey &&
    (appearance.spans.find((span) => span.instancePalette?.paletteKey === paletteKey)
      ?.instancePalette?.palette ??
      localTintPalette(data, gpu, group, paletteKey)?.slice());
  const indices = colorChannel(gpu, vertex, count, 4, 2);
  if (!paletteKey || !palette || !indices) return;
  const width = palette.length / 4,
    shift = 8 - (width & 7),
    bankWidth = 1 << shift;
  if (indices.some((index) => index >= bankWidth)) return;
  const values = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) values[i * 4 + 2] = indices[i];
  (appearance.terrainColors ??= []).push({ first: base, values });
  return { paletteKey, palette };
}

export function readSurfacePalette(
  data: DataView,
  gpu: DataView,
  group: number,
  binding: number,
  vertex: number,
  count: number,
  base: number,
  appearance: AppearanceBuilder,
  { tintSelector, propDirtControl, propLayerControl }: Placement,
  effect: number,
):
  | {
      mask: string | true;
      scale?: number;
      backBlend?: number;
      alternate?: [number, number, number, number];
      instancePalette?: SurfaceInstancePalette;
    }
  | undefined {
  const table = systemReference(data, binding + 8, 8);
  const primaryOnly = effect === dualLayerPropEffect,
    twoSided = effect === twoSidedDirtEffect;
  const windCloth = effect === windClothEffect;
  const batched = primaryOnly || windCloth || effect === batchDirtEffect;
  const pxmGround = effect === pxmGroundDirtEffect;
  const maskOffset = primaryOnly
    ? 0x110
    : windCloth
      ? 0xd0
      : batched
        ? 0xf4
        : pxmGround
          ? 0xf0
          : effect === clothDirtEffect
            ? 0xd8
            : 0xe8;
  const constants =
    table < 0 ? -1 : systemReference(data, table, pxmGround ? 0x10c : maskOffset + 8);
  if (
    constants < 0 ||
    (!batched &&
      !pxmGround &&
      (data.getFloat32(constants + 0x18, true) !== 1 ||
        (!twoSided && data.getFloat32(constants + 0x1c, true) !== 0)))
  )
    return;
  const backBlend = twoSided ? data.getFloat32(constants + 0x1c, true) : undefined;
  if (
    backBlend !== undefined &&
    (!(backBlend >= 0 && backBlend <= 1) ||
      data.getFloat32(constants + 0x10, true) !== 1 ||
      data.getFloat32(constants + 0x14, true) !== 1)
  )
    return;
  // Replay UV entry zero using its authored coordinates. Other entries may animate UVs.
  if (windCloth && data.getFloat32(constants + 0x4c, true) !== 0) return;
  if (primaryOnly) {
    // A partial placement takes the capped secondary gain. The full byte
    // uses a separate branch and can still blend the secondary texture.
    if (
      appearance.placementLayer !== "partial" &&
      (propLayerControl === undefined || propLayerControl === 255)
    )
      return;
    if (
      [0x28, 0xb0, 0xb4, 0xb8, 0xbc].some((at) => data.getFloat32(constants + at, true) !== 0) ||
      [0x34, 0x5c, 0x110].some((at) => data.getFloat32(constants + at, true) !== 1)
    )
      return;
  }
  const maskAlpha = data.getFloat32(constants + maskOffset, true);
  const alternateGain = data.getFloat32(constants + maskOffset + 4, true);
  if (
    !(maskAlpha >= 0 && maskAlpha <= 1) ||
    !(alternateGain >= 0 && alternateGain <= (pxmGround ? 1 : 0))
  )
    return;
  const alternate: [number, number, number, number] | undefined =
    pxmGround && alternateGain > 0 && maskAlpha > 0.5
      ? [
          data.getFloat32(constants + 0x100, true),
          data.getFloat32(constants + 0x104, true),
          data.getFloat32(constants + 0x108, true),
          alternateGain,
        ]
      : undefined;
  if (alternate?.some((value) => !(value >= 0 && value <= 1))) return;
  const mask =
    maskAlpha > 0
      ? reflectedColorBinding(
          data,
          binding,
          primaryOnly ? layerOneMaterialBBindingHash : materialBBindingHash,
        )
      : undefined;
  if (maskAlpha > 0 && !mask) return;
  // Palette weighting uses the packed material mask independently of UV1 dirt.
  const fullTint = maskAlpha === 0 || mask === opaqueMaterialBTexture;
  const paletteMask = mask && !fullTint ? materialMaskChainPrefix + mask : true;
  const scale = paletteMask !== true && maskAlpha !== 1 ? maskAlpha : undefined;
  const dirtGain = data.getFloat32(constants + 0x14, true);
  const zeroDirtOnly = !batched && !fullTint && dirtGain === 0;
  if (
    appearance.ordinaryPropLayers &&
    (zeroDirtOnly || (appearance.mixedTintSelectors && (batched || fullTint)))
  ) {
    const palette = readInstanceSurfacePalette(
      data,
      gpu,
      group,
      binding,
      vertex,
      count,
      base,
      appearance,
    );
    return palette
      ? {
          mask: paletteMask,
          scale,
          backBlend,
          instancePalette: zeroDirtOnly ? { ...palette, zeroDirtOnly: true } : palette,
        }
      : undefined;
  }
  if (
    !batched &&
    !pxmGround &&
    !fullTint &&
    dirtGain !== 1 &&
    !(dirtGain === 0 && propDirtControl === 0)
  )
    return;
  const values = vertexPaletteColors(data, gpu, group, binding, vertex, count, tintSelector ?? 0);
  if (
    !values ||
    values.some((value, i) => i % 4 === 3 && value !== 255) ||
    !values.some((value) => value !== 255)
  )
    return;
  (appearance.terrainColors ??= []).push({ first: base, values });
  return { mask: paletteMask, scale, backBlend, alternate };
}

export function propDecalPaletteIsOpaque(
  data: DataView,
  gpu: DataView,
  group: number,
  binding: number,
  vertex: number,
  count: number,
) {
  const key = reflectedColorBinding(data, binding, tintPaletteBindingHash);
  const palette = key && localTintPalette(data, gpu, group, key);
  const color = packedVertexColor(gpu, vertex, count, 4);
  if (!palette || color === undefined) return false;
  const width = palette.length / 4,
    shift = 8 - (width & 7),
    variants = width >> shift;
  const used = new Set<number>();
  for (let i = 0; i < count; i++) used.add(gpu.getUint8(color + i * 4 + 2));
  // This effect multiplies diffuse alpha by palette alpha. If every sampled
  // entry is opaque, the diffuse texture supplies the opacity for every placement.
  for (const index of used) {
    if (index >= 1 << shift) return false;
    for (let variant = 0; variant < variants; variant++)
      if (palette[((variant << shift) + index) * 4 + 3] !== 255) return false;
  }
  return true;
}

type RoomOptics = NonNullable<StreetRoomMaterial["optics"]>;

function roomCoatingCoverage(
  field: (offset: number) => number,
  base: number,
  texture: string | null,
  strength: number,
): RoomOptics["coverage"] {
  const blend = roomLayerBlend;
  const sample = texture && roomControlValues.get(texture);
  // A spatially varying control cannot be reduced to a constant. Preserve
  // the interpolated vertex weight and the authored response in this case.
  let control = 0;
  if (sample) {
    const [rgb, alpha] = sample;
    const blue = strength < 1 ? strength : field(base + 8);
    control = rgb * (field(base) + field(base + 4) + blue) + alpha * field(base + 12);
    if (field(base + blend.invert) !== 0) control = 1 - control;
  }
  const contrast = field(base + blend.contrast);
  const scale =
    strength + field(base + blend.threshold) < 1
      ? strength
      : Math.min(field(base + blend.cap), blend.placementScale * strength);
  const coverage = [
    1 + control,
    1 / Math.max(blend.minContrastSquared, contrast * contrast),
    scale,
    field(base + blend.offset),
  ] as const;
  return coverage.every(Number.isFinite) ? coverage : undefined;
}

function roomSurfaceBindings(
  data: DataView,
  binding: number,
  layered: boolean,
): RoomOptics["textures"] | undefined {
  const texture = (hash: number) => reflectedColorBinding(data, binding, hash);
  const base = texture(layered ? layerOneDiffuseBindingHash : diffuseBindingHash);
  const layer = layered ? texture(layerTwoDiffuseBindingHash) : base;
  const tint = texture(layered ? layerOneMaterialBBindingHash : materialBBindingHash);
  const mask = texture(layered ? layerOneMaterialABindingHash : roomTextureBindings.singleMask);
  const layerMask = layered ? texture(layerTwoMaterialABindingHash) : mask;
  if (base && layer && tint && mask && layerMask) return [base, layer, tint, mask, layerMask];
}

function readRoomOptics(
  data: DataView,
  binding: number,
  constants: number,
  layout: RoomMaterialLayout,
  strength: number,
): RoomOptics | undefined {
  const { coating, absorption, opacity } = layout;
  const response = roomLightResponse;
  if (constants + opacity + response.curtainGain + 4 > data.byteLength) return;
  const field = (offset: number) => data.getFloat32(constants + offset, true);
  const texture = (hash: number) => reflectedColorBinding(data, binding, hash);
  const lightCube = texture(roomTextureBindings.lightCube);
  const range = field(opacity + response.range);
  if (!lightCube || !(range > 0)) return;
  const textures = roomSurfaceBindings(data, binding, !!coating);
  if (!textures) return;
  const refractionEnabled = field(opacity + response.refractionEnabled) === 1;
  const index = refractionEnabled ? field(opacity + response.refractionIndex) : 1;
  const optics: RoomOptics = {
    lightCube,
    textures,
    absorption: [field(absorption), field(absorption + 4), field(absorption + 8), range],
    density: [
      field(absorption + roomTransmission.density),
      field(absorption + roomTransmission.maximumDensity),
      field(absorption + roomTransmission.incidence),
      field(absorption + roomTransmission.maskDensity),
    ],
    emission: [
      field(layout.emission),
      field(opacity + response.projectedEmission),
      field(layout.angularPower),
      field(absorption + roomTransmission.tint),
    ],
    refraction: [index, field(layout.normalStrength)],
    refractionEnabled,
    response: [
      field(opacity + response.surface),
      field(opacity + response.layerOpacity),
      field(opacity + response.curtainDimming) === 1 ? field(opacity + response.curtainGain) : -1,
      field(layout.tintMask),
    ],
    baseTint: coating ? field(coating.baseTint) : 1,
    baseSecondary: !!coating && field(coating.baseUv) === 2,
  };
  if (coating) {
    const selector = field(coating.uv);
    if (selector !== 1 && selector !== 2) return;
    const coverage = roomCoatingCoverage(
      field,
      coating.control,
      texture(layerControlBindingHash),
      strength,
    );
    if (!coverage) return;
    optics.coverage = coverage;
    optics.coating = [
      Number(selector === 2),
      field(coating.scale),
      field(coating.scale + 4),
      field(coating.tint),
    ];
    if (optics.coating[3] !== 0 && optics.response[3] !== 0) {
      const coatingTint = texture(layerTwoMaterialBBindingHash);
      if (coatingTint && coatingTint !== opaqueMaterialBTexture) optics.coatingTint = coatingTint;
    }
  }
  if (
    !(index > 0) ||
    ![
      ...optics.absorption,
      ...optics.density,
      ...optics.emission,
      ...optics.refraction,
      ...optics.response,
      optics.baseTint,
      ...(optics.coating ?? []),
    ].every(Number.isFinite)
  )
    return;
  const normal = texture(coating ? layerTwoNormalBindingHash : normalBindingHash);
  if (
    normal &&
    normal !== neutralSurfaceNormalTexture &&
    normal !== opaqueMaterialBTexture &&
    optics.refraction[1] !== 0
  )
    optics.normal = normal;
  return optics;
}

// Keep the box frame in XYZ for both backends. The otherwise unused W lanes
// carry the second glass UV, normalized over this span to keep sub-texel precision.
function packRoomUv(
  uv: Float32Array,
  tangent: Int16Array,
  bitangent: Int16Array,
): RoomOptics["uvBounds"] {
  const bounds: [number, number, number, number] = [0, 0, 0, 0];
  for (let axis = 0; axis < 2; axis++) {
    let min = Infinity,
      max = -Infinity;
    for (let i = axis; i < uv.length; i += 2) {
      min = Math.min(min, uv[i]);
      max = Math.max(max, uv[i]);
    }
    const mid = (min + max) * 0.5,
      radius = (max - min) * 0.5;
    bounds[axis] = mid;
    bounds[axis + 2] = radius;
    const frame = axis === 0 ? tangent : bitangent;
    const multiplier = radius > 0 ? roomVertexFrame.snorm / radius : 0;
    for (let i = axis, j = 3; i < uv.length; i += 2, j += 4)
      frame[j] = Math.round((uv[i] - mid) * multiplier);
  }
  return bounds;
}

// The normal map uses a different tangent frame from the room box.
// Store its rotation and handedness in the two existing surface-control bytes.
function roomSurfaceFrame(
  frame: Int16Array,
  tangent: Int16Array,
  bitangent: Int16Array,
  secondary: boolean,
) {
  const controls = new Uint16Array(frame.length / 4);
  for (let i = 0; i < controls.length; i++) {
    const at = i * 4;
    const x = frame[at],
      y = frame[at + 1],
      z = frame[at + 2];
    const a = x * tangent[at] + y * tangent[at + 1] + z * tangent[at + 2];
    const b = x * bitangent[at] + y * bitangent[at + 1] + z * bitangent[at + 2];
    if ((a === 0 && b === 0) || !frame[at + 3]) return;
    const turns = Math.atan2(b, a) / (2 * Math.PI);
    const negative = secondary ? frame[at + 3] < 0 : frame[at + 3] > 0;
    controls[i] =
      Math.round((turns - Math.floor(turns)) * roomVertexFrame.angleMask) |
      (negative ? roomVertexFrame.negativeHand : 0);
  }
  return controls;
}

export function readRoomMaterial(
  data: DataView,
  gpu: DataView,
  group: number,
  binding: number,
  vertex: number,
  count: number,
  base: number,
  appearance: AppearanceBuilder,
  placement: Placement,
  normals: Int16Array,
  layout: RoomMaterialLayout,
): StreetRoomMaterial | undefined {
  if (placement.linear || placement.scale[0] !== placement.scale[1]) return;
  const table = systemReference(data, binding + 8, 8),
    constants =
      table < 0 ? -1 : systemReference(data, table, (layout.layeredControl ?? layout.mode) + 4);
  if (constants < 0) return;
  const f = (offset: number) => data.getFloat32(constants + offset, true);
  const mode = f(layout.mode);
  if (!Number.isInteger(mode) || (layout.curved && mode !== 1)) return;
  const layered = layout.layeredControl === undefined ? 1 : f(layout.layeredControl);
  if (layered !== 0 && layered !== 1) return;
  const start = layout.repeats;
  const parameters = [
    Math.round(f(start)),
    Math.round(f(start + 4)),
    f(start + 20),
    f(layout.opacity),
  ] as const;
  if (!parameters.every(Number.isFinite) || parameters[1] <= 0 || parameters[3] < 0) return;
  const fixedSize =
    mode === 1 ? undefined : ([f(start + 8), f(start + 12), f(start + 16)] as const);
  if (fixedSize && !fixedSize.every((value) => Number.isFinite(value) && value > 0)) return;
  const colorCube = reflectedColorBinding(data, binding, roomTextureBindings.colorCube);
  const projected = reflectedColorBinding(data, binding, roomTextureBindings.projected);
  const uv2 = materialUVCoordinates(gpu, vertex, count, 0x38),
    uv3 = materialUVCoordinates(gpu, vertex, count, 0x3c);
  const color = packedVertexColor(gpu, vertex, count, 0x34);
  const tangent = dynamicTangentStream(gpu, vertex, count, placement, 0x48);
  if (!colorCube || !projected || !uv2 || !uv3 || color === undefined || !tangent) return;
  const room: StreetRoomMaterial = { colorCube, projected, parameters };
  if (fixedSize) room.fixedSize = fixedSize;
  if (layout.curved) {
    // UV2 and UV3.x locate a common box centre across differently oriented
    // panes. Move the shared scale into the material to make room for UV4.x.
    const angle = materialUVCoordinates(gpu, vertex, count, 0x40);
    const scale = 1 - uv3[1];
    if (!angle || !(scale > 0)) return;
    for (let i = 0; i < count * 2; i += 2) {
      if (1 - uv3[i + 1] !== scale) return;
      uv3[i + 1] = (angle[i] * Math.PI) / 180;
    }
    room.curvedScale = scale;
  }
  const bitangent = new Int16Array(count * 4);
  for (let i = 0; i < count; i++) {
    const at = 4 * i;
    const [nx, ny, nz] = normals.subarray(3 * i, 3 * i + 3);
    const [ux, uy, uz, hand] = tangent.subarray(at, at + 4);
    const length = Math.hypot(ux, uy, uz);
    const x = uy * nz - uz * ny,
      y = uz * nx - ux * nz,
      z = ux * ny - uy * nx;
    const normal = Math.hypot(x, y, z);
    if (!length || !normal || !hand) return;
    const u = 32767 / length,
      v = (Math.sign(hand) * 32767) / normal;
    tangent.set([Math.round(ux * u), Math.round(uy * u), Math.round(uz * u)], at);
    bitangent.set([Math.round(x * v), Math.round(y * v), Math.round(z * v)], at);
  }
  (appearance.road ??= []).push({
    first: base,
    coordinates: uv2,
    weights: new Uint8Array(gpu.buffer, gpu.byteOffset + color, count * 4).slice(),
  });
  (appearance.terrainTintUV ??= []).push({ first: base, values: uv3 });
  (appearance.terrainTangents ??= []).push({ first: base, values: tangent });
  (appearance.terrainSecondaryTangents ??= []).push({ first: base, values: bitangent });
  const optics = readRoomOptics(
    data,
    binding,
    constants,
    layout,
    (placement.propLayerControl ?? 255) / 255,
  );
  const paletteColors = () =>
    vertexPaletteColors(data, gpu, group, binding, vertex, count, placement.tintSelector, true);
  let colors: Uint8Array | undefined;
  if (optics) {
    const secondary = optics.coating?.[0] === 1;
    if (secondary || optics.baseSecondary) {
      const uv = materialUVCoordinates(gpu, vertex, count, roomVertexFrame.secondaryUv);
      if (!uv) return room;
      optics.uvBounds = packRoomUv(uv, tangent, bitangent);
    }
    if (optics.normal) {
      const frame = secondary
        ? dynamicTangentStream(gpu, vertex, count, placement, roomVertexFrame.secondaryTangent)
        : terrainTangentStream(gpu, vertex, count, placement);
      const controls = frame && roomSurfaceFrame(frame, tangent, bitangent, secondary);
      if (controls) (appearance.terrainControls ??= []).push({ first: base, values: controls });
      else delete optics.normal;
    }
    colors = paletteColors();
    const tint = colors ?? new Uint8Array(count * 4).fill(255);
    const weights = packedVertexColor(gpu, vertex, count, roomVertexFrame.secondaryColor);
    for (let i = 0; i < count; i++) {
      const weight = weights === undefined ? 255 : gpu.getUint8(weights + 4 * i);
      tint[i * 4 + 3] = weight;
    }
    (appearance.terrainColors ??= []).push({ first: base, values: tint });
    room.optics = optics;
  }
  if (
    !layout.glass ||
    layered !== 1 ||
    constants + 0x274 > data.byteLength ||
    placement.tintSelector === undefined ||
    placement.propLayerControl !== 255 ||
    [0x18, 0x1c, 0x3c, 0x5c, 0x74, 0x78, 0x90, 0x98, 0xec].some((at) => f(at) !== 1) ||
    [0x50, 0x94, 0x9c, 0x100, 0x170, 0x184, 0x220, 0x270].some((at) => f(at) !== 0) ||
    f(0x208) !== 24 ||
    f(0x20c) !== 24 ||
    reflectedColorBinding(data, binding, dirtBindingHash) !== "0x2acfdd44be10c24c"
  )
    return room;
  // The legacy forward shader only accepts a fully covered coating. Reuse
  // the binding and palette reads when the native path also resolved them.
  const textures = optics?.textures ?? roomSurfaceBindings(data, binding, true);
  const weights = packedVertexColor(gpu, vertex, count, roomVertexFrame.secondaryColor);
  if (!optics) colors = paletteColors();
  if (!textures || weights === undefined || !colors) return room;
  for (let i = 0; i < count; i++) if (gpu.getUint8(weights + 4 * i) !== 255) return room;
  const density: [number, number, number] = [Math.max(0, f(0x130)), f(0x13c), Math.abs(f(0x140))];
  const absorption: [number, number, number, number] = [f(0x120), f(0x124), f(0x128), f(0x168)];
  if (![...density, ...absorption].every(Number.isFinite) || absorption[3] <= 0) return room;
  if (!optics) (appearance.terrainColors ??= []).push({ first: base, values: colors });
  room.glass = { textures, density, absorption };
  return room;
}

export function readStaticPropMaterial(
  data: DataView,
  gpu: DataView,
  group: number,
  binding: number,
  vertex: number,
  count: number,
  base: number,
  appearance: AppearanceBuilder,
  { tintSelector, propLayerControl, propDirtControl }: Placement,
  uv: NonNullable<ReturnType<typeof uvStream>>,
) {
  const layout = staticPropMaterialLayout;
  if (
    tintSelector !== 0 ||
    propLayerControl !== layout.fullPlacementByte ||
    propDirtControl !== layout.fullPlacementByte
  )
    return;
  const table = systemReference(data, binding + 8, 8);
  const constants = table < 0 ? -1 : systemReference(data, table, layout.minimumConstantBytes);
  if (constants < 0) return;
  const field = (offset: number) => data.getFloat32(constants + offset, true);
  const selector = field(layout.secondaryUvSelector);
  const [scaleX, scaleY] = layout.secondaryUvScale.map(field);
  const [tint0, tint1] = layout.layerTintStrength.map(field);
  const weightPower = field(layout.layerWeightPower);
  if (
    layout.unitFields.some((offset) => field(offset) !== 1) ||
    layout.zeroFields.some((offset) => field(offset) !== 0) ||
    (selector !== layout.primaryUv && selector !== layout.secondaryUv) ||
    ![scaleX, scaleY, weightPower].every((value) => Number.isFinite(value) && value > 0) ||
    ![tint0, tint1].every((value) => value >= 0 && value <= 1)
  )
    return;

  const diffuse0 = reflectedColorBinding(data, binding, layerOneDiffuseBindingHash);
  const diffuse1 = reflectedColorBinding(data, binding, layerTwoDiffuseBindingHash);
  const mask0 = reflectedColorBinding(data, binding, layerOneMaterialBBindingHash);
  const mask1 = reflectedColorBinding(data, binding, layerTwoMaterialBBindingHash);
  const control = reflectedColorBinding(data, binding, layerControlBindingHash);
  const dirt = reflectedColorBinding(data, binding, dirtBindingHash);
  const paletteKey = reflectedColorBinding(data, binding, tintPaletteBindingHash);
  const palette = paletteKey && localTintPalette(data, gpu, group, paletteKey);
  if (!diffuse0 || !diffuse1 || !mask0 || !mask1 || !control || !dirt || !palette) return;

  const color0 = packedVertexColor(gpu, vertex, count, layout.baseColorDescriptor);
  const color1 = packedVertexColor(gpu, vertex, count, layout.layerWeightDescriptor);
  const secondaryUv = materialUVCoordinates(
    gpu,
    vertex,
    count,
    selector === layout.primaryUv ? layout.primaryUvDescriptor : layout.secondaryUvDescriptor,
  );
  const dirtUv = materialUVCoordinates(gpu, vertex, count, layout.secondaryUvDescriptor);
  if (color0 === undefined || color1 === undefined || !secondaryUv || !dirtUv) return;

  const width = palette.length / 4;
  const bankWidth = Math.min(width, 1 << (8 - (width & 7)));
  const tintAndWeight = new Uint8Array(count * 4);
  const opacity = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const byte = i * 4;
    const index = gpu.getUint8(color0 + byte + 2);
    if (index >= bankWidth) return;
    tintAndWeight.set(palette.subarray(index * 4, index * 4 + 3), byte);
    tintAndWeight[byte + 3] = gpu.getUint8(color1 + byte);
    opacity[i] = gpu.getUint8(color0 + byte + 3);
    secondaryUv[i * 2] *= scaleX;
    secondaryUv[i * 2 + 1] *= scaleY;
    if (!Number.isFinite(secondaryUv[i * 2]) || !Number.isFinite(secondaryUv[i * 2 + 1])) return;
  }
  (appearance.road ??= []).push({ first: base, coordinates: dirtUv, weights: tintAndWeight });
  (appearance.terrainTintUV ??= []).push({ first: base, values: secondaryUv });
  (appearance.decalOpacity ??= []).push({ first: base, values: opacity });
  const layers: StaticMaterialLayers = {
    textures: [diffuse0, diffuse1, mask0, mask1, control],
    authoredProp: true,
    weightPower,
    layerControl: 1,
    controlUV0: true,
    paletteStrength: [tint0, tint1],
    dirt,
    dirtOverlayUv1: true,
  };
  return { layers, uv };
}

export function staticMaterialLayers(
  data: DataView,
  gpu: DataView,
  group: number,
  binding: number,
  vertex: number,
  count: number,
  base: number,
  appearance: AppearanceBuilder,
  { tintSelector, propLayerControl, propDirtControl, scale }: Placement,
  staticParallax: boolean,
  layeredPavement: boolean,
  layeredGround: boolean,
) {
  const table = systemReference(data, binding + 8, 8),
    constants = table < 0 ? -1 : systemReference(data, table, 0x11c);
  if (constants < 0) return;
  const f = (offset: number) => data.getFloat32(constants + offset, true);
  const sharedParallaxUV = staticParallax && f(0x50) === 1;
  const sharedWorldUV = !staticParallax && f(0x14) === 1;
  const wall = sharedWorldUV && (f(0x44) === 0 || f(0x44) === 1) && f(0x74) === 1;
  if (!sharedWorldUV && (tintSelector === undefined || propLayerControl === undefined)) return;
  // Both permutations select palette A and use control blue. The static PXM
  // permutation reverses the layer UV selectors and has a different CB layout.
  if (layeredGround) {
    // Both layers select the primary palette interpolant. The secondary
    // texture has its own UV selector, separate from the control texture.
    if (
      !sharedWorldUV ||
      [0x10, 0x34, 0x44, 0x50, 0x54, 0x6c, 0x74, 0xec].some((at) => f(at) !== 1) ||
      [0x94, 0x9c, 0x100, 0x104].some((at) => f(at) !== 0) ||
      f(0x98) !== 1
    )
      return;
  } else if (layeredPavement) {
    if (
      !sharedWorldUV ||
      [0xa8, 0x100].some((at) => f(at) !== 1) ||
      [0xa4, 0xac, 0x114, 0x118].some((at) => f(at) !== 0) ||
      [0x10, 0x4c, 0x90, 0x94, 0x98, 0x9c].some((at) => !(f(at) >= 0 && f(at) <= 1))
    )
      return;
  } else if (staticParallax) {
    if (
      propLayerControl !== 255 ||
      (sharedParallaxUV
        ? !(f(0x4c) >= 0 && f(0x4c) <= 1 && f(0xa0) <= 1)
        : f(0x50) !== 2 || f(0x4c) !== 1 || f(0xa0) !== 1) ||
      [0x10, 0x14, 0x3c, 0x54, 0x58, 0x78, 0x98, 0xa8, 0x100].some((at) => f(at) !== 1) ||
      [0x7c, 0x90, 0x94, 0x9c, 0xa4, 0xac, 0x114, 0x118].some((at) => f(at) !== 0)
    )
      return;
  } else if (
    (!wall && (f(0x14) !== 2 || f(0x44) !== 1)) ||
    [0x78, 0x80, 0x84, 0x8c, 0x94, 0x9c, 0x114, 0x118].some((at) => f(at) !== 0) ||
    [0x10, 0x34, 0x50, 0x54, 0x6c, 0x88, 0x98, 0x100].some((at) => f(at) !== 1) ||
    (f(0x48) !== 1 && (!wall || f(0x48) !== 2))
  )
    return;
  const weightPower = f(staticParallax || layeredPavement ? 0xa0 : 0x90);
  if (!Number.isFinite(weightPower) || weightPower <= 0) return;
  const diffuse0 = reflectedColorBinding(data, binding, layerOneDiffuseBindingHash),
    diffuse1 = reflectedColorBinding(data, binding, layerTwoDiffuseBindingHash);
  const mask0 = reflectedColorBinding(data, binding, layerOneMaterialBBindingHash),
    mask1 = reflectedColorBinding(data, binding, layerTwoMaterialBBindingHash);
  const control = reflectedColorBinding(data, binding, layerControlBindingHash),
    paletteKey = reflectedColorBinding(data, binding, tintPaletteBindingHash);
  if (!diffuse0 || !diffuse1 || !mask0 || !mask1 || !control || !paletteKey) return;
  const layer0UV = uvStream(gpu, vertex, count, staticParallax || sharedWorldUV ? 0x0c : 0x10);
  const layer1UV = materialUVCoordinates(
    gpu,
    vertex,
    count,
    (staticParallax && !sharedParallaxUV) ||
      (layeredGround && f(0x48) !== 1) ||
      (wall && !layeredGround && f(0x48) === 2)
      ? 0x10
      : 0x0c,
  );
  const color0 = packedVertexColor(gpu, vertex, count, 4),
    color1 = packedVertexColor(gpu, vertex, count, 0x30);
  const palette = localTintPalette(data, gpu, group, paletteKey);
  if (!layer0UV || !layer1UV || color0 === undefined || color1 === undefined || !palette) return;
  const width = palette.length / 4,
    shift = 8 - (width & 7),
    block = 1 << shift;
  const offset = Math.min(tintSelector ?? 0, (width >> shift) - 1) * block;
  const values = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    const index = gpu.getUint8(color0 + i * 4 + 2);
    if (index >= block) return;
    values.set(palette.subarray((offset + index) * 4, (offset + index) * 4 + 3), i * 4);
    values[i * 4 + 3] = gpu.getUint8(color1 + i * 4);
  }
  (appearance.terrainColors ??= []).push({ first: base, values });
  if (layeredGround) {
    (appearance.terrainTintUV ??= []).push({ first: base, values: layer1UV });
    const normalLayout = staticGroundNormalLayout;
    const sharedNormalFrame =
      normalLayout.uvSelectorOffsets.every((at) => f(at) === normalLayout.primaryUvSelector) &&
      normalLayout.strengthOffsets.every((at) => f(at) === 1);
    const normal0 =
      sharedNormalFrame && reflectedColorBinding(data, binding, layerOneNormalBindingHash);
    const normal1 =
      sharedNormalFrame && reflectedColorBinding(data, binding, layerTwoNormalBindingHash);
    const dirtLayout = staticGroundDirtLayout;
    const dirtUv =
      propDirtControl === dirtLayout.fullPlacementByte &&
      dirtLayout.unitOffsets.every((at) => f(at) === 1) &&
      dirtLayout.zeroOffsets.every((at) => f(at) === 0)
        ? materialUVCoordinates(gpu, vertex, count, dirtLayout.uvDescriptor)
        : undefined;
    const dirt = dirtUv && reflectedColorBinding(data, binding, dirtBindingHash);
    if (dirt && dirtUv) {
      const opacity = Uint8Array.from({ length: count }, (_, i) =>
        gpu.getUint8(color0 + i * 4 + 3),
      );
      (appearance.decalOpacity ??= []).push({ first: base, values: opacity });
      (appearance.road ??= []).push({
        first: base,
        coordinates: dirtUv,
        weights: new Uint8Array(count * 4),
      });
    }
    const layers: StaticMaterialLayers = {
      textures: [diffuse0, diffuse1, mask0, mask1, control],
      weightPower,
      layerControl: 1,
      controlUV0: true,
      dirt: dirt || undefined,
      dirtOverlayUv1: dirt ? true : undefined,
      normals: normal0 && normal1 ? [normal0, normal1] : undefined,
      groundedNormalFrame: normal0 && normal1 ? true : undefined,
    };
    return { layers, uv: layer0UV };
  }
  const fullConstants = systemReference(data, table, 0x1ec);
  const detailTable = scale[0] === scale[1] ? fullConstants : -1;
  const layerDetail = (at: number): StaticLayerDetail | undefined => {
    if (detailTable !== constants || reflectedColorBinding(data, binding, detailArrayBindingHash))
      return;
    const layout = staticDetailSliceLayout;
    const phase = f(at + 16);
    const slice = f(at + 12);
    if (
      f(at + 8) !== -1 ||
      !Number.isInteger(slice) ||
      slice < -1 ||
      slice >= layout.atlasSlices ||
      (phase !== 0 && phase !== 1)
    )
      return;
    const words = layout.remapWordOffsets.map((offset) =>
      data.getUint32(constants + at + offset, true),
    );
    let sliceRemap: number[] | undefined;
    if (!words.every((word, index) => word === layout.identityWords[index])) {
      if (!layeredPavement || slice !== -1) return;
      sliceRemap = Array.from({ length: layout.indexCount }, (_, index) =>
        words.reduce(
          (value, word, plane) =>
            value |
            (((word >>> (index * layout.bitsPerWordLane)) & layout.laneMask) <<
              (plane * layout.bitsPerWordLane)),
          0,
        ),
      );
      if (sliceRemap.some((index) => index >= layout.atlasSlices)) return;
    }
    const u = f(at),
      v = f(at + 4),
      rotation = f(at + 20),
      strength = f(at + 24);
    const placementScale = Math.abs(scale[0]);
    if (
      ![u, v, strength, placementScale].every((value) => Number.isFinite(value) && value > 0) ||
      (rotation !== 0 && rotation !== 180)
    )
      return;
    const sign = rotation === 180 ? -1 : 1;
    return [
      u * placementScale * sign,
      v * placementScale * sign,
      strength,
      phase,
      slice < 0 ? undefined : slice,
      sliceRemap,
    ];
  };
  const detail0 = layerDetail(0x158),
    detail1 = layerDetail(0x1a8);
  const [strength0, strength1] = staticDetailSliceLayout.normalStrengthOffsets.map((offset) =>
    layeredPavement && detailTable === constants ? f(offset) : 0,
  );
  const detailNormalStrength =
    [strength0, strength1].every((strength) => Number.isFinite(strength) && strength >= 0) &&
    ((detail0 && strength0 > 0) || (detail1 && strength1 > 0))
      ? ([strength0, strength1] as const)
      : undefined;
  const directDirtUV =
    wall &&
    f(0x48) === 1 &&
    (propDirtControl ?? 255) === 255 &&
    f(0xac) === 0 &&
    [0xa0, 0xa8, 0xc4, 0xc8].every((at) => f(at) === 1) &&
    materialUVCoordinates(gpu, vertex, count, 0x10);
  const overlayDirt =
    !staticParallax &&
    propDirtControl === 255 &&
    [0xa4, 0xcc, 0xd0, 0xd4, 0xd8].every((at) => f(at) === 0) &&
    [0xa0, 0xac, 0xb0, 0xc4, 0xc8].every((at) => f(at) === 1);
  const dirtKey =
    directDirtUV || overlayDirt ? reflectedColorBinding(data, binding, dirtBindingHash) : null;
  const pavementDirt =
    layeredPavement && fullConstants === constants
      ? staticPavementDirt(data, gpu, constants, binding, vertex, count, propDirtControl)
      : undefined;
  const opacity =
    dirtKey || pavementDirt
      ? Uint8Array.from({ length: count }, (_, i) => gpu.getUint8(color0 + i * 4 + 3))
      : undefined;
  const dirt = opacity?.some((value) => value > 0)
    ? (pavementDirt?.texture ?? dirtKey ?? undefined)
    : undefined;
  if (dirt && opacity) {
    (appearance.decalOpacity ??= []).push({ first: base, values: opacity });
    if (pavementDirt)
      (appearance.road ??= []).push({
        first: base,
        coordinates: pavementDirt.uv,
        weights: new Uint8Array(gpu.buffer, gpu.byteOffset + color1, count * 4).slice(),
      });
  }
  // The direct dirt path shares UV0 across the diffuse layers and uses UV1 for dirt.
  const dirtDirect = Boolean(dirt && !pavementDirt && directDirtUV);
  (appearance.terrainTintUV ??= []).push({
    first: base,
    values: (dirtDirect && directDirtUV) || layer1UV,
  });
  const surfaceDetail = layeredPavement || sharedParallaxUV;
  const normal0 = surfaceDetail && reflectedColorBinding(data, binding, layerOneNormalBindingHash);
  const normal1 = surfaceDetail && reflectedColorBinding(data, binding, layerTwoNormalBindingHash);
  const march = [f(0x24), f(0x28), f(0x60), f(0x64)] as const;
  const parallax =
    surfaceDetail && march.every((value) => value > 0 && value <= 0.1) ? march : undefined;
  const layers: StaticMaterialLayers = {
    textures: [diffuse0, diffuse1, mask0, mask1, control],
    weightPower,
    layerControl: (propLayerControl ?? 255) / 255,
    controlChannels: layeredPavement ? [f(0x90), f(0x94), f(0x98), f(0x9c)] : undefined,
    paletteStrength: surfaceDetail ? [f(0x10), f(0x4c)] : undefined,
    detail: detail0 || detail1 ? [detail0, detail1] : undefined,
    detailNormalStrength,
    normals: normal0 && normal1 ? [normal0, normal1] : undefined,
    parallax,
    dirt,
    dirtDirect: dirtDirect ? true : undefined,
    pavementDirtGain: dirt ? pavementDirt?.gain : undefined,
  };
  return { layers, uv: layer0UV };
}

function staticPavementDirt(
  data: DataView,
  gpu: DataView,
  constants: number,
  binding: number,
  vertex: number,
  count: number,
  placementByte: number | undefined,
) {
  const layout = pavementDirtLayout;
  const read = (offset: number) => data.getFloat32(constants + offset, true);
  if (
    placementByte === undefined ||
    data.getUint32(constants + layout.opacityWidthOffset, true) !== 0 ||
    read(layout.opacityModeOffset) !== 0 ||
    read(layout.blendModeOffset) !== 0 ||
    read(layout.directBlendOffset) !== 1 ||
    [...layout.heightBiasOffsets, ...layout.detailHeightOffsets].some(
      (offset) => read(offset) !== 0,
    ) ||
    !layout.heightGainOffsets.every((offset) => read(offset) >= 0 && read(offset) < 1)
  )
    return;
  // With zero biases and every gain below one, the centered UNORM height stays positive.
  // A positive-zero width then saturates the dirt gate independently of the blend weights.
  const gain =
    placementByte === layout.defaultPlacementByte
      ? read(layout.defaultGainOffset)
      : placementByte / layout.defaultPlacementByte;
  if (!(gain > 0 && gain <= 1)) return;
  const texture = reflectedColorBinding(data, binding, dirtBindingHash);
  const uv = texture && materialUVCoordinates(gpu, vertex, count, layout.uvDescriptor);
  if (!texture || !uv) return;
  const scale = layout.uvScaleOffsets.map(read);
  const bias = layout.uvBiasOffsets.map(read);
  if (![...scale, ...bias].every(Number.isFinite)) return;
  for (let i = 0; i < uv.length; i += 2) {
    uv[i] = uv[i] * scale[0] + bias[0];
    uv[i + 1] = (uv[i + 1] - 1) * scale[1] + 1 + bias[1];
  }
  return { texture, uv, gain };
}

export function readLayeredRoadSign(
  data: DataView,
  gpu: DataView,
  group: number,
  binding: number,
  vertex: number,
  count: number,
  base: number,
  appearance: AppearanceBuilder,
  { tintSelector, propLayerControl }: Placement,
) {
  if (
    appearance.mixedTintSelectors ||
    (propLayerControl !== 255 && appearance.placementLayer !== "full")
  )
    return;
  const table = systemReference(data, binding + 8, 8),
    constants = systemReference(data, table, 0x10c);
  if (constants < 0) return;
  const f = (offset: number) => data.getFloat32(constants + offset, true);
  const primaryUV = f(0x30),
    weightPower = f(0xb0);
  const secondaryScale = [f(0x68), f(0x6c)] as const;
  // Both layers use the primary palette. Control and layer 1 share UV1
  // before only the secondary diffuse and mask receive their tiling scale.
  if (
    (primaryUV !== 1 && primaryUV !== 2) ||
    f(0x64) !== 2 ||
    f(0x8c) !== 2 ||
    f(0x100) !== 2 ||
    [0x10, 0x14, 0x18, 0x1c].some((at) => f(at) !== -1) ||
    [0x2c, 0x60, 0xa0, 0xa4, 0xa8, 0xb4, 0xb8, 0x108].some((at) => f(at) !== 1) ||
    [0x34, 0x74, 0xac, 0xbc, 0x104].some((at) => f(at) !== 0) ||
    ![weightPower, ...secondaryScale].every((value) => value > 0 && value <= 64)
  )
    return;
  const diffuse0 = reflectedColorBinding(data, binding, layerOneDiffuseBindingHash),
    diffuse1 = reflectedColorBinding(data, binding, layerTwoDiffuseBindingHash);
  const mask0 = reflectedColorBinding(data, binding, layerOneMaterialBBindingHash),
    mask1 = reflectedColorBinding(data, binding, layerTwoMaterialBBindingHash);
  const control = reflectedColorBinding(data, binding, layerControlBindingHash);
  if (!diffuse0 || !diffuse1 || !control || mask0 !== opaqueMaterialBTexture || mask1 !== mask0)
    return;
  const uv = uvStream(gpu, vertex, count, primaryUV === 1 ? 0x0c : 0x10);
  const secondary = materialUVCoordinates(gpu, vertex, count, 0x10);
  const colors = vertexPaletteColors(data, gpu, group, binding, vertex, count, tintSelector ?? 0);
  const weights = colorChannel(gpu, vertex, count, 0x30, 0);
  if (!uv || !secondary || !colors || !weights) return;
  for (let i = 0; i < count; i++) colors[i * 4 + 3] = weights[i];
  (appearance.terrainColors ??= []).push({ first: base, values: colors });
  (appearance.terrainTintUV ??= []).push({ first: base, values: secondary });
  const layers: StaticMaterialLayers = {
    textures: [diffuse0, diffuse1, mask0, mask1, control],
    weightPower,
    layerControl: 1,
    controlChannels: [1, 1, 1, 0],
    secondaryScale,
  };
  return { layers, uv };
}

export function propMaterialLayers(
  data: DataView,
  gpu: DataView,
  group: number,
  binding: number,
  vertex: number,
  count: number,
  base: number,
  appearance: AppearanceBuilder,
  decal: boolean,
  parallax: boolean,
): PropMaterialLayers | undefined {
  const table = systemReference(data, binding + 8, 8);
  const constants = table < 0 ? -1 : systemReference(data, table, parallax ? 0x1ec : 0x124);
  if (constants < 0) return;
  const f = (offset: number) => data.getFloat32(constants + offset, true);
  // The supported permutation uses UV0 for both layers and palette A for both masks.
  if (parallax) {
    // This effect uses the named detail atlas when its material slot is null.
    // Only the verified UV, palette, detail, and dirt configuration is enabled.
    if (
      [0x20, 0x24, 0x34, 0x38, 0x5c, 0x6c, 0x9c, 0xa0, 0x110, 0x16c, 0x18c, 0x1bc, 0x1dc].some(
        (at) => f(at) !== 0,
      ) ||
      [
        0x28, 0x2c, 0x30, 0x58, 0x64, 0x68, 0x70, 0x74, 0x94, 0x98, 0xd4, 0xe4, 0x100, 0x168, 0x1b8,
        0x1c0,
      ].some((at) => f(at) !== 1) ||
      f(0x158) !== 8 ||
      f(0x15c) !== 4 ||
      f(0x1a8) !== 10 ||
      f(0x1ac) !== 5 ||
      f(0x160) !== -1 ||
      f(0x1b0) !== -1 ||
      f(0x170) !== 0.5 ||
      f(0xc4) !== Math.fround(0.4) ||
      f(0xe8) !== Math.fround(-0.1) ||
      [0x48, 0x84].some((at) => f(at) !== Math.fround(0.3)) ||
      [0x4c, 0x88].some((at) => f(at) !== Math.fround(0.15)) ||
      [0x190, 0x1e0].some(
        (at) =>
          data.getUint32(constants + at, true) !== 0xe4e4e4e4 ||
          data.getUint32(constants + at + 4, true) !== 0xffaa5500 ||
          data.getUint32(constants + at + 8, true) !== 0,
      ) ||
      reflectedColorBinding(data, binding, detailArrayBindingHash)
    )
      return;
  } else if (decal) {
    if (
      [0x20, 0xb4, 0xbc, 0x100].some((at) => f(at) !== 0) ||
      [0x2c, 0x30, 0x50, 0x5c, 0x60, 0x64, 0x68, 0x80, 0x84, 0xc0, 0xe8, 0xfc].some(
        (at) => f(at) !== 1,
      ) ||
      f(0xa8) !== Math.fround(0.1)
    )
      return;
  } else if (
    [0x20, 0x28, 0x94, 0xa0, 0xa4, 0xac, 0xbc, 0x120].some((at) => f(at) !== 0) ||
    [0x34, 0x38, 0x5c, 0x68, 0x6c, 0x70, 0x74, 0x8c, 0x90, 0xb4, 0xb8, 0x110].some(
      (at) => f(at) !== 1,
    )
  )
    return;
  const weightPower = f(decal ? 0xa0 : 0xb0);
  if (!Number.isFinite(weightPower) || weightPower <= 0) return;
  const diffuse0 = reflectedColorBinding(data, binding, layerOneDiffuseBindingHash),
    diffuse1 = reflectedColorBinding(data, binding, layerTwoDiffuseBindingHash);
  const material0 = reflectedColorBinding(data, binding, layerOneMaterialBBindingHash),
    material1 = reflectedColorBinding(data, binding, layerTwoMaterialBBindingHash);
  const control = reflectedColorBinding(data, binding, layerControlBindingHash),
    paletteKey = reflectedColorBinding(data, binding, tintPaletteBindingHash);
  if (!diffuse0 || !diffuse1 || !material0 || !material1 || !control || !paletteKey) return;
  let height: PropMaterialLayers["parallax"];
  if (parallax) {
    const a = reflectedColorBinding(data, binding, layerOneMaterialABindingHash),
      b = reflectedColorBinding(data, binding, layerTwoMaterialABindingHash);
    const march = [f(0x40), f(0x44), f(0x7c), f(0x80)] as const;
    // All mip texels of these two masks stay inside their respective slice bins.
    if (
      !a ||
      !b ||
      material0 !== "0x14a959e0938b6804" ||
      material1 !== "0x2dd09139d0156f0b" ||
      !march.every(Number.isFinite) ||
      march[0] <= 0 ||
      march[2] <= 0
    )
      return;
    height = { materials: [a, b], march };
  }
  const dirt =
    decal || parallax ? reflectedColorBinding(data, binding, dirtBindingHash) : undefined;
  const dirtUV = dirt ? materialUVCoordinates(gpu, vertex, count, 0x10) : undefined;
  if ((decal || parallax) && (!dirt || !dirtUV)) return;
  const color0 = packedVertexColor(gpu, vertex, count, 4),
    color1 = packedVertexColor(gpu, vertex, count, 0x30);
  if (color0 === undefined || color1 === undefined) return;
  const palette =
    appearance.spans.find((span) => span.propLayers?.paletteKey === paletteKey)?.propLayers
      ?.palette ?? localTintPalette(data, gpu, group, paletteKey)?.slice();
  if (!palette) return;
  const width = palette.length / 4,
    block = 1 << (8 - (width & 7));
  const attributes = new Uint8Array(count * 4);
  const dirtDisplacementBias = parallax ? new Uint8Array(count) : undefined;
  for (let i = 0; i < count; i++) {
    const index = gpu.getUint8(color0 + i * 4 + 2);
    if (index >= block) return;
    attributes[i * 4] = gpu.getUint8(color1 + i * 4);
    if (decal) attributes[i * 4 + 1] = gpu.getUint8(color1 + i * 4 + 1);
    if (parallax) {
      attributes[i * 4 + 1] = gpu.getUint8(color1 + i * 4 + 2);
      attributes[i * 4 + 3] = gpu.getUint8(color0 + i * 4 + 3);
    }
    if (dirtDisplacementBias) dirtDisplacementBias[i] = gpu.getUint8(color1 + i * 4 + 1);
    attributes[i * 4 + 2] = index;
  }
  (appearance.terrainColors ??= []).push({ first: base, values: attributes });
  // Keep material classification independent of the shared GPU attribute.
  if (dirtDisplacementBias)
    (appearance.parallaxDirtBias ??= []).push({ first: base, values: dirtDisplacementBias });
  if (dirtUV) (appearance.terrainTintUV ??= []).push({ first: base, values: dirtUV });
  return {
    textures: [diffuse0, diffuse1, material0, material1, control],
    palette,
    paletteKey,
    weightPower,
    dirt: dirt ?? undefined,
    parallax: height,
  };
}
