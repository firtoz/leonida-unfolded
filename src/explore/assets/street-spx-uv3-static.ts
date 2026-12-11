import {
  layerProjectionBindingSlots,
  spxUv3StaticLayout as layout,
  spxUV3LandscapeEffect,
} from "../materials/street-material-constants";
import {
  detailAtlasSlicePrefix,
  terrainTexturePrefix,
  type TerrainLayers,
} from "../terrain/street-terrain-material";
import { colorBinding } from "./street-mesh-layer-materials";
import { systemReference } from "./street-drawable-pointers";
import { placementMatrix, type Placement } from "./street-placement";

type Vector = readonly [number, number, number, number];

export function readSpxUv3Static(data: DataView, material: number, placement?: Placement) {
  if (material < 0 || data.getUint32(material, true) !== spxUV3LandscapeEffect) return;
  const parameters = systemReference(data, material + 0x20, 8 + 17 * 8);
  if (parameters < 0 || data.getUint8(parameters + 1) < 17) return;
  for (const [slot, semantic] of layerProjectionBindingSlots) {
    const at = parameters + 8 + slot * 8;
    if (data.getUint32(at, true) !== semantic || data.getUint32(at + 4, true) !== slot * 4) return;
  }

  const buffers = systemReference(data, material + 8, 16);
  const constants = systemReference(data, buffers + 8, layout.minimumConstantsBytes);
  if (buffers < 0 || constants < 0) return;
  const read = (offset: number): Vector => [
    data.getFloat32(constants + offset, true),
    data.getFloat32(constants + offset + 4, true),
    data.getFloat32(constants + offset + 8, true),
    data.getFloat32(constants + offset + 12, true),
  ];
  const primary = read(layout.primaryTransform);
  const secondary = read(layout.secondaryTransform);
  const frame = read(layout.layerFrame);
  const [maskUv, maskSampler, tintUv, tintSampler] = read(layout.maskAndTintUv);
  const strength = read(layout.normalStrength);
  const sectorMode = read(layout.sectorTintMode);
  const sectorScale = read(layout.sectorTintScale);
  const sectorAmount = read(layout.sectorTintAmount);
  const vertexMode = read(layout.vertexTintMode);
  const vertexScale = read(layout.vertexTintScale);
  const vertexAmount = read(layout.vertexTintAmount);
  const [vertexFirst, complexTint] = read(layout.tintOrder);
  const [, packedSectorAlpha, packedVertexAlpha] = read(layout.tintCoverage);
  const heightGain = read(layout.heightGain);
  const heightCutoff = read(layout.heightCutoff);
  const heightPower = read(layout.heightPower);
  const displacementStrength = read(layout.displacementStrength);
  const displacementCenter = read(layout.displacementCenter);
  const displacementRefine = read(layout.displacementRefine);
  const detailSlices = read(layout.detailSlices);
  const detail = frame.map((_, i) => read(layout.detailLayer + i * 16));

  const binary = (v: number) => v === 0 || v === 1;
  const unit = (v: number) => v >= 0 && v <= 1;
  if (
    ![
      ...primary,
      ...secondary,
      ...heightGain,
      ...heightCutoff,
      ...heightPower,
      ...displacementStrength,
      ...displacementCenter,
      ...displacementRefine,
      ...detailSlices,
      ...detail.flat(),
    ].every(Number.isFinite) ||
    ![...sectorScale, ...vertexScale].every((v) => v >= 0 && Number.isFinite(v)) ||
    !strength.every((v) => v >= 0 && Number.isFinite(v)) ||
    ![...sectorAmount, ...vertexAmount].every(unit) ||
    ![...sectorMode, ...vertexMode, vertexFirst, packedSectorAlpha, packedVertexAlpha].every(
      binary,
    ) ||
    frame.some((v) => v !== 1 && v !== 2) ||
    read(layout.sectorReroute).some((v) => v !== 0) ||
    maskUv !== layout.tertiaryUv ||
    maskSampler !== layout.maskSamplerSelector ||
    tintUv !== layout.tertiaryUv ||
    !Number.isFinite(tintSampler) ||
    complexTint !== 0
  )
    return;

  const diffuse = layout.diffuseSlots.map((slot) => colorBinding(data, material, slot));
  const packed = layout.packedSlots.map((slot) => colorBinding(data, material, slot));
  const normal = layout.normalSlots.map((slot) => colorBinding(data, material, slot));
  const allIds = (ids: (string | null)[]): ids is string[] => ids.every((id) => id !== null);
  const mask = colorBinding(data, material, layout.weightSlot);
  const tint = colorBinding(data, material, layout.tintSlot);
  const displacementControl = colorBinding(data, material, layout.displacementControlSlot);
  if (
    !allIds(diffuse) ||
    !allIds(packed) ||
    !allIds(normal) ||
    !mask ||
    !tint ||
    !displacementControl
  )
    return;

  return {
    primary,
    secondary,
    frame,
    diffuse,
    packed,
    normal,
    strength,
    mask,
    tint,
    displacementControl,
    heightGain,
    heightCutoff,
    heightPower,
    displacementStrength,
    displacementCenter,
    displacementRefine,
    detailSlices,
    detail,
    normalDetail: spxUv3NormalDetail(data, material, buffers, detailSlices, detail, placement),
    tintInset: tintSampler > 1,
    tintSampler: tintSampler > 0 ? "alternate" : "base",
    sectorMode,
    sectorScale,
    sectorAmount,
    vertexMode,
    vertexScale,
    vertexAmount,
    vertexFirst: vertexFirst === 1,
    packedSectorAlpha: packedSectorAlpha === 1,
    packedVertexAlpha: packedVertexAlpha === 1,
  } as const;
}

function spxUv3NormalDetail(
  data: DataView,
  material: number,
  buffers: number,
  slices: Vector,
  layers: Vector[],
  placement?: Placement,
): TerrainLayers["detail"] {
  if (!placement) return;
  const slots = systemReference(data, material + 0x10, (layout.detailDefaultSlot + 1) * 8);
  const small = systemReference(data, buffers, layout.detailSmallBufferBytes);
  if (
    slots < 0 ||
    small < 0 ||
    data.getBigUint64(slots + layout.detailDefaultSlot * 8, true) !== 0n ||
    !slices.every(
      (slice) => Number.isInteger(slice) && slice >= 0 && slice < layout.detailAtlasSliceCount,
    )
  )
    return;
  // This lane subset has no detail-dependent color or roughness terms.
  for (
    let offset = 0;
    offset < layout.detailSmallBufferBytes;
    offset += Float32Array.BYTES_PER_ELEMENT
  ) {
    if (data.getFloat32(small + offset, true) !== 0) return;
  }
  const [x, , , y, , , z] = placementMatrix(placement, placement.position);
  const basis = Math.hypot(x, y, z);
  if (
    basis <= 0 ||
    !layers.every(
      ([color, normal, u, v]) =>
        color >= 0 &&
        color <= 1 &&
        normal >= 0 &&
        normal <= 1 &&
        u > 0 &&
        v > 0 &&
        Number.isFinite(u * basis) &&
        Number.isFinite(v * basis),
    )
  )
    return;

  return {
    textures: slices.map((slice) => detailAtlasSlicePrefix + slice) as NonNullable<
      TerrainLayers["detail"]
    >["textures"],
    strength: [0, 0, 0, 0],
    u: layers.map((layer) => basis * layer[2]) as TerrainLayers["primary"],
    v: layers.map((layer) => basis * layer[3]) as TerrainLayers["primary"],
    normalStrength: layers.map((layer) => layer[1]) as TerrainLayers["primary"],
  };
}

export type SpxUv3Static = NonNullable<ReturnType<typeof readSpxUv3Static>>;

export function canEvaluateStaticSpxUv3(
  material: SpxUv3Static,
  minimumForwardDepthMeters: number,
  vertices: readonly { color2Red: number; color2Blue: number; distanceMeters: number }[],
) {
  if (!vertices.length || !Number.isFinite(minimumForwardDepthMeters)) return false;
  // Detail B and RG are unrelated to the slot-three displacement texture.
  // Leave their active branch on the old renderer until its atlas is supported.
  if (minimumForwardDepthMeters < layout.detailFadeEndDepthMeters) return false;
  const refineDisabled = material.displacementRefine.every((v) => v === 0);
  return vertices.every(
    ({ color2Red, color2Blue, distanceMeters }) =>
      Number.isInteger(color2Blue) &&
      color2Blue >= 0 &&
      color2Blue < 16 &&
      Number.isInteger(color2Red) &&
      color2Red >= 0 &&
      color2Red <= 255 &&
      Number.isFinite(distanceMeters) &&
      distanceMeters >= 0 &&
      (refineDisabled || color2Red === 255 || distanceMeters >= layout.displacementEndMeters),
  );
}

export function spxUv3SharedLayers(material: SpxUv3Static): TerrainLayers {
  const texture = (role: string, id: string) => terrainTexturePrefix + role + ":" + id;
  const powers = material.heightPower.map(
    (v) => 20 - 19 * Math.max(0, Math.min(1, (v - 0.2) / 0.57)),
  ) as TerrainLayers["powers"];
  return {
    textures: [
      texture("weights", material.mask),
      ...material.diffuse.map((id) => texture("color", id)),
      ...material.packed.map((id) => texture("height", id)),
    ],
    primary: [...material.primary],
    secondaryTransform: [...material.secondary],
    layerUV: material.frame.map((selector) => Number(selector === 2)) as TerrainLayers["primary"],
    vertexBlend: true,
    nativeLocalBlend: true,
    spxStatic: true,
    detail: material.normalDetail,
    maskUV: layout.tertiaryUv,
    heightGain: [...material.heightGain],
    heightBias: [...material.heightCutoff],
    powers,
    normals: {
      textures: material.normal.map((id) => texture("normal", id)),
      strength: [...material.strength],
    },
    tint: {
      repeat: true,
      texture: texture("tint", material.tint),
      uv: layout.tertiaryUv,
      inset: material.tintInset,
      maskAlpha: material.packedSectorAlpha,
      mode: [...material.sectorMode],
      scale: [...material.sectorScale],
      amount: [...material.sectorAmount],
    },
    vertexTint: {
      beforeSector: material.vertexFirst,
      maskAlpha: material.packedVertexAlpha,
      invertAlpha: material.sectorMode.map((mode, i) =>
        Number(mode === 0 && material.sectorAmount[i] > 0),
      ) as TerrainLayers["primary"],
      mode: [...material.vertexMode],
      scale: [...material.vertexScale],
      amount: [...material.vertexAmount],
    },
  };
}
