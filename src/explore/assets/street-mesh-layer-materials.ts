import {
  projectedRoadEffect,
  treeWindCutout,
  grassBatchCoverage,
  layerOneDiffuseBindingHash,
  layerTwoDiffuseBindingHash,
  layeredObjectDecalEffect,
  controlledLayeredDecalEffect,
  retroDecalEffect,
  layeredSurfaceDecals,
  layeredGroundEffects,
  mixedProjectedGroundEffect,
  uv3LandscapeEffect,
  spxUV3LandscapeEffect,
  spxUv3StaticLayout,
  terrainSurfaceNormal,
  fixedUVLandscapeEffect,
  uberGroundEffects,
  reflectedGroundDecals,
  vertexBlendedGroundEffect,
  parallaxUv3GroundEffect,
  terrainParallaxControls as pxmControls,
  dpmTerrainControls as dpm,
  sectorBlendedGroundEffect,
  uberGroundEffect,
  dpmUberGroundEffect,
  standaloneDpmGroundEffects,
  layerTwoMaterialABindingHash,
  layerProjectionBindingSlots,
  layerWeightMaskBindingHash,
} from "../materials/street-material-constants";
import { emptyBounds } from "../../map/native-spatial";
import {
  readableRoadMasks,
  retroDecalControls,
  roadDecalControl,
  roadWeightPrefix,
  elevatedRoadWeightPrefix,
  projectedRoadWeightPrefix,
  roadHeightPrefix,
  roadControlPrefix,
  roadSurfacePrefix,
  roadTintPrefix,
  roadSurfaceTintPrefix,
  elevatedRoadUv3TintProjection,
  type DecalLayers,
  type RoadLayers,
} from "../materials/street-road-material";
import {
  detailAtlasSlicePrefix,
  terrainTexturePrefix,
  terrainNormalPrefix,
  terrainWeightPrefix,
  terrainRgbWeightPrefix,
  terrainParallaxControlPrefix,
  type TerrainLayers,
} from "../terrain/street-terrain-material";
import { readDpmTerrainFields } from "../terrain/street-dynamic-terrain";
import { placementMatrix, type Placement } from "./street-placement";
import { terrainAtlasDetail } from "./street-terrain-detail";
import type { StreetDiffuseCutout, StreetChunk } from "./street-mesh-types";
import { placedVertex } from "./street-drawable-vertices";
import { systemReference, pointer, system } from "./street-drawable-pointers";

export const structureDecals = new Set(["0x388e79a4f59411dd", "0x5cc420b2b8f3eb8c"]);
// Elevated freeway blocks use the same reflected blend on a standalone drawable.
export const elevatedRoadDrawable = /^[a-z][a-z0-9]*_fw_\d+_block_/i;

export function readGrassNormalParameters(data: DataView, binding: number, wind: boolean) {
  const layout = grassBatchCoverage;
  const mixAt = wind ? layout.terrainNormalBlendOffset : layout.staticTerrainNormalBlendOffset;
  const grazingAt = wind ? layout.grazingOffset : layout.staticGrazingOffset;
  const table = systemReference(data, binding + layout.bufferTableOffset, 8);
  const constants = systemReference(data, table, grazingAt + Float32Array.BYTES_PER_ELEMENT);
  if (constants < 0) return;
  const scale = data.getFloat32(constants + layout.bumpStrengthOffset, true);
  const mix = data.getFloat32(constants + mixAt, true);
  const grazing = data.getFloat32(constants + grazingAt, true);
  if (!Number.isFinite(scale) || !Number.isFinite(mix)) return;
  return {
    scale,
    mix: Math.min(1, Math.max(0, mix)),
    grazing: Number.isFinite(grazing) ? grazing : 0,
  };
}

export function readGrassCoverageGain(data: DataView, binding: number, wind = true) {
  const { bufferTableOffset } = grassBatchCoverage;
  const gainOffset = wind ? grassBatchCoverage.gainOffset : grassBatchCoverage.staticGainOffset;
  const table = systemReference(data, binding + bufferTableOffset, 8);
  const constants = systemReference(data, table, gainOffset + Float32Array.BYTES_PER_ELEMENT);
  if (constants < 0) return;
  const gain = data.getFloat32(constants + gainOffset, true);
  if (gain >= 0 && gain <= 1) return gain;
}

export function readTreeWindCutout(
  data: DataView,
  binding: number,
): StreetDiffuseCutout | undefined {
  const { bufferTableOffset, baseOffset, angleExponentOffset, capOffset, coverageGainOffset } =
    treeWindCutout;
  const table = systemReference(data, binding + bufferTableOffset, 8);
  const constants = systemReference(data, table, capOffset + Float32Array.BYTES_PER_ELEMENT);
  if (constants < 0) return;
  const base = data.getFloat32(constants + baseOffset, true);
  const exponent = data.getFloat32(constants + angleExponentOffset, true);
  const cap = data.getFloat32(constants + capOffset, true);
  if (
    !(base >= 0 && base <= 1 && cap >= 0 && cap <= 1 && exponent >= 0 && Number.isFinite(exponent))
  )
    return;
  if (base === 0 && exponent === 0) {
    // The early test is disabled, but the camera pass still tests diffuse coverage.
    const gain = data.getFloat32(constants + coverageGainOffset, true);
    if (Number.isFinite(gain) && gain >= 0) return [0, 0, 0, gain];
  }
  // These rows have a constant result across every geometric normal angle.
  if (exponent === 0 || base >= cap) {
    const threshold = Math.min(base, cap);
    return [threshold, 0, threshold];
  }
  return [base, exponent, cap];
}

export function readTreeGrazingRoughness(data: DataView, binding: number) {
  const { bufferTableOffset, grazingRoughnessOffset } = treeWindCutout;
  const table = systemReference(data, binding + bufferTableOffset, 8);
  const constants = systemReference(
    data,
    table,
    grazingRoughnessOffset + Float32Array.BYTES_PER_ELEMENT,
  );
  const gain = constants < 0 ? 0 : data.getFloat32(constants + grazingRoughnessOffset, true);
  return Number.isFinite(gain) ? gain : 0;
}

export function readTreeWindBumpStrength(data: DataView, binding: number) {
  const { bufferTableOffset, bumpStrengthOffset } = treeWindCutout;
  const table = systemReference(data, binding + bufferTableOffset, 8);
  const constants = systemReference(
    data,
    table,
    bumpStrengthOffset + Float32Array.BYTES_PER_ELEMENT,
  );
  const strength = constants < 0 ? 1 : data.getFloat32(constants + bumpStrengthOffset, true);
  return Number.isFinite(strength) ? strength : 1;
}

export function authoredCollision(
  data: DataView,
  reference: number,
  placement: Placement,
): NonNullable<StreetChunk["collision"]> {
  const at = pointer(data, reference, system, 0xd8);
  const vertexCount = data.getUint32(at + 0xd0, true),
    faceCount = data.getUint32(at + 0xd4, true);
  if (data.getUint8(at + 0x10) !== 4 || !vertexCount || vertexCount > 0x8000 || !faceCount)
    throw new Error("Invalid gameplay collision bound.");
  const polygonStart = pointer(data, at + 0x88, system, 16 * faceCount);
  const vertexStart = pointer(data, at + 0xb0, system, 6 * vertexCount);
  const f = (field: number, axis: number) => data.getFloat32(at + field + 4 * axis, true);
  const vertices = new Float32Array(vertexCount * 3),
    indices = new Uint32Array(faceCount * 3);
  const bounds = emptyBounds();
  const transform = placedVertex(placement, placement.position);
  for (let i = 0; i < vertexCount; i++) {
    const local = ([0, 1, 2] as const).map((axis) => {
      const step = f(0x90, axis);
      const value = f(0xa0, axis) + step * data.getInt16(vertexStart + 6 * i + 2 * axis, true);
      if (!Number.isFinite(value) || step <= 0)
        throw new Error("Invalid gameplay collision vertex.");
      bounds[axis] = Math.min(bounds[axis], value);
      bounds[axis + 3] = Math.max(bounds[axis + 3], value);
      return value;
    });
    vertices.set(transform(local[0], local[1], local[2]), 3 * i);
  }
  for (let axis = 0; axis < 3; axis++) {
    if (
      !(
        Math.abs(bounds[axis] - f(0x30, axis)) < 0.002 &&
        Math.abs(bounds[axis + 3] - f(0x20, axis)) < 0.002
      )
    )
      throw new Error("Gameplay collision vertices disagree with their source bounds.");
  }
  for (let i = 0; i < faceCount; i++)
    for (let c = 0; c < 3; c++) {
      const index = data.getUint16(polygonStart + 16 * i + 4 + 2 * c, true) & 0x7fff;
      if (index >= vertexCount) throw new Error("Invalid gameplay collision face.");
      indices[3 * i + c] = index;
    }
  return { vertices, indices };
}

export function colorBinding(data: DataView, material: number, slot = 0) {
  if (material < 0) return null;
  const slots = systemReference(data, material + 0x10, 8 * (slot + 1));
  if (slots < 0) return null;
  const texture = systemReference(data, slots + slot * 8, 0x38);
  return textureDescriptorKey(data, texture);
}

export function textureDescriptorKey(data: DataView, texture: number) {
  if (texture < 0) return null;
  const rowPointer = systemReference(data, texture + 0x30, 16);
  const entry = rowPointer - 16;
  if (
    entry < 0 ||
    data.getBigUint64(entry, true) !== 6n ||
    systemReference(data, entry + 16, 0) !== entry + 5
  )
    return null;
  return (
    "0x" +
    data
      .getBigUint64(entry + 24, true)
      .toString(16)
      .padStart(16, "0")
  );
}

export function reflectedColorBinding(
  data: DataView,
  material: number,
  parameter: number,
  fallback?: number,
) {
  const reflection = systemReference(data, material + 0x20, 8);
  if (reflection >= 0) {
    const count = data.getUint8(reflection + 1);
    for (let i = 0, at = reflection + 8; i < count && at + 8 <= data.byteLength; i++, at += 8) {
      if (data.getUint32(at, true) !== parameter) continue;
      const slot = data.getUint32(at + 4, true) / 4;
      if (Number.isInteger(slot) && slot < 32) return colorBinding(data, material, slot);
    }
  }
  return fallback === undefined ? null : colorBinding(data, material, fallback);
}

export function dpmUv3WeightMask(data: DataView, material: number) {
  const buffers = systemReference(data, material + 8, 16);
  const constants =
    buffers < 0 ? -1 : systemReference(data, buffers + 8, dpm.maskAndTintSampling + 8);
  if (
    constants < 0 ||
    data.getFloat32(constants + dpm.maskAndTintSampling, true) !== dpm.tertiaryUv ||
    data.getFloat32(constants + dpm.maskAndTintSampling + 4, true) !== dpm.repeatMaskSampling
  )
    return;
  const mask = reflectedColorBinding(data, material, layerWeightMaskBindingHash);
  if (mask) return terrainWeightPrefix + mask;
}

export function readTerrainSurfaceNormal(
  data: DataView,
  material: number,
  read: (offset: number) => Readonly<TerrainLayers["primary"]>,
  fixedPrimary = false,
): TerrainLayers["surfaceNormal"] {
  const id = colorBinding(data, material, terrainSurfaceNormal.slot);
  if (!id) return;
  const [uv, sampler] = read(terrainSurfaceNormal.sampling);
  const transform = read(terrainSurfaceNormal.transform);
  const strengths = read(terrainSurfaceNormal.strengths);
  if (
    (uv !== 1 && uv !== 2 && uv !== 3) ||
    !Number.isFinite(sampler) ||
    !transform.every(Number.isFinite) ||
    !strengths.every(Number.isFinite) ||
    !strengths.some((gain) => gain > 0)
  )
    return;
  return {
    texture: terrainNormalPrefix + id,
    uv,
    transform: [...transform],
    strengths: [...strengths],
    repeat: sampler <= 0,
    inset: sampler > 1,
    usePrimary: fixedPrimary || uv === 1,
  };
}

export function terrainLayers(
  data: DataView,
  material: number,
  vertexWeights: boolean,
  hasGroundAtlas: boolean,
  placement: Placement,
  mode?: "local-dpm" | "standalone-dpm",
): TerrainLayers | undefined {
  if (material < 0) return;
  const effect = data.getUint32(material, true);
  const mixedProjected = effect === mixedProjectedGroundEffect && hasGroundAtlas;
  const localDpm = mode === "local-dpm";
  const buffers = systemReference(data, material + 8, 16);
  const constants = buffers < 0 ? -1 : systemReference(data, buffers + 8, 0x120);
  if (constants < 0) return;
  const vec = (offset: number): TerrainLayers["primary"] => [
    data.getFloat32(constants + offset, true),
    data.getFloat32(constants + offset + 4, true),
    data.getFloat32(constants + offset + 8, true),
    data.getFloat32(constants + offset + 12, true),
  ];
  const selectors = vec(dpm.layerUv);
  const [maskUV, maskSampling, tintUV, tintSampling] = vec(dpm.maskAndTintSampling);
  // On these SPX cells the weight map repeats on UV3 while the
  // sector tint reads clamped UV0. Only the inset sampler shrinks UV0.
  const clampedPrimaryTint =
    maskUV === dpm.tertiaryUv &&
    maskSampling === dpm.repeatMaskSampling &&
    tintUV === dpm.primaryUv &&
    tintSampling === 1;
  const spx =
    effect === spxUV3LandscapeEffect ||
    (effect === projectedRoadEffect && hasGroundAtlas && clampedPrimaryTint);
  const channels = vec(dpm.sectorReroute);
  // A local four-layer cell between projected spans may also repeat
  // both maps on UV3. Keep sector composition for any rerouted weight.
  const localRepeatTint =
    hasGroundAtlas &&
    effect === vertexBlendedGroundEffect &&
    maskUV === dpm.tertiaryUv &&
    maskSampling === dpm.repeatMaskSampling &&
    tintUV === dpm.tertiaryUv &&
    tintSampling === dpm.repeatMaskSampling &&
    channels.every((channel) => channel === 0) &&
    selectors.every((uv) => uv === dpm.primaryUv || uv === dpm.secondaryUv);
  const cellDpm =
    hasGroundAtlas &&
    effect === vertexBlendedGroundEffect &&
    (clampedPrimaryTint || localRepeatTint);
  const standaloneDpm =
    cellDpm ||
    (mode === "standalone-dpm" && !hasGroundAtlas && standaloneDpmGroundEffects.has(effect));
  if (
    (spx || cellDpm) &&
    systemReference(data, buffers + 8, spxUv3StaticLayout.tintCoverage + 16) !== constants
  )
    return;
  // The fixed-UV stage uses primary UVs for all four local layers. Its mask
  // selector still accepts UV3, which can share the layered parallax path.
  const fixedPrimaryPxm =
    effect === fixedUVLandscapeEffect &&
    hasGroundAtlas &&
    !vertexWeights &&
    maskUV === dpm.tertiaryUv &&
    selectors.every((value) => value === dpm.primaryUv) &&
    channels.every((value) => value === 0);
  // The uber pass can carry the same UV3 controls on a terrain cell.
  // Even past the displacement range it selects two signed tangent frames
  // and reads both tints from the PXM layout.
  const uberPxm =
    effect === uberGroundEffect &&
    hasGroundAtlas &&
    !vertexWeights &&
    maskUV === dpm.tertiaryUv &&
    maskSampling === dpm.repeatMaskSampling &&
    selectors.every((uv) => uv === dpm.primaryUv || uv === dpm.secondaryUv) &&
    channels.every((value) => value === 0);
  const pxm = effect === parallaxUv3GroundEffect || fixedPrimaryPxm || uberPxm;
  if (uberGroundEffects.has(effect) || mixedProjected || spx || pxm || standaloneDpm) {
    const parameters = systemReference(data, material + 0x20, 8 + 17 * 8);
    if (vertexWeights || parameters < 0 || data.getUint8(parameters + 1) < 17) return;
    // These terrain passes bind the same layer layout despite the extra
    // samplers in the uber shader. Require the reflected texture roles.
    for (const [slot, hash] of layerProjectionBindingSlots) {
      const at = parameters + 8 + slot * 8;
      if (data.getUint32(at, true) !== hash || data.getUint32(at + 4, true) !== slot * 4) return;
    }
  } else if (
    !layeredGroundEffects.has(effect) ||
    (vertexWeights && effect === sectorBlendedGroundEffect)
  )
    return;
  if (
    !pxm &&
    channels.some((value) => value !== 0) &&
    (!mixedProjected || channels.some((value) => value !== 0 && value !== 1))
  )
    return;
  const primary = vec(dpm.primaryTransform);
  const dpmFields = localDpm || pxm || standaloneDpm ? readDpmTerrainFields(vec) : undefined;
  if (
    standaloneDpm &&
    (!dpmFields ||
      dpmFields.reroute.some((weight) => weight !== 0) ||
      maskUV !== dpm.tertiaryUv ||
      maskSampling !== dpm.repeatMaskSampling ||
      (vec(dpm.tintAmount).some((weight) => weight !== 0) &&
        ((tintUV !== dpm.primaryUv && tintUV !== dpm.tertiaryUv) ||
          (tintSampling !== 0 && tintSampling !== 1))))
  )
    return;
  if (
    localDpm &&
    (!dpmFields ||
      dpmFields.reroute.some((weight) => weight !== 0) ||
      tintUV !== dpm.tertiaryUv ||
      (tintSampling !== 0 && tintSampling !== 1))
  )
    return;
  const mixedLocal = !cellDpm && effect === vertexBlendedGroundEffect && selectors.includes(2);
  if (
    mixedLocal &&
    (vertexWeights ||
      primary.join() !== "1,1,0,0" ||
      maskUV !== 1 ||
      maskSampling !== 0 ||
      systemReference(data, buffers + 8, 0x1b0) !== constants ||
      vec(0x150).some((value) => value !== 0) ||
      vec(0x190).join() !== "1,0,0,0" ||
      vec(0x1a0).join() !== "0,1,1,0")
  )
    return;
  // Keep the same sector colors on fixed-UV ground and its mixed-UV neighbors
  // when the strip material belongs to the projected sector layout.
  const sectorStrip =
    effect === fixedUVLandscapeEffect &&
    maskUV === 1 &&
    maskSampling === 1 &&
    tintUV === 1 &&
    tintSampling === 2;
  const mixedSector =
    mixedProjected ||
    (effect === sectorBlendedGroundEffect && (maskUV !== 1 || selectors.includes(2)));
  const localEffect = hasGroundAtlas && effect === sectorBlendedGroundEffect && mixedSector;
  const tintSamplingSupported = tintUV === 1 && tintSampling === 2;
  const primaryTintUV3 =
    hasGroundAtlas &&
    (effect === uv3LandscapeEffect || spx) &&
    maskUV === 3 &&
    maskSampling === 0 &&
    (tintSamplingSupported || (spx && clampedPrimaryTint));
  const [vertexFirst, complexVertexTint] = localEffect
    ? vec(0x160)
    : primaryTintUV3
      ? vec(0x180)
      : [0, 0];
  const [sectorWeight, tintAlpha, vertexAlpha] = localEffect
    ? vec(0x170)
    : primaryTintUV3
      ? vec(0x190)
      : [0, 0, 0];
  const nativeUV3Blend =
    primaryTintUV3 &&
    sectorWeight === 0 &&
    complexVertexTint === 0 &&
    [vertexFirst, tintAlpha, vertexAlpha].every((value) => value === 0 || value === 1);
  if (spx) {
    if (!nativeUV3Blend) return;
    if (vec(spxUv3StaticLayout.sectorTintAmount).every((value) => value === 0)) {
      // A zero sector tint can still leave active, alpha-masked vertex tint.
      // The road pass handles a uniform tint and parallax. Keep that route
      // unless a contributing primary layer needs its own vertex multiplier.
      const amounts = vec(spxUv3StaticLayout.vertexTintAmount);
      const scales = vec(spxUv3StaticLayout.vertexTintScale);
      if (
        vertexFirst !== 1 ||
        vertexAlpha !== 1 ||
        selectors.some((uv) => uv !== dpm.primaryUv) ||
        !scales.some((scale, i) => scale !== 1 && amounts[i] > 0)
      )
        return;
    }
  }
  const nativeLocalBlend =
    localEffect &&
    tintSamplingSupported &&
    ((maskUV === 3 && maskSampling === 0) || (maskUV === 1 && maskSampling === 1)) &&
    complexVertexTint === 0 &&
    [vertexFirst, tintAlpha, vertexAlpha].every((value) => value === 0 || value === 1);
  const nativeBlend = nativeLocalBlend || nativeUV3Blend;
  const projectedDetail = hasGroundAtlas && (sectorStrip || (mixedSector && !nativeLocalBlend));
  const vertexBlend =
    !vertexWeights &&
    (pxm ||
      (projectedDetail && mixedSector) ||
      nativeBlend ||
      mixedLocal ||
      effect === uberGroundEffect ||
      effect === dpmUberGroundEffect ||
      standaloneDpm ||
      effect === uv3LandscapeEffect);
  if (vertexWeights) {
    // Both tunnel variants share this vertex-weighted local blend.
    const [scaleU, scaleV, offsetU, offsetV] = primary;
    // These tiled layers have either zero offset or a whole number of repeats.
    if (
      (!localDpm &&
        (selectors.some((v) => v !== 1 && v !== 2) ||
          scaleU !== 128 ||
          scaleV !== 128 ||
          ((offsetU !== 0 || offsetV !== 0) && (offsetU !== 128 || offsetV !== 128)) ||
          vec(0x10).join() !== "1,1,0,0")) ||
      (maskUV !== 1 && maskUV !== 3) ||
      maskSampling !== 0 ||
      systemReference(data, buffers + 8, 0x1ac) !== constants ||
      vec(0x190).join() !== "1,0,0,0" ||
      vec(0x1a0)[2] !== 1
    )
      return;
  } else if (vertexBlend) {
    // The projected-color pass can also use the material's fixed UV1 mask.
    const fixedMask = (projectedDetail || nativeLocalBlend) && maskUV === 1 && maskSampling === 1;
    if (
      (maskSampling !== 0 && !fixedMask) ||
      (maskUV !== 1 && maskUV !== 3) ||
      (!pxm &&
        !standaloneDpm &&
        (selectors.some((v) => v !== 1 && v !== 2) || vec(0x10).join() !== "1,1,0,0"))
    )
      return;
  } else if (maskUV !== 1 || selectors.some((v) => v !== 1)) return;
  const slots = vertexWeights
    ? [14, 12, 9, 13, 4, 0, 5, 1]
    : mixedProjected
      ? [2, 14, 12, 9, 13]
      : [2, 14, 12, 9, 13, 4, 0, 5, 1];
  const ids = slots.map((slot) => colorBinding(data, material, slot));
  if (!ids.every((value): value is string => value !== null)) return;
  // The DFM/DM material has a shorter constant layout than the fixed-UV PXM effect.
  const tail = nativeLocalBlend ? -0x20 : 0;
  const field = (offset: number) => vec(offset + tail);
  const tintField = (offset: number) => field(offset - (pxm ? pxmControls.tintFieldShift : 0));
  const heightGain = field(0xf0),
    heightBias = field(0x100),
    powers = field(0x110);
  if (
    ![...primary, ...heightGain, ...heightBias, ...powers].every(Number.isFinite) ||
    primary[0] <= 0 ||
    primary[1] <= 0
  )
    return;
  for (let i = 0; i < 4; i++)
    powers[i] = 20 - 19 * Math.min(1, Math.max(0, (powers[i] - 0.2) / 0.57));
  const textures = ids.map((id, i) =>
    standaloneDpm && i === 0
      ? terrainRgbWeightPrefix + id
      : terrainTexturePrefix +
        (vertexWeights
          ? i < 4
            ? "diffuse"
            : "height"
          : i === 0
            ? "weights"
            : i < 5
              ? "color"
              : "height") +
        ":" +
        id,
  );
  const strength = vec(spxUv3StaticLayout.normalStrength);
  const lightingControl = (offset: number) => {
    if (!(pxm || spx) || systemReference(data, buffers + 8, offset + 16) !== constants) return;
    const lanes = vec(offset);
    return lanes.every(Number.isFinite) ? lanes : undefined;
  };
  const normalKeys = [15, 10, 11, 7].map((slot) => colorBinding(data, material, slot));
  const normals =
    strength.some((v) => v > 0) &&
    strength.every((v) => v >= 0 && v <= 4) &&
    normalKeys.every((key): key is string => key !== null)
      ? { strength, textures: normalKeys.map((key) => terrainTexturePrefix + "normal:" + key) }
      : undefined;
  let tint: TerrainLayers["tint"];
  const authoredTint =
    (vertexWeights || pxm || standaloneDpm) &&
    (tintSampling === 1 ||
      ((localDpm || pxm || standaloneDpm) && tintSampling === 0) ||
      (pxm && tintSampling === 2)) &&
    (tintUV === 1 || tintUV === 2 || tintUV === 3);
  if (
    !nativeBlend &&
    !projectedDetail &&
    (authoredTint ||
      ((tintUV === 1 || (effect === uv3LandscapeEffect && tintUV === 3)) &&
        (tintSampling === 0 || tintSampling === 2))) &&
    systemReference(data, buffers + 8, 0x1a8 + tail) === constants
  ) {
    const amount = tintField(dpm.tintAmount),
      mode = (
        dpmFields && !pxm
          ? dpmFields.tintMode.map((value) => Number(value === dpm.multiplyTint))
          : tintField(dpm.tintMode)
      ) as TerrainLayers["primary"],
      scale = tintField(0x140);
    const maskAlpha = tintField(0x1a0)[1];
    const key = colorBinding(data, material, 16);
    if (
      key &&
      amount.some((v) => v > 0) &&
      amount.every((v) => v >= 0 && v <= 1) &&
      mode.every((v) => (authoredTint ? v >= 0 && v <= 1 : v === 0 || v === 1)) &&
      scale.every((v) => Number.isFinite(v) && v >= 0) &&
      (maskAlpha === 0 || maskAlpha === 1)
    )
      tint = {
        texture: terrainTexturePrefix + "tint:" + key,
        // The mask, sector tint and normal map have independent samplers.
        repeat: (pxm || spx || localDpm || standaloneDpm) && tintSampling === 0 ? true : undefined,
        uv: tintUV === 2 || tintUV === 3 ? tintUV : undefined,
        inset: tintSampling === 2,
        maskAlpha: maskAlpha === 1,
        mode,
        scale,
        amount,
      };
  }
  let vertexTint: TerrainLayers["vertexTint"];
  if (!nativeBlend && !projectedDetail && systemReference(data, buffers + 8, 0x1ac) === constants) {
    const [beforeSector, overlay] = tintField(0x190),
      maskAlpha = tintField(0x1a0)[2];
    const mode = tintField(0x160),
      scale = tintField(0x170),
      amount = tintField(0x180);
    const sectorMode = tintField(dpm.tintMode),
      sectorAmount = tintField(dpm.tintAmount);
    if (
      overlay === 0 &&
      (beforeSector === 0 || beforeSector === 1) &&
      (maskAlpha === 0 || maskAlpha === 1) &&
      mode.every((v) => v === 0 || v === 1) &&
      scale.every((v) => Number.isFinite(v) && v >= 0) &&
      amount.some((v) => v > 0) &&
      amount.every((v) => v >= 0 && v <= 1) &&
      sectorAmount.every(Number.isFinite)
    ) {
      const invertAlpha = sectorMode.map((v, i) =>
        (dpmFields ? v !== dpm.multiplyTint : v === 0) && sectorAmount[i] > 0 ? 1 : 0,
      ) as TerrainLayers["primary"];
      vertexTint = {
        beforeSector: beforeSector === 1,
        maskAlpha: maskAlpha === 1,
        invertAlpha,
        mode,
        scale,
        amount,
      };
    }
  }
  let detail: TerrainLayers["detail"];
  if (nativeBlend) {
    const mode = field(0x120),
      scale = field(0x130),
      amount = field(0x140);
    const vertexMode = field(0x150),
      vertexScale = field(0x160),
      vertexAmount = field(0x170);
    if (
      [...mode, ...vertexMode].some((value) => value !== 0 && value !== 1) ||
      [...scale, ...vertexScale].some((value) => !Number.isFinite(value) || value < 0) ||
      [...amount, ...vertexAmount].some((value) => !(value >= 0 && value <= 1))
    )
      return;
    if (amount.some((value) => value > 0)) {
      const key = colorBinding(data, material, 16);
      if (!key) return;
      tint = {
        texture: terrainTexturePrefix + "tint:" + key,
        inset: tintSampling > 1,
        maskAlpha: tintAlpha === 1,
        mode,
        scale,
        amount,
      };
    }
    const invertAlpha = mode.map((value, i) =>
      Number(value === 0 && amount[i] > 0),
    ) as TerrainLayers["primary"];
    vertexTint = {
      beforeSector: vertexFirst === 1,
      maskAlpha: vertexAlpha === 1,
      invertAlpha,
      mode: vertexMode,
      scale: vertexScale,
      amount: vertexAmount,
    };
  }
  // The UV3 and fixed-primary parallax variants sample a second frequency
  // at the displaced UV. The larger uber family has independent controls.
  if (
    (spx || effect === parallaxUv3GroundEffect || fixedPrimaryPxm) &&
    systemReference(data, buffers + 8, spxUv3StaticLayout.minimumConstantsBytes) === constants
  ) {
    const slices = vec(spxUv3StaticLayout.detailSlices);
    const scales = slices.map((_, i) =>
      vec(spxUv3StaticLayout.detailLayer + i * spxUv3StaticLayout.detailLayerBytes),
    );
    detail = terrainAtlasDetail(data, material, buffers, slices, scales, "parallax", placement);
  }
  if (nativeLocalBlend) {
    const slots = systemReference(data, material + 0x10, 7 * 8);
    const small = systemReference(data, buffers, 0x58);
    if (
      small >= 0 &&
      slots >= 0 &&
      data.getBigUint64(slots + 6 * 8, true) === 0n &&
      systemReference(data, buffers + 8, 0x230) === constants
    ) {
      const nearestEven = (value: number) => {
        const lower = Math.floor(value);
        return value - lower === 0.5 && lower % 2 === 0 ? lower : Math.round(value);
      };
      const slices = vec(0x1e0).map(nearestEven);
      const scales = [0x1f0, 0x200, 0x210, 0x220].map(vec);
      const strength = [0, 0x1c, 0x38, 0x54].map((at, i) =>
        scales[i][0] > 0 || scales[i][1] > 0 ? data.getFloat32(small + at, true) : 0,
      ) as TerrainLayers["primary"];
      const [x, , , y, , , z] = placementMatrix(placement, placement.position),
        basis = Math.hypot(x, y, z);
      if (
        Number.isFinite(basis) &&
        basis > 0 &&
        slices.every((slice) => slice >= 0 && slice < 32) &&
        scales.every(
          ([a, b, u, v]) =>
            [a, b].every((value) => value >= 0 && value <= 1) &&
            u > 0 &&
            v > 0 &&
            Number.isFinite(u * v),
        ) &&
        strength.some((value) => value > 0) &&
        strength.every((value) => value >= 0 && value <= 1)
      ) {
        const textures = slices.map((slice) => detailAtlasSlicePrefix + slice) as NonNullable<
          TerrainLayers["detail"]
        >["textures"];
        detail = {
          textures,
          strength,
          u: scales.map((scale) => scale[2] * basis) as TerrainLayers["primary"],
          v: scales.map((scale) => scale[3] * basis) as TerrainLayers["primary"],
        };
      }
    }
  }
  if (
    ((mixedLocal || vertexWeights) && !vertexTint) ||
    ((vertexWeights || standaloneDpm) && !tint && vec(dpm.tintAmount).some((v) => v !== 0))
  )
    return;
  const secondary = selectors.map((value, layer) =>
    dpmFields ? Number((dpmFields.primaryMask & (1 << layer)) === 0) : value - 1,
  ) as TerrainLayers["primary"];
  const sectorHeightBlend =
    !vertexWeights && (effect === dpmUberGroundEffect || effect === vertexBlendedGroundEffect);
  let parallax: TerrainLayers["parallax"];
  if (spx) {
    // SPX uses its own tint layout and a single weighted height correction.
    // Preserve the four local layers if the optional control is unavailable.
    const control = colorBinding(data, material, spxUv3StaticLayout.displacementControlSlot);
    const center = vec(spxUv3StaticLayout.displacementCenter);
    const depthScale = vec(spxUv3StaticLayout.displacementRefine);
    if (
      control &&
      center.every((value) => value >= 0 && value <= 1) &&
      depthScale.every((value) => Number.isFinite(value) && value >= 0) &&
      depthScale.some((value) => value > 0)
    )
      parallax = { control: terrainParallaxControlPrefix + control, center, depthScale };
  } else if (pxm) {
    const control = colorBinding(data, material, pxmControls.controlSlot);
    const center = vec(pxmControls.center),
      depthScale = vec(pxmControls.depthScale);
    if (
      !dpmFields ||
      !control ||
      // PXM shifts the tint controls one vector earlier. An untinted layer
      // still has valid height, color and vertex blending inputs.
      (!tint && tintField(dpm.tintAmount).some((weight) => weight !== 0)) ||
      !vertexTint ||
      ![...center, ...depthScale].every(Number.isFinite)
    )
      return;
    parallax = {
      control: terrainParallaxControlPrefix + control,
      center,
      depthScale,
      fixedPrimary: fixedPrimaryPxm ? true : undefined,
    };
  }
  return {
    textures,
    primary: dpmFields?.primary ?? (vertexWeights ? [128, 128, 0, 0] : primary),
    secondaryTransform: dpmFields?.secondary,
    sectorReroute: pxm ? dpmFields?.reroute : undefined,
    parallax,
    heightGain,
    heightBias,
    powers,
    tint,
    vertexTint,
    normals,
    vertexWeightUV: vertexWeights ? secondary : undefined,
    layerUV: vertexBlend ? secondary : undefined,
    projectedDetail: projectedDetail ? true : undefined,
    nativeLocalBlend: nativeBlend ? true : undefined,
    spxLocal: spx ? true : undefined,
    surfaceNormal:
      (pxm || spx) && normals
        ? readTerrainSurfaceNormal(data, material, vec, fixedPrimaryPxm)
        : undefined,
    grazingRoughness: lightingControl(spxUv3StaticLayout.grazingRoughness),
    transmission: lightingControl(spxUv3StaticLayout.transmission),
    reliefScale: parallax ? lightingControl(pxmControls.reliefScale) : undefined,
    reliefBias: parallax ? lightingControl(pxmControls.reliefBias) : undefined,
    sectorHeightBlend: sectorHeightBlend ? true : undefined,
    detail,
    vertexBlend: vertexBlend ? true : undefined,
    maskUV: vertexBlend && maskUV === 3 ? 3 : undefined,
    standaloneDpm: standaloneDpm ? true : undefined,
  };
}

export function twoLayerDecal(
  data: DataView,
  material: number,
  packed: string | null,
  ground: boolean,
):
  | { primary: string; layers: DecalLayers; retroBlend?: number; retroPrimaryUV0?: true }
  | undefined {
  const effect = material >= 0 ? data.getUint32(material, true) : 0;
  if (
    (reflectedGroundDecals.has(effect) || layeredSurfaceDecals.has(effect)) &&
    data.getUint32(material + 4, true) === 0x6d657461
  ) {
    const parameters = systemReference(data, material + 0x20, 72);
    if (parameters < 0 || data.getUint8(parameters) !== 1 || data.getUint8(parameters + 1) < 8)
      return;
    const matches = (slot: number, hash: number) =>
      data.getUint32(parameters + 8 + 8 * slot, true) === hash &&
      data.getUint32(parameters + 12 + 8 * slot, true) === 4 * slot;
    if (layeredSurfaceDecals.has(effect) && !matches(0, layerTwoMaterialABindingHash)) return;
    if (!matches(7, layerOneDiffuseBindingHash) || !matches(2, layerTwoDiffuseBindingHash)) return;
    const primary = colorBinding(data, material, 7),
      secondary = colorBinding(data, material, 2);
    if (primary && secondary) return { primary, layers: [secondary] };
    return;
  }
  if (material >= 0 && data.getUint32(material, true) === retroDecalEffect) {
    const control = colorBinding(data, material, 11);
    const constants = systemReference(data, material + 8, 8);
    const c = constants < 0 ? -1 : systemReference(data, constants, 0x128);
    if (c < 0) return;
    const f = (offset: number) => data.getFloat32(c + offset, true);
    const primary = reflectedColorBinding(data, material, layerOneDiffuseBindingHash);
    const secondary = reflectedColorBinding(data, material, layerTwoDiffuseBindingHash);
    if (!primary || !secondary || !control) return;
    // Same-coordinate lane paint uses the two diffuse layers and their
    // vertex blend. The material-A block is never a visible paint color.
    if (control === "0xc15d09760dac448e" && f(0x14) === 1 && f(0x100) === 1)
      return { primary, layers: [secondary] };
    if (!retroDecalControls.has(control)) return;
    const primaryUV0 = ground && f(0x14) === 1 && f(0x48) === 2;
    if (
      (!primaryUV0 && (f(0x14) !== 2 || f(0x48) !== 1)) ||
      [0x50, 0x54, 0x74, 0x88, 0x98].some((offset) => f(offset) !== 1) ||
      [0x80, 0x84, 0x8c, 0x94, 0x9c, 0x120, 0x124].some((offset) => f(offset) !== 0)
    )
      return;
    const sharpness = f(0x90);
    // This paint permutation reverses the two diffuse UV selectors while
    // keeping the control sample on the primary UV stream.
    if (primaryUV0 && sharpness === 0.25 && f(0x100) === 1)
      return {
        primary,
        layers: [secondary, control],
        retroBlend: 1 / (sharpness * sharpness),
        retroPrimaryUV0: true,
      };
    if (!primaryUV0 && (sharpness === Math.fround(0.3) || sharpness === Math.fround(0.36)))
      return { primary, layers: [secondary, control], retroBlend: 1 / (sharpness * sharpness) };
    return;
  }
  if (effect !== controlledLayeredDecalEffect || packed !== "0x793537a81856c06a") return;
  const reflection = systemReference(data, material + 0x20, 72);
  if (
    reflection < 0 ||
    data.getUint32(reflection + 8 + 2 * 8, true) !== layerTwoDiffuseBindingHash ||
    data.getUint32(reflection + 8 + 7 * 8, true) !== layerOneDiffuseBindingHash
  )
    return;
  const constants = systemReference(data, material + 8, 8);
  const c = constants < 0 ? -1 : systemReference(data, constants, 0x130);
  if (
    c < 0 ||
    data.getFloat32(c + 0x14, true) !== 1 ||
    data.getFloat32(c + 0x4c, true) !== 1 ||
    data.getFloat32(c + 0x50, true) !== 1 ||
    data.getFloat32(c + 0x54, true) !== 1 ||
    data.getFloat32(c + 0x7c, true) !== 0 ||
    data.getFloat32(c + 0x80, true) !== 0 ||
    data.getFloat32(c + 0x84, true) !== 0 ||
    data.getFloat32(c + 0x88, true) !== 1 ||
    data.getFloat32(c + 0x8c, true) !== 0 ||
    data.getFloat32(c + 0x90, true) !== 0.5 ||
    data.getFloat32(c + 0x9c, true) !== 0 ||
    data.getFloat32(c + 0x128, true) !== 0 ||
    data.getFloat32(c + 0x12c, true) !== 0
  )
    return;
  const primary = colorBinding(data, material, 7),
    secondary = colorBinding(data, material, 2);
  if (!primary || !secondary || colorBinding(data, material, 11) !== roadDecalControl) return;
  const layers: DecalLayers = [secondary, roadDecalControl];
  return { primary, layers };
}

export function sharedDecalDiffuse(data: DataView, material: number, packed: string | null) {
  if (
    material < 0 ||
    packed !== "0xa783d1d19cba9f92" ||
    data.getUint32(material, true) !== layeredObjectDecalEffect
  )
    return;
  const constants = systemReference(data, material + 8, 8);
  const c = constants < 0 ? -1 : systemReference(data, constants, 0x6c);
  if (
    c < 0 ||
    [0x14, 0x44, 0x48, 0x4c, 0x68].some((offset) => data.getFloat32(c + offset, true) !== 1)
  )
    return;
  const primary = colorBinding(data, material, 7);
  if (primary && primary === colorBinding(data, material, 2)) return primary;
}

export function roadLayers(
  data: DataView,
  material: number,
  ground = false,
  opaqueWeights = false,
  elevated = false,
  zeroAuxiliary?: () => boolean,
  hasAtlas = false,
  placement?: Placement,
): RoadLayers | undefined {
  if (material < 0) return;
  const effect = data.getUint32(material, true);
  if (effect !== projectedRoadEffect && !(ground && effect === spxUV3LandscapeEffect)) return;
  if (elevated) {
    const reflection = systemReference(data, material + 0x20, 8 + 15 * 8);
    if (
      reflection < 0 ||
      data.getUint8(reflection + 1) < 15 ||
      !layerProjectionBindingSlots.every(
        ([slot, hash]) =>
          data.getUint32(reflection + 8 + slot * 8, true) === hash &&
          data.getUint32(reflection + 12 + slot * 8, true) === slot * 4,
      )
    )
      return;
  }
  const mask = opaqueWeights ? null : colorBinding(data, material, 2);
  if (!opaqueWeights && (!mask || (!ground && !readableRoadMasks.has(mask)))) return;
  const shaders = [14, 12, 9, 13].map((slot) => colorBinding(data, material, slot));
  if (!shaders.every((id): id is string => id !== null)) return;
  const [red, green, blue, residual] = ground
    ? shaders.map((id) => roadSurfacePrefix + id)
    : shaders;
  const buffers = systemReference(data, material + 8, 16);
  if (buffers < 0) return;
  const constants = systemReference(data, buffers + 8, 0x120);
  if (constants < 0) return;
  const vec = (offset: number) =>
    [0, 4, 8, 12].map((i) =>
      data.getFloat32(constants + offset + i, true),
    ) as RoadLayers["primary"];
  const projection = vec(0x70).join();
  const sampleControls = vec(0x90);
  const sampling = sampleControls.join();
  const [colorUV, sectorNormalSampling, sampleZ, sampleW] = sampleControls;
  // Opaque vertex weights with no auxiliary layer can supply the base color.
  const elevatedVertexBlend =
    elevated &&
    opaqueWeights &&
    projection === elevatedRoadUv3TintProjection &&
    zeroAuxiliary?.() === true;
  // The inset sector tint is already baked into the projected color. Use the
  // authored tiled layers for close-up detail and retain that sector color.
  const projectedUV3 =
    ground &&
    // The ordinary SPX effect tests the second selector separately for its
    // sector-normal UV inset and sampler. The atlas color route does not read
    // that normal, so changing either normal test leaves its color inputs valid.
    ((effect === projectedRoadEffect &&
      (projection === "3,0,1,1" || projection === "3,0,1,2") &&
      colorUV === 1 &&
      Number.isFinite(sectorNormalSampling) &&
      sampleZ === 0 &&
      sampleW === 0) ||
      (effect === spxUV3LandscapeEffect && projection === "3,0,1,2" && sampling === "3,0,0,0"));
  // Local roads with an active sector tint can use the atlas for paint and
  // the authored four layers for detail. This variant samples its mask on UV0.
  const projectedUV0 =
    ground &&
    !elevated &&
    hasAtlas &&
    effect === projectedRoadEffect &&
    projection === "1,0,1,0" &&
    sampling === "1,0,0,0" &&
    systemReference(data, buffers + 8, 0x1a0) === constants &&
    vec(0x130).every((value) => value === 1) &&
    vec(0x150).every((value) => value === 1) &&
    vec(0x190).join() === "0,1,1,0" &&
    Boolean(colorBinding(data, material, 16)) &&
    zeroAuxiliary?.() === true;
  const projectedColor = projectedUV3 || projectedUV0;
  const authoredMaskUV3 =
    ground && effect === projectedRoadEffect && projection === "3,0,1,0" && sampling === "1,0,0,0";
  const authoredMaskUV1 =
    ground &&
    !elevated &&
    effect === projectedRoadEffect &&
    projection === "2,0,1,0" &&
    sampling === "1,0,0,0" &&
    vec(0x80).join() === "1,1,0,0" &&
    zeroAuxiliary?.() === true;
  // The local UV0 road binds every height lane, including zero cutoffs.
  const authoredMaskUV0 =
    ground &&
    !elevated &&
    effect === projectedRoadEffect &&
    projection === "1,0,1,0" &&
    sampling === "1,0,0,0" &&
    systemReference(data, buffers + 8, 0x1a0) === constants &&
    vec(0x80).join() === "1,1,0,0" &&
    vec(0x190).join() === "0,1,0,0" &&
    vec(0x100).some((value) => value > 0) &&
    zeroAuxiliary?.() === true;
  const maskUV = opaqueWeights
    ? undefined
    : authoredMaskUV1
      ? 1
      : projectedUV3 || authoredMaskUV3
        ? 3
        : undefined;
  const localVertexColor =
    projectedUV3 &&
    !elevated &&
    effect === spxUV3LandscapeEffect &&
    systemReference(data, buffers + 8, 0x19c) === constants &&
    vec(0x20).every((value) => value === 1) &&
    vec(0x140).every((value) => value === 0) &&
    [0x160, 0x170].every((offset) => vec(offset).every((value) => value === 1)) &&
    data.getFloat32(constants + 0x180, true) === 1 &&
    data.getFloat32(constants + 0x184, true) === 0 &&
    zeroAuxiliary?.() === true;
  const heightSlots = [4, 0, 5, 1];
  const projectedHeight =
    projectedUV0 && heightSlots.every((slot) => colorBinding(data, material, slot));
  const authoredHeight =
    projectedHeight ||
    localVertexColor ||
    authoredMaskUV0 ||
    authoredMaskUV1 ||
    (authoredMaskUV3 && !elevated && zeroAuxiliary?.() === true);
  let tint: RoadLayers["tint"];
  if (ground && effect === projectedRoadEffect && projection === "1,0,1,1") {
    if (
      systemReference(data, buffers + 8, 0x160) !== constants ||
      vec(0x130).some((value) => value !== 1)
    )
      return;
    const key = colorBinding(data, material, 16),
      scale = vec(0x140),
      amount = vec(0x150);
    if (
      !key ||
      scale.some((value) => !(value >= 0 && value <= 4)) ||
      amount.some((value) => !(value >= 0 && value <= 1))
    )
      return;
    tint = { texture: roadTintPrefix + key, scale, amount };
  } else if (
    !projectedColor &&
    !authoredMaskUV3 &&
    !authoredMaskUV1 &&
    !elevatedVertexBlend &&
    projection !== "1,0,1,0"
  )
    return;
  if (
    authoredHeight &&
    !localVertexColor &&
    systemReference(data, buffers + 8, 0x19c) === constants &&
    [0x120, 0x130, 0x150, 0x160].every((offset) => vec(offset).every((value) => value === 1)) &&
    data.getFloat32(constants + 0x180, true) === 1 &&
    data.getFloat32(constants + 0x184, true) === 0 &&
    data.getFloat32(constants + 0x194, true) === 1 &&
    data.getFloat32(constants + 0x198, true) === 0
  ) {
    const key = colorBinding(data, material, 16),
      amount = vec(0x140),
      vertexAmount = vec(0x170);
    if (key && [...amount, ...vertexAmount].every((value) => value >= 0 && value <= 1))
      tint = {
        texture: roadSurfaceTintPrefix + key,
        scale: [1, 1, 1, 1],
        amount,
        surfaceAlpha: true,
        vertexAmount,
      };
  }
  if (
    projectedHeight &&
    vec(0x120).every((value) => value === 1) &&
    data.getFloat32(constants + 0x180, true) === 1 &&
    data.getFloat32(constants + 0x184, true) === 0
  ) {
    const key = colorBinding(data, material, 16),
      amount = vec(0x140),
      vertexAmount = vec(0x170),
      vertexScale = vec(0x160);
    if (
      key &&
      [...amount, ...vertexAmount].every((value) => value >= 0 && value <= 1) &&
      vertexScale.every((value) => value >= 0 && value <= 4)
    )
      tint = {
        texture: roadSurfaceTintPrefix + key,
        scale: [1, 1, 1, 1],
        amount,
        surfaceAlpha: true,
        vertexAmount,
        vertexScale,
      };
  }
  let detail: RoadLayers["detail"];
  let normals: RoadLayers["normals"];
  // Local UV3 SPX uses the same four normal inputs as the projected pass.
  // The mesh reader validates the tangent frames before retaining them.
  if (projectedHeight || localVertexColor) {
    const keys = spxUv3StaticLayout.normalSlots.map((slot) => colorBinding(data, material, slot));
    const strength = vec(spxUv3StaticLayout.normalStrength);
    if (
      keys.every((key): key is string => Boolean(key)) &&
      strength.every((value) => value >= 0 && value <= 4)
    )
      normals = {
        textures: keys.map((key) => terrainTexturePrefix + "normal:" + key) as NonNullable<
          RoadLayers["normals"]
        >["textures"],
        strength,
      };
  }
  if (
    (authoredHeight || projectedUV0) &&
    placement &&
    systemReference(data, buffers + 8, 0x250) === constants &&
    (localVertexColor ||
      authoredMaskUV0 ||
      authoredMaskUV1 ||
      projectedUV0 ||
      vec(0xc0).every((value) => value === 0))
  ) {
    const slots = systemReference(data, material + 0x10, 7 * 8);
    const small = systemReference(data, buffers, 0x58);
    // This effect's empty slot six resolves the shared mapdetail_atlas.
    if (slots >= 0 && data.getBigUint64(slots + 6 * 8, true) === 0n && small >= 0) {
      const slices = vec(0x200);
      const scales = [0x210, 0x220, 0x230, 0x240].map(vec);
      const strength = [0, 0x1c, 0x38, 0x54].map((offset, i) =>
        scales[i][1] > 0 ? data.getFloat32(small + offset, true) : 0,
      ) as RoadLayers["primary"];
      const [x, , , y, , , z] = placementMatrix(placement, placement.position),
        basis = Math.hypot(x, y, z);
      if (
        Number.isFinite(basis) &&
        basis > 0 &&
        slices.every((slice) => Number.isInteger(slice) && slice >= 0 && slice < 32) &&
        scales.every(
          ([first, second, u, v]) =>
            first === 0 &&
            (localVertexColor ? second >= 0 && second <= 1 : second === 1) &&
            Number.isFinite(basis * u) &&
            basis * u > 0 &&
            Number.isFinite(basis * v) &&
            basis * v > 0,
        ) &&
        strength.every((value) => value >= 0 && value <= 1)
      ) {
        detail = {
          textures: slices.map((slice) => detailAtlasSlicePrefix + slice) as NonNullable<
            RoadLayers["detail"]
          >["textures"],
          u: scales.map((scale) => scale[2] * basis) as RoadLayers["primary"],
          v: scales.map((scale) => scale[3] * basis) as RoadLayers["primary"],
          strength,
          normalStrength:
            authoredMaskUV0 || projectedUV0
              ? (scales.map((scale) => scale[1]) as RoadLayers["primary"])
              : undefined,
        };
      }
    }
  }
  const cutoff = vec(0x100),
    gain = vec(0xf0);
  let height: RoadLayers["height"];
  if (authoredHeight || cutoff.some((v) => v !== 0) || gain.some((v) => v !== 1)) {
    if (!ground || cutoff.some((v) => !(v >= 0 && v <= 1)) || gain.some((v) => !(v >= 0 && v <= 8)))
      return;
    const textures = heightSlots.map((slot, i) => {
      const key =
        authoredHeight || (cutoff[i] > 0.01 && gain[i] > 0)
          ? colorBinding(data, material, slot)
          : null;
      return key ? roadHeightPrefix + key : null;
    }) as NonNullable<RoadLayers["height"]>["textures"];
    if (textures.some((key, i) => (authoredHeight || (cutoff[i] > 0.01 && gain[i] > 0)) && !key))
      return;
    // The projected sector remains available while the extra maps stream in.
    height = {
      textures,
      gain,
      cutoff,
      authored: authoredHeight ? true : undefined,
      optional: projectedHeight ? true : undefined,
    };
  }
  const mode = effect === spxUV3LandscapeEffect ? "3,0,0,0" : "1,0,0,0";
  if (!projectedColor && vec(0x90).join(",") !== mode) return;
  const selectors = vec(0x20);
  if (ground && (selectors.some((v) => v !== 1 && v !== 2) || vec(0x30).some((v) => v !== 0)))
    return;
  const primary = vec(0),
    secondary = vec(0x10),
    powers = vec(0x110);
  if (![...primary, ...secondary, ...powers].every(Number.isFinite)) return;
  for (let i = 0; i < 4; i++)
    powers[i] = 20 - 19 * Math.min(1, Math.max(0, (powers[i] - 0.2) * 1.7543859481811523));
  const primaryLayers = ground
    ? (selectors.map((value) => Number(value === 1)) as RoadLayers["primary"])
    : undefined;
  const control = localVertexColor && colorBinding(data, material, 3);
  const strength = vec(0xc0),
    center = vec(0xd0),
    refine = vec(0xe0);
  const parallax: RoadLayers["parallax"] =
    control &&
    [...strength, ...center, ...refine].every(Number.isFinite) &&
    refine.some((value) => value > 0) &&
    refine.every((value) => value >= 0)
      ? { texture: roadControlPrefix + control, origin: [0, 0], strength, center, refine }
      : undefined;
  const parameters: Omit<RoadLayers, "textures"> = {
    primary,
    secondary,
    powers,
    primaryLayers,
    height,
    tint,
    detail,
    normals,
    maskUV,
    parallax,
    useProjectedColor: projectedColor ? true : undefined,
    localVertexColor: localVertexColor ? true : undefined,
  };
  const weightPrefix = elevated
    ? elevatedRoadWeightPrefix
    : projectedUV0
      ? projectedRoadWeightPrefix
      : roadWeightPrefix;
  return mask
    ? { textures: [ground ? weightPrefix + mask : mask, red, green, blue, residual], ...parameters }
    : { textures: [red, green, blue, residual], vertexOnly: true, ...parameters };
}
