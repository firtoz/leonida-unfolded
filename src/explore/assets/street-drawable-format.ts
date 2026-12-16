import { drawableLevels as levels } from "./street-drawable-constants";
import { streetInlandWater } from "../water/street-water-constants";
import { text, view } from "../../archives/archive";
import type { StreetAsset } from "./street-mesh-types";
import { system, systemReference, graphics, pointer } from "./street-drawable-pointers";
import { hasMeshletTable } from "./street-drawable-vertices";

export type DrawableReference = Pick<
  StreetAsset,
  "streams" | "system" | "name" | "drawable" | "indexed" | "geometryDescriptor" | "graphicsRange"
>;
export type DrawableName =
  | string
  | Pick<DrawableReference, "name" | "drawable" | "indexed" | "geometryDescriptor">;
export function indexedRootShape(
  drawable: string | Pick<DrawableReference, "drawable" | "indexed" | "geometryDescriptor">,
) {
  return (
    typeof drawable !== "string" &&
    drawable.indexed === true &&
    drawable.drawable === undefined &&
    drawable.geometryDescriptor === undefined
  );
}

const drawableReferences = new WeakMap<
  Uint8Array,
  { source: string; offsets: Map<number, number> }
>();
export function drawableNameReference(metadata: Uint8Array, drawable: DrawableName) {
  if (typeof drawable !== "string" && drawable.drawable !== undefined) {
    const offset = drawable.drawable;
    return Number.isSafeInteger(offset) && offset >= 0 && offset + 0x70 <= metadata.length
      ? offset + 0xa8
      : -1;
  }
  const name = typeof drawable === "string" ? drawable : drawable.name;
  let references = drawableReferences.get(metadata);
  if (!references) {
    const data = view(metadata),
      source = text.decode(metadata);
    const offsets = new Map<number, number>();
    for (let ref = 0x98; ref + 8 <= data.byteLength; ref += 8) {
      const offset = data.getUint32(ref, true) - system;
      if (
        offset >= 0 &&
        offset < data.byteLength &&
        !data.getUint32(ref + 4, true) &&
        !offsets.has(offset)
      )
        offsets.set(offset, ref);
    }
    references = { source, offsets };
    drawableReferences.set(metadata, references);
  }
  return references.offsets.get(references.source.indexOf(`${name}.#dr\0`)) ?? -1;
}

export const scumDrawable = /(?:^|_)scum(?:_|$)/i;
export const authoredWaterEffects = new Set([
  streetInlandWater.effect,
  0x97596162,
  0x735d2de6,
  0x27a48605,
]);

export function drawableWaterMaterials(
  metadata: Uint8Array,
  drawable: DrawableName,
  inspectMixed: boolean,
) {
  const reference = drawableNameReference(metadata, drawable);
  if (reference < 0) return;
  const data = view(metadata),
    materials = systemReference(data, reference - 0x98, 28);
  if (materials < 0) return;
  const count = data.getUint16(materials + 24, true);
  if (!count || count > 512) return;
  const slots = systemReference(data, materials + 16, count * 8);
  if (slots < 0) return;
  let binding = -1,
    matched = 0;
  for (let i = 0; i < count; i++) {
    const slot = systemReference(data, slots + i * 8, 8);
    if (slot < 0) return;
    if (authoredWaterEffects.has(data.getUint32(slot, true))) {
      if (binding < 0) binding = slot;
      matched++;
    } else if (count > 1 && !inspectMixed) {
      // Uniform water tables are definitive even on drawables with generic names.
      return;
    }
  }
  // Water-named stations, pipes and decals can use ordinary surface effects.
  return { binding, count, allWater: matched === count };
}

export function indexedDescriptor(metadata: Uint8Array, drawable: DrawableName) {
  const ref = drawableNameReference(metadata, drawable);
  if (ref < 0) return;
  const data = view(metadata);
  const lod = systemReference(data, ref - 0x58, 12);
  const list = systemReference(data, lod, 8);
  const model = systemReference(data, list, 40);
  const materials = systemReference(data, ref - 0x98, 28);
  if (lod < 0 || model < 0 || materials < 0) return;
  try {
    descriptorParts(data, model + 8, data.getUint16(materials + 24, true));
    return model + 8;
  } catch {
    return;
  }
}

export function startsWithPositions(page: Uint8Array) {
  if (page.length < 16) return false;
  const data = view(page),
    magic = data.getUint32(0, true),
    channel = data.getUint8(8);
  return (
    (magic === 0x4042 &&
      (channel === 0x21 || channel === 0x27 || (channel === 0 && data.getUint8(4) === 0x26))) ||
    (magic === 0x3063 && channel === 0x63)
  );
}

export function matchesIndexedGraphics(
  metadata: Uint8Array,
  drawable: DrawableName,
  pages: Uint8Array[],
) {
  const data = view(metadata);
  function graphicsWord(ref: number) {
    let offset = data.getUint32(ref, true) - graphics;
    if (offset < 0 || data.getUint32(ref + 4, true)) return -1;
    for (const page of pages) {
      if (offset < page.length)
        return offset + 4 <= page.length ? view(page).getUint32(offset, true) : -1;
      offset -= page.length;
    }
    return -1;
  }
  try {
    let part: number | undefined;
    if (typeof drawable !== "string" && drawable.drawable !== undefined) {
      part = indexedPartGroup(data, drawableNameReference(metadata, drawable))?.parts[0];
    } else {
      const descriptor = indexedDescriptor(metadata, drawable);
      if (descriptor !== undefined)
        part = pointer(data, pointer(data, descriptor, system, 8), system, 0x48);
    }
    if (part === undefined) return false;
    const [vertex, index] = partStreamReferences(data, part);
    const magic = graphicsWord(vertex),
      meshlets = graphicsWord(index);
    return (
      (magic === 0x4042 || magic === 0x3063) && hasMeshletTable(meshlets) && (meshlets & 65535) > 0
    );
  } catch {
    return false;
  }
}

export function partStreamReferences(data: DataView, part: number): [number, number] {
  if (!data.getUint32(part + 0x44, true) && data.getUint32(part + 0x40, true) >= system) {
    const vertices = pointer(data, part + 8, system, 32);
    const meshlets = pointer(data, part + 0x40, system, 8);
    const indices = pointer(data, meshlets, system, 32);
    return [vertices + 0x18, indices + 0x18];
  }
  const list = pointer(data, part + 8, system, 8);
  const vertices = pointer(data, list, system, 0x70);
  const object = pointer(data, part + 0x18, system, 0x28);
  const indices = pointer(data, object + 0x20, system, 32);
  return [vertices + 0x68, indices + 0x18];
}

export function materialOrdinals(
  data: DataView,
  descriptor: number,
  parts: number[],
  materialCount: number,
) {
  if (descriptor < 0 || descriptor + 32 > data.byteLength) return [];
  const count = data.getUint16(descriptor + 8, true);
  if (!count || count > parts.length || data.getUint16(descriptor + 10, true) !== count) return [];
  try {
    const geometry = pointer(data, descriptor, system, count * 8);
    const slots = pointer(data, descriptor + 24, system, count * 2);
    const ordinals: number[] = [];
    for (let part = 0; part < count; part++) {
      if (data.getBigUint64(geometry + part * 8, true) !== BigInt(system + parts[part])) return [];
      const ordinal = data.getUint16(slots + part * 2, true);
      if (ordinal >= materialCount) return [];
      ordinals.push(ordinal);
    }
    return ordinals;
  } catch {
    return [];
  }
}

export function descriptorParts(
  data: DataView,
  descriptor: number,
  materials: number,
  fileDrawable = false,
) {
  if (descriptor < 0 || descriptor + 32 > data.byteLength)
    throw new Error("Invalid gameplay geometry descriptor.");
  const count = data.getUint16(descriptor + 8, true);
  const auxiliary = data.getUint16(descriptor + 14, true);
  if (
    !count ||
    count > 512 ||
    data.getUint16(descriptor + 10, true) !== count ||
    (auxiliary !== count && !(fileDrawable && auxiliary === 0))
  )
    throw new Error("Invalid gameplay geometry descriptor count.");
  const geometry = pointer(data, descriptor, system, count * 8);
  const parts = Array.from({ length: count }, (_, i) =>
    pointer(data, geometry + i * 8, system, 0x48),
  );
  if (materialOrdinals(data, descriptor, parts, materials).length !== count)
    throw new Error("Invalid gameplay geometry material slots.");
  return parts;
}

export type IndexedPartGroup = { parts: number[]; ordinals: number[] };
type ModelPass = "all" | "camera";

export function indexedPartLevel(
  data: DataView,
  reference: number,
  detail: number,
  materials: number,
  pass: ModelPass = "all",
): IndexedPartGroup | undefined {
  const lod = systemReference(data, reference + levels.models + levels.pointerBytes * detail, 12);
  if (lod < 0) return;
  const count = data.getUint16(lod + 8, true);
  if (!count || count > 64 || data.getUint16(lod + 10, true) !== count) return;
  const list = systemReference(data, lod, count * levels.pointerBytes);
  if (list < 0) return;
  const parts: number[] = [],
    ordinals: number[] = [];
  try {
    // A level may contain a second, simplified model occupying the same
    // space as the visible one. Validate every model before using its mask.
    const maskAt = reference + levels.renderMasks + detail * levels.renderMaskBytes;
    const levelMask =
      pass === "camera" && count > 1 && maskAt >= 0 && maskAt < data.byteLength
        ? data.getUint8(maskAt)
        : 0;
    let checkMasks = (levelMask & levels.cameraMask) !== 0;
    let combined = 0;
    let excluded: { first: number; length: number }[] | undefined;
    for (let i = 0; i < count; i++) {
      const model = pointer(data, list + i * levels.pointerBytes, system, 40);
      const descriptor = model + 8;
      const group = descriptorParts(data, descriptor, materials, true);
      if (
        checkMasks &&
        model + levels.modelPartCount + Uint16Array.BYTES_PER_ELEMENT > data.byteLength
      )
        checkMasks = false;
      if (checkMasks) {
        const mask = data.getUint8(model + levels.modelRenderMask);
        combined |= mask;
        if (!mask || data.getUint16(model + levels.modelPartCount, true) !== group.length)
          checkMasks = false;
        else if (!(mask & levels.cameraMask))
          (excluded ??= []).push({ first: parts.length, length: group.length });
      }
      parts.push(...group);
      ordinals.push(...materialOrdinals(data, descriptor, group, materials));
    }
    if (parts.length > 512) return;
    if (excluded && checkMasks && combined === levelMask)
      for (const { first, length } of excluded.reverse()) {
        parts.splice(first, length);
        ordinals.splice(first, length);
      }
    return { parts, ordinals };
  } catch {
    // A partially available model can't stand in for the complete level.
  }
}

export function indexedPartGroup(
  data: DataView,
  reference: number,
  coarse = false,
  pass: ModelPass = "all",
) {
  const shader = systemReference(data, reference + levels.shaderGroup, levels.shaderGroupBytes);
  if (shader < 0) return;
  const materials = data.getUint16(shader + levels.materialCount, true);
  for (let level = 0; level < levels.count; level++) {
    const group = indexedPartLevel(
      data,
      reference,
      coarse ? levels.count - 1 - level : level,
      materials,
      pass,
    );
    if (group) return group;
  }
}

export function implicitMaterialOrdinals(
  data: DataView,
  reference: number,
  list: number,
  pieceCount: number,
  materialCount: number,
) {
  const lod = systemReference(data, reference - 0x58, 12);
  if (lod < 0 || data.getUint16(lod + 8, true) !== 1 || data.getUint16(lod + 10, true) !== 1)
    return [];
  const models = systemReference(data, lod, 8);
  const model = systemReference(data, models, 40);
  if (model < 0 || data.getUint16(model + 16, true) !== pieceCount) return [];
  // Older profiles omit the geometry descriptor. Use its slots after verifying
  // that the primary model lists the same parts in the same order.
  const parts = Array.from({ length: pieceCount }, (_, part) =>
    systemReference(data, list + 8 * part, 0x48),
  );
  if (parts.some((part) => part < 0)) return [];
  return materialOrdinals(data, model + 8, parts, materialCount);
}
