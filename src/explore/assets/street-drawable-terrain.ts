import {
  dpmTerrainControls as dpm,
  terrainSectorWeightChannel,
  terrainSectorTopNormalMin,
  terrainTertiaryUvDescriptor,
  terrainVertexColorDescriptor,
} from "../materials/street-material-constants";
import { emptyBounds } from "../../map/native-spatial";
import {
  dynamicTerrainControl,
  sectorTerrainPage,
  type ComposedTerrainSource,
} from "../terrain/street-dynamic-terrain";
import type { Placement } from "./street-placement";
import type { Vec3, AppearanceBuilder } from "./street-mesh-types";
import { colorBinding, terrainLayers } from "./street-mesh-layer-materials";
import { systemReference } from "./street-drawable-pointers";
import { packedVertexColor, uvStream } from "./street-drawable-vertices";
import {
  terrainTangentStream,
  hasTerrainSectorWeight,
  materialUVCoordinates,
  dynamicTangentStream,
} from "./street-drawable-vertices";

export function roadControlOrigin(
  vertices: number[],
  base: number,
  count: number,
  origin: Vec3,
  uv: number[],
  uvStart: number,
) {
  const x = vertices[base * 4] + origin[0],
    y = vertices[base * 4 + 1] + origin[1];
  const east = 512 * Math.round(x / 512 - uv[uvStart]),
    north = 512 * Math.round(y / 512 - 1 + uv[uvStart + 1]);
  // The sector row is absent from the drawable. Recover its grid origin only
  // when packed UV0 independently agrees with the world projection throughout the part.
  for (let i = 0; i < count; i++) {
    const dx = vertices[(base + i) * 4] + origin[0] - east - 512 * uv[uvStart + i * 2];
    const dy =
      vertices[(base + i) * 4 + 1] + origin[1] - north - 512 * (1 - uv[uvStart + i * 2 + 1]);
    if (!(Math.abs(dx) < 0.125 && Math.abs(dy) < 0.125)) return;
  }
  return [east, north] as [number, number];
}

export function fullTerrainSectorProjection(
  data: DataView,
  gpu: DataView,
  binding: number,
  vertex: number,
  count: number,
  normals: Int16Array,
) {
  const table = systemReference(data, binding + 8, 16);
  const constants = table < 0 ? -1 : systemReference(data, table + 8, 0x80);
  const { vertexDescriptor, blueByte, packedColorBytes, nibbleShift, fullWeight } =
    terrainSectorWeightChannel;
  const auxiliary = packedVertexColor(gpu, vertex, count, vertexDescriptor);
  if (constants < 0 || auxiliary === undefined) return false;
  const rerouteWeightsOffset = 0x30;
  const projectionOffset = 0x70;
  const topProjection = [1, 0, 1, 2];
  if (
    topProjection.some((value, i) => {
      const offset = i * Float32Array.BYTES_PER_ELEMENT;
      return (
        data.getFloat32(constants + rerouteWeightsOffset + offset, true) !== 0 ||
        data.getFloat32(constants + projectionOffset + offset, true) !== value
      );
    })
  )
    return false;
  for (let i = 0; i < count; i++) {
    const blue = gpu.getUint8(auxiliary + i * packedColorBytes + blueByte);
    if (
      blue >>> nibbleShift !== fullWeight ||
      normals[i * 3 + 2] <= terrainSectorTopNormalMin * 32767
    )
      return false;
  }
  return true;
}

export function appendSectorTerrainPage(
  data: DataView,
  gpu: DataView,
  binding: number,
  vertex: number,
  base: number,
  count: number,
  origin: Vec3,
  vertices: number[],
  indices: number[],
  first: number,
  appearance: AppearanceBuilder,
  name: string,
  ordinal: number,
  part: number,
  fallback: string,
  normals: Int16Array,
  placement: Placement,
) {
  // This part has verified top-only page inputs across its entire footprint.
  if (name !== "n04_w06_049_hd" || ordinal !== 9 || part !== 0x13fc0) return false;
  const table = systemReference(data, binding + 8, 16);
  const constants = table < 0 ? -1 : systemReference(data, table + 8, 0x80);
  const auxiliary = packedVertexColor(gpu, vertex, count, 0x34);
  if (constants < 0 || auxiliary === undefined) return false;
  if (
    [0, 4, 8, 12].some((i) => data.getFloat32(constants + 0x30 + i, true) !== 0) ||
    [1, 1, 1, 2].some((value, i) => data.getFloat32(constants + 0x70 + i * 4, true) !== value)
  )
    return false;
  const bounds = emptyBounds();
  for (let i = 0; i < count; i++) {
    if (gpu.getUint8(auxiliary + i * 4 + 2) >>> 4 !== 15 || normals[i * 3 + 2] <= 0.7001 * 32767)
      return false;
    for (let axis = 0; axis < 3; axis++) {
      const coordinate = vertices[(base + i) * 4 + axis];
      bounds[axis] = Math.min(bounds[axis], coordinate);
      bounds[axis + 3] = Math.max(bounds[axis + 3], coordinate);
    }
  }
  const [left, bottom, , right, top] = bounds;
  const source = sectorTerrainPage(name, ordinal, part, [
    left + origin[0],
    bottom + origin[1],
    right + origin[0],
    top + origin[1],
  ]);
  if (!source) return false;
  for (let i = 0; i < count; i++) {
    const at = (base + i) * 4;
    appearance.uv.push(
      (vertices[at] - left) / (right - left),
      (vertices[at + 1] - bottom) / (top - bottom),
    );
  }
  const tangent = terrainTangentStream(gpu, vertex, count, placement);
  if (tangent) (appearance.terrainTangents ??= []).push({ first: base, values: tangent });
  (appearance.dynamic ??= []).push(source);
  appearance.spans.push({
    first,
    count: indices.length - first,
    texture: source.control.id,
    ground: false,
    fallback,
    textureBounds: bounds,
  });
  return true;
}

export function appendDynamicTerrain(
  data: DataView,
  gpu: DataView,
  binding: number,
  vertex: number,
  base: number,
  count: number,
  origin: Vec3,
  vertices: number[],
  indices: number[],
  first: number,
  appearance: AppearanceBuilder,
  name: string,
  ordinal: number,
  part: number,
  fallback: string | undefined,
  normals: Int16Array | undefined,
  placement: Placement,
  auxiliaryOnly = false,
) {
  if (count < 3 || indices.length - first < 3) return false;
  const table = systemReference(data, binding + 8, 16);
  const constants = table < 0 ? -1 : systemReference(data, table + 8, 0x120);
  if (constants < 0) return false;
  const values = (offset: number) =>
    [0, 4, 8, 12].map((i) => data.getFloat32(constants + offset + i, true));
  const control = dynamicTerrainControl(name, ordinal, part, values);
  if (!control) return false;
  const colors = [14, 12, 9, 13].map((slot) => colorBinding(data, binding, slot));
  const heights = [4, 0, 5, 1].map((slot) => colorBinding(data, binding, slot));
  if (
    !colors.every((v): v is string => v !== null) ||
    !heights.every((v): v is string => v !== null)
  )
    return false;
  const primary = uvStream(gpu, vertex, count, 0xc),
    secondary = uvStream(gpu, vertex, count, 0x10);
  const blend = packedVertexColor(gpu, vertex, count, 0x30),
    extra = packedVertexColor(gpu, vertex, count, 0x34);
  if (!primary || !secondary || blend === undefined || extra === undefined) return false;
  // A fully local cell can shade its four planes directly. Baking this
  // drawable would discard its normal response at the surrounding seams.
  // Preserve composition for any fifth layer, absent stream or unknown row.
  if (
    !auxiliaryOnly &&
    fallback &&
    control.tintUsesThirdUv &&
    control.fields.maskUv === dpm.tertiaryUv &&
    control.fields.tintSampling === dpm.repeatMaskSampling &&
    !hasTerrainSectorWeight(gpu, vertex, count, control.fields.reroute) &&
    packedVertexColor(gpu, vertex, count, terrainVertexColorDescriptor) !== undefined &&
    uvStream(gpu, vertex, count, terrainTertiaryUvDescriptor) &&
    terrainLayers(data, binding, false, true, placement)?.standaloneDpm
  )
    return false;
  const textureBounds = emptyBounds();
  let needsMask = false;
  for (let i = 0; i < count; i++) {
    if (gpu.getUint8(blend + i * 4 + 3) !== 255) needsMask = true;
    for (let axis = 0; axis < 3; axis++) {
      const coordinate = vertices[(base + i) * 4 + axis];
      textureBounds[axis] = Math.min(textureBounds[axis], coordinate);
      textureBounds[axis + 3] = Math.max(textureBounds[axis + 3], coordinate);
    }
  }
  const bounds: [number, number, number, number] = [
    textureBounds[0] + origin[0],
    textureBounds[1] + origin[1],
    textureBounds[3] + origin[0],
    textureBounds[4] + origin[1],
  ];
  const [x0, y0] = control.sector.origin;
  // Quantized position decoding can put a shared edge a few millionths outside its sector.
  const edgeTolerance = 0.0001;
  if (
    bounds[0] < x0 - edgeTolerance ||
    bounds[1] < y0 - edgeTolerance ||
    bounds[2] > x0 + 512 + edgeTolerance ||
    bounds[3] > y0 + 512 + edgeTolerance
  )
    return false;
  const eligible: number[] = [],
    other: number[] = [];
  let includeAuxiliary = false;
  // Vertices on the same side of this cone keep the triangle in the top
  // projection after normal interpolation and renormalization.
  const flat = terrainSectorTopNormalMin * 32767;
  for (let i = first; i < indices.length; i += 3) {
    const a = indices[i] - base,
      b = indices[i + 1] - base,
      c = indices[i + 2] - base;
    const zero =
      (gpu.getUint8(extra + a * 4 + 2) |
        gpu.getUint8(extra + b * 4 + 2) |
        gpu.getUint8(extra + c * 4 + 2)) <
      16;
    if (zero) {
      (auxiliaryOnly ? other : eligible).push(a, b, c);
      continue;
    }
    if (normals) {
      const z0 = normals[a * 3 + 2],
        z1 = normals[b * 3 + 2],
        z2 = normals[c * 3 + 2];
      if (Math.min(z0, z1, z2) >= flat || Math.max(z0, z1, z2) <= -flat) {
        includeAuxiliary = true;
        eligible.push(a, b, c);
        continue;
      }
    }
    other.push(a, b, c);
  }
  if (!eligible.length) return false;
  const rgba = new Float32Array(count * 9),
    uv: number[] = [];
  const read = (s: NonNullable<typeof primary>, i: number, j: number) => {
    const at = s.offset + i * s.stride + (j * s.stride) / 2;
    return s.stride === 8 ? gpu.getFloat32(at, true) : gpu.getInt16(at, true) * s.scale;
  };
  let localMask: ComposedTerrainSource["localMask"];
  if (needsMask) {
    if (!control.authoredTint) return false;
    const key = colorBinding(data, binding, 2);
    if (!key) return false;
    const alpha = Uint8Array.from({ length: count }, (_, i) => gpu.getUint8(blend + i * 4 + 3));
    let uv: Float32Array | undefined;
    if (control.fields.maskUv === dpm.tertiaryUv) {
      uv = materialUVCoordinates(gpu, vertex, count, terrainTertiaryUvDescriptor);
      if (!uv) return false;
    }
    localMask = { key, alpha, uv };
  }
  for (let i = 0; i < count; i++) {
    const x = (vertices[(base + i) * 4] + origin[0] - bounds[0]) / (bounds[2] - bounds[0]);
    const y = (vertices[(base + i) * 4 + 1] + origin[1] - bounds[1]) / (bounds[3] - bounds[1]);
    const row = [
      x,
      y,
      read(primary, i, 0),
      read(primary, i, 1),
      read(secondary, i, 0),
      read(secondary, i, 1),
      gpu.getUint8(blend + i * 4) / 255,
      gpu.getUint8(blend + i * 4 + 1) / 255,
      gpu.getUint8(blend + i * 4 + 2) / 255,
    ];
    if (!row.every(Number.isFinite)) return false;
    uv.push(x, y);
    rgba.set(row, i * 9);
  }
  const gain = values(0xf0),
    bias = values(0x100),
    strength = values(0x110);
  if (![...gain, ...bias, ...strength].every(Number.isFinite)) return false;
  const auxiliary = includeAuxiliary
    ? Uint8Array.from({ length: count }, (_, i) => gpu.getUint8(extra + i * 4 + 2) >>> 4)
    : undefined;
  const tintStart = packedVertexColor(gpu, vertex, count, terrainVertexColorDescriptor);
  let localTint: ComposedTerrainSource["localTint"];
  if (control.authoredTint) {
    if (
      tintStart === undefined ||
      systemReference(data, table + 8, 0x1ac) !== constants ||
      values(0x160).some((v) => v !== 0) ||
      values(0x190).join() !== "1,0,0,0" ||
      values(0x1a0).join() !== "0,1,1,0"
    )
      return false;
    const sectorScale = values(0x140),
      amount = values(dpm.tintAmount),
      scale = values(0x170),
      vertexAmount = values(0x180);
    const key = colorBinding(data, binding, 16);
    if (
      !key ||
      ![...sectorScale, ...scale].every((v) => Number.isFinite(v) && v >= 0) ||
      ![...amount, ...vertexAmount].every((v) => v >= 0 && v <= 1)
    )
      return false;
    const tintUV = control.tintUsesThirdUv
      ? (localMask?.uv ?? materialUVCoordinates(gpu, vertex, count, terrainTertiaryUvDescriptor))
      : undefined;
    if (control.tintUsesThirdUv && !tintUV) return false;
    const rgb = new Uint8Array(gpu.buffer, gpu.byteOffset + tintStart, count * 4).slice();
    localTint = {
      rgb,
      scale,
      sector: { key, scale: sectorScale, amount, vertexAmount, uv: tintUV },
    };
  } else if (
    control.planar &&
    tintStart !== undefined &&
    systemReference(data, table + 8, 0x1ac) === constants &&
    values(dpm.tintAmount).every((v) => v === 0) &&
    values(0x160).every((v) => v === 0) &&
    values(0x180).join() === "1,1,1,0" &&
    values(0x190).join() === "1,0,0,0" &&
    data.getFloat32(constants + 0x1a8, true) === 1
  ) {
    const scale = values(0x170);
    if (scale.every((v) => Number.isFinite(v) && v >= 0)) {
      const rgb = new Uint8Array(count * 3);
      for (let i = 0; i < count; i++)
        for (let c = 0; c < 3; c++) rgb[i * 3 + c] = gpu.getUint8(tintStart + i * 4 + c);
      localTint = { rgb, scale };
    }
  }
  let localNormals: ComposedTerrainSource["localNormals"];
  let pageTangents: Int16Array | undefined;
  const normalStrength = values(0x60);
  const primaryFrame = control.fields.primaryMask === 15,
    secondaryFrame = control.fields.primaryMask === 0,
    mixedFrames = control.authoredTint && !primaryFrame && !secondaryFrame;
  if (
    normals &&
    (primaryFrame || secondaryFrame || mixedFrames) &&
    normalStrength.some((v) => v > 0) &&
    normalStrength.every((v) => v >= 0 && v <= 4)
  ) {
    const keys = [15, 10, 11, 7].map((slot) => colorBinding(data, binding, slot));
    const tangent = keys.some(Boolean)
      ? (secondaryFrame ? dynamicTangentStream : terrainTangentStream)(
          gpu,
          vertex,
          count,
          placement,
        )
      : undefined;
    if (tangent) {
      const secondary = mixedFrames
        ? dynamicTangentStream(gpu, vertex, count, placement)
        : undefined;
      if (!mixedFrames || secondary) {
        pageTangents = tangent;
        localNormals = {
          keys,
          strength: normalStrength,
          frames: secondary ? { normals, primary: tangent, secondary } : undefined,
        };
      }
    }
  }
  (appearance.dynamic ??= []).push({
    control,
    vertices: rgba,
    triangles: Uint32Array.from(eligible),
    bounds,
    colors,
    heights,
    gain,
    bias,
    strength,
    auxiliary,
    requireSector: auxiliaryOnly ? true : undefined,
    localTint,
    localNormals,
    localMask,
  });
  let cursor = first;
  if (auxiliaryOnly) {
    // Shared vertices keep their authored UVs for the layered terrain draw.
    // The baked draw uses a second vertex only where its projected UV is needed.
    const cloned = new Map<number, number>();
    const start = vertices.length / 4;
    const clonedNormals: number[] = [],
      clonedTangents: number[] = [];
    for (const index of eligible) {
      let target = cloned.get(index);
      if (target === undefined) {
        target = vertices.length / 4;
        cloned.set(index, target);
        const at = (base + index) * 4;
        vertices.push(vertices[at], vertices[at + 1], vertices[at + 2], vertices[at + 3]);
        appearance.uv.push(uv[index * 2], uv[index * 2 + 1]);
        if (normals) clonedNormals.push(...normals.subarray(index * 3, index * 3 + 3));
        if (pageTangents) clonedTangents.push(...pageTangents.subarray(index * 4, index * 4 + 4));
      }
      indices[cursor++] = target;
    }
    if (normals) appearance.normals?.push({ first: start, values: Int16Array.from(clonedNormals) });
    if (pageTangents)
      (appearance.terrainTangents ??= []).push({
        first: start,
        values: Int16Array.from(clonedTangents),
      });
  } else {
    appearance.uv.push(...uv);
    if (pageTangents)
      (appearance.terrainTangents ??= []).push({ first: base, values: pageTangents });
    for (const index of eligible) indices[cursor++] = base + index;
  }
  for (const index of other) indices[cursor++] = base + index;
  appearance.spans.push({
    first,
    count: eligible.length,
    texture: control.id,
    ground: false,
    fallback,
    textureBounds,
  });
  if (other.length)
    appearance.spans.push({
      first: first + eligible.length,
      count: other.length,
      texture: null,
      ground: false,
      fallback,
    });
  return true;
}
