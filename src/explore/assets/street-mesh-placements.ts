import { streetHorizon } from "../streaming/street-priority";
import { streetWorkerActivityTrace } from "../inspection/street-pipeline-trace";
import type { StreetInlandWaterPart } from "../water/street-inland-water";
import { streetInlandWater } from "../water/street-water-constants";
import { streetSkylineMaterial } from "../materials/street-material-constants";
import { type Archive } from "../../archives/archive.disk";
import { inflate, view } from "../../archives/archive";
import { emptyBounds, type Bounds } from "../../map/native-spatial";
import { districtAggregate } from "../world/street-lod";
import type { RoadVertices } from "../materials/street-road-material";
import { waterScumTexturePrefix } from "../terrain/street-terrain-material";
import { readPlacement, type Placement } from "./street-placement";
import type { StreetSignFont } from "../materials/street-sign-font";
import { readStreetRoller, rollerDrawable } from "../world/street-roller";
import { interiorFinishLift } from "../world/street-interior";
import { readVegetationBatch, readVegetationGraphics } from "../foliage/street-vegetation";
import type {
  StreetAsset,
  AppearanceBuilder,
  StreetChunk,
  InstanceTile,
  Vec3,
} from "./street-mesh-types";
import { indexedDrawableBlocks, drawableBlocks } from "./street-drawable-resource.disk";
import {
  indexedDescriptor,
  indexedPartGroup,
  drawableWaterMaterials,
  scumDrawable,
  drawableNameReference,
} from "./street-drawable-format";
import { appendDrawable } from "./street-drawable-mesh";
import { colorBinding, authoredCollision } from "./street-mesh-layer-materials";
import { pointer, system, graphics } from "./street-drawable-pointers";
import { placedVertex } from "./street-drawable-vertices";
import { collectPlacedNormals } from "./street-packed-normal";

export async function loadPropAsset(archive: Archive, asset: StreetAsset) {
  if (!asset.batchStreams) throw new Error("Missing prop placement streams.");
  return loadStreetAsset(archive, asset, true);
}

async function legacyPropPlacements(
  asset: StreetAsset,
  placement: ReturnType<typeof drawableBlocks>,
) {
  const { metadata, gpu } = await placement;
  const table = view(metadata),
    at = asset.at;
  if (table.getUint32(0x10, true) !== 0x50524430 || table.getUint32(at + 0x44, true) !== asset.hash)
    throw new Error("Invalid prop batch archetype.");
  const reference = table.getBigUint64(at + 0x90, true),
    block = Number(reference & 0xfffffn) - 1;
  const count = table.getUint16(at + 0x98, true),
    blockCount = table.getUint16(0x4c, true);
  if (!count || block < 0 || block >= blockCount) throw new Error("Invalid prop batch reference.");
  const entry = pointer(table, 0x38, system, 16 * blockCount) + 16 * block;
  const skip = Number(reference >> 20n),
    size = table.getUint32(entry + 4, true);
  if (table.getUint32(entry, true) !== 0xea6b3a96 || skip + count * 64 > size)
    throw new Error("Invalid prop batch matrix table.");
  const start = pointer(table, entry + 8, graphics, size, gpu.byteLength) + skip;
  const low = [0, 4, 8].map((axis) => table.getFloat32(at + 0xa0 + axis, true));
  const high = [0, 4, 8].map((axis) => table.getFloat32(at + 0xb0 + axis, true));
  return { data: new DataView(gpu.buffer, gpu.byteOffset + start, count * 64), count, low, high };
}

async function nativePropPlacements(
  archive: Archive,
  { batch, layout, source }: NonNullable<StreetAsset["affineProps"]>,
) {
  const storage = readVegetationGraphics(archive, source, new Map([[batch[1], layout]]));
  const { data, low, high, stride } = await readVegetationBatch(batch, storage, batch[0]);
  if (stride !== 64) throw new Error("Invalid affine prop stride.");
  return { data, count: batch[3], low, high };
}

export async function loadPropBatch(
  archive: Archive,
  asset: StreetAsset,
  resource: ReturnType<typeof drawableBlocks>,
  placement: ReturnType<typeof drawableBlocks> | undefined,
  withMaterials: boolean,
): Promise<StreetChunk> {
  const matrices = asset.affineProps
    ? nativePropPlacements(archive, asset.affineProps)
    : placement && legacyPropPlacements(asset, placement);
  if (!matrices) throw new Error("Missing prop placement streams.");
  const label = asset.id ?? asset.name;
  const trace = streetWorkerActivityTrace;
  const endInputs = trace?.enabled ? trace("Wait for drawable inputs", label) : undefined;
  const ready = Promise.all([resource, matrices]);
  const [model, poses] = await (endInputs ? ready.finally(endInputs) : ready);
  const endDecode = trace?.enabled ? trace("Decode drawable geometry", label) : undefined;
  try {
    return decodePropBatch(asset, model, poses, withMaterials);
  } finally {
    endDecode?.();
  }
}

function decodePropBatch(
  asset: StreetAsset,
  model: Awaited<ReturnType<typeof drawableBlocks>>,
  { data: gpu, count, low, high }: Awaited<ReturnType<typeof nativePropPlacements>>,
  withMaterials: boolean,
): StreetChunk {
  const origin = instanceOrigin(asset);
  const vertices: number[] = [],
    indices: number[] = [],
    appearance: AppearanceBuilder = { uv: [], spans: [], normals: [] };
  let tintSelector = asset.affineProps ? gpu.getUint8(0x37) : undefined;
  if (tintSelector !== undefined) {
    if (tintSelector >= 64) tintSelector = undefined;
    for (let i = 1; i < count && tintSelector !== undefined; i++)
      if (gpu.getUint8(i * 64 + 0x37) !== tintSelector) tintSelector = undefined;
  }
  const identity: Placement = {
    position: [0, 0, 0],
    rotation: [0, 0, 0, 1],
    scale: [1, 1],
    tintSelector,
  };
  appendDrawable(
    model,
    asset,
    0,
    0,
    identity,
    identity.position,
    66,
    vertices,
    indices,
    true,
    withMaterials ? appearance : undefined,
    asset.parts,
    asset.geometryDescriptor ??
      (asset.indexed ? indexedDescriptor(model.metadata, asset) : undefined),
  );
  if (!indices.length) throw new Error("Empty prop drawable.");
  const mesh = chunk(asset.id ?? asset.name, "prop", origin, vertices, indices, appearance);
  const split = count > 32;
  const groups = new Map<string, { poses: number[]; ids: string[]; bounds: Bounds }>();
  const excluded = new Set(asset.batchSkip);
  for (let i = 0; i < count; i++) {
    if (excluded.has(i)) continue;
    const offset = 64 * i;
    const matrix = Array.from({ length: 12 }, (_, j) => gpu.getFloat32(offset + j * 4, true));
    if (!matrix.every(Number.isFinite)) continue;
    const [a, b, c, , d, e, f, , g, h, k] = matrix;
    const volume = Math.abs(a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g));
    if (volume <= 0.0001 || volume >= 1000) continue;
    const xyz = [matrix[3], matrix[7], matrix[11]];
    if (
      !xyz.every((v, axis) => v >= low[axis] - 0.02 && v <= high[axis] + 0.02) ||
      asset.affineProps?.duplicates?.some(
        (at) => Math.hypot(at[0] - xyz[0], at[1] - xyz[1], at[2] - xyz[2]) < 0.075,
      )
    )
      continue;
    const local = xyz.map((v, axis) => v - origin[axis]);
    const tile = split ? `${Math.floor(xyz[0] / 32)},${Math.floor(xyz[1] / 32)}` : "";
    let group = groups.get(tile);
    if (!group) {
      group = { poses: [], ids: [], bounds: emptyBounds() };
      groups.set(tile, group);
    }
    const { poses, ids, bounds } = group;
    const tint = Array.from({ length: 4 }, (_, j) => gpu.getUint8(offset + 0x34 + j) / 255);
    // Native near prop batches store their basis vectors as columns.
    const linear = asset.affineProps ? [a, d, g, b, e, h, c, f, k] : [a, b, c, d, e, f, g, h, k];
    poses.push(...local, ...linear, ...tint);
    ids.push(`${mesh.id}:${i}`);
    for (let axis = 0; axis < 3; axis++) {
      let lo = local[axis],
        hi = lo;
      for (let j = 0; j < 3; j++) {
        const v = linear[axis * 3 + j],
          a = v * mesh.bounds[j],
          b = v * mesh.bounds[j + 3];
        lo += Math.min(a, b);
        hi += Math.max(a, b);
      }
      bounds[axis] = Math.min(bounds[axis], lo);
      bounds[axis + 3] = Math.max(bounds[axis + 3], hi);
    }
  }
  if (!groups.size) throw new Error("No verified prop poses.");
  const bounds = emptyBounds(),
    tiles: InstanceTile[] = [],
    ids: string[] = [];
  const poses = new Float32Array(
    [...groups.values()].reduce((sum, group) => sum + group.poses.length, 0),
  );
  for (const group of groups.values()) {
    poses.set(group.poses, ids.length * 16);
    tiles.push({ first: ids.length, count: group.ids.length, bounds: group.bounds });
    for (const id of group.ids) ids.push(id);
    for (let axis = 0; axis < 3; axis++) {
      bounds[axis] = Math.min(bounds[axis], group.bounds[axis]);
      bounds[axis + 3] = Math.max(bounds[axis + 3], group.bounds[axis + 3]);
    }
  }
  return {
    ...mesh,
    bounds,
    modelName: asset.name,
    instances: { poses, ids, affine: true, tiles: tiles.length > 1 ? tiles : undefined },
  };
}

export function sharedShapeTint(assets: StreetAsset[]) {
  if (assets[0].kind !== "prop") return undefined;
  const selector = assets[0].placement?.tintSelector;
  return assets.every((asset) => asset.placement?.tintSelector === selector) ? selector : null;
}

export type PlacementLayer = "full" | "partial";
export function sharedPlacementLayer(assets: StreetAsset[]): PlacementLayer | undefined {
  if (assets[0].kind !== "prop") return;
  const first = assets[0].placement?.propLayerControl;
  if (first === undefined) return;
  const full = first === 255;
  if (
    assets.every(
      (asset) =>
        asset.placement?.propLayerControl !== undefined &&
        (asset.placement.propLayerControl === 255) === full,
    )
  )
    return full ? "full" : "partial";
}

export function loadPlacedShape(
  asset: StreetAsset,
  blocks: Awaited<ReturnType<typeof drawableBlocks>>,
  withMaterials: boolean,
  selector: number | null | undefined,
  signFont?: StreetSignFont,
  placementLayer?: PlacementLayer,
) {
  const vertices: number[] = [],
    indices: number[] = [],
    appearance: AppearanceBuilder = {
      uv: [],
      spans: [],
      normals: [],
      foliage: asset.kind === "foliage",
      ordinaryPropLayers: asset.kind === "prop" ? true : undefined,
      placedNormals: asset.kind === "prop" ? [] : undefined,
      mixedTintSelectors: selector === null ? true : undefined,
      signFont,
      placementLayer,
    };
  const identity: Placement = {
    position: [0, 0, 0],
    rotation: [0, 0, 0, 1],
    scale: [1, 1],
    tintSelector: selector ?? undefined,
    signLabel: asset.placement?.signLabel,
  };
  appendDrawable(
    blocks,
    asset,
    0,
    0,
    identity,
    identity.position,
    66,
    vertices,
    indices,
    true,
    withMaterials ? appearance : undefined,
    asset.parts,
    asset.geometryDescriptor ??
      (asset.indexed ? indexedDescriptor(blocks.metadata, asset) : undefined),
  );
  if (!indices.length) throw new Error("Empty instanced drawable.");
  const mesh = chunk(
    asset.name,
    asset.kind === "foliage" ? "foliage" : "prop",
    identity.position,
    vertices,
    indices,
    appearance,
  );
  mesh.modelName = asset.name;
  return mesh;
}

export async function loadPlacedBatch(
  id: string,
  assets: StreetAsset[],
  table: (range: number[]) => Promise<DataView>,
  mesh: StreetChunk,
): Promise<StreetChunk> {
  const asset = assets[0],
    origin = instanceOrigin(asset);
  if (asset.kind === "prop") mesh.drawDistance = Math.max(...assets.map(propDrawDistance));
  const shapeBounds = mesh.bounds;
  const size = [0, 1, 2].map((axis) =>
    Math.max(Math.abs(shapeBounds[axis]), Math.abs(shapeBounds[axis + 3])),
  );
  const bounds = emptyBounds(),
    poses: number[] = [],
    ids: string[] = [];
  // Extra draw ranges pay for themselves on triangle-heavy rigid props.
  const tiles: InstanceTile[] | undefined =
    asset.kind === "prop" && assets.length > 1 && mesh.indices.length >= 3000 ? [] : undefined;
  // The high bit is never set in the authored selector. Use 0xff for rows with no reflected field.
  const tintSelectors =
    asset.kind === "prop" && assets.some((row) => row.placement?.tintSelector !== undefined)
      ? new Uint8Array(assets.length).fill(0xff)
      : undefined;
  const propLayerControls =
    tintSelectors && mesh.appearance?.spans.some((span) => span.propLayers)
      ? new Uint8Array(assets.length)
      : undefined;
  const hasInstancePalette = mesh.appearance?.spans.some((span) => span.instancePalette);
  const propDirtControls =
    (tintSelectors && hasInstancePalette && !propLayerControls) ||
    (propLayerControls &&
      (hasInstancePalette || mesh.appearance?.spans.some((span) => span.propLayers?.dirt)) &&
      assets.every((row) => row.placement?.propDirtControl !== undefined))
      ? new Uint8Array(assets.length)
      : undefined;
  for (const item of assets) {
    const { position, rotation, scale, tintSelector, propLayerControl, propDirtControl } =
      item.placement ?? readPlacement(await table(item.instance), item.at, item.hash);
    const local = position.map((value, axis) => value - origin[axis]);
    poses.push(...local, ...rotation, ...scale);
    if (tintSelectors && tintSelector !== undefined) tintSelectors[ids.length] = tintSelector;
    if (propLayerControls) {
      if (propLayerControl === undefined) tintSelectors![ids.length] = 0xff;
      else propLayerControls[ids.length] = propLayerControl;
    }
    if (propDirtControls) propDirtControls[ids.length] = propDirtControl ?? 255;
    if (tiles) {
      const transform = placedVertex({ position, rotation, scale }, origin),
        box = emptyBounds();
      for (let corner = 0; corner < 8; corner++) {
        const point = transform(
          shapeBounds[corner & 1 ? 3 : 0],
          shapeBounds[corner & 2 ? 4 : 1],
          shapeBounds[corner & 4 ? 5 : 2],
        );
        for (let axis = 0; axis < 3; axis++) {
          // Allow for GPU float rounding and the decal's normal offset.
          box[axis] = Math.min(box[axis], point[axis] - 0.02);
          box[axis + 3] = Math.max(box[axis + 3], point[axis] + 0.02);
        }
      }
      tiles.push({ first: ids.length, count: 1, bounds: box });
    }
    ids.push(item.id ?? item.name);
    const radius = Math.hypot(size[0] * scale[0], size[1] * scale[0], size[2] * scale[1]);
    for (let axis = 0; axis < 3; axis++) {
      bounds[axis] = Math.min(bounds[axis], local[axis] - radius);
      bounds[axis + 3] = Math.max(bounds[axis + 3], local[axis] + radius);
    }
  }
  return {
    ...mesh,
    id,
    origin,
    bounds,
    instances: {
      poses: Float32Array.from(poses),
      ids,
      tiles,
      tintSelectors,
      propLayerControls,
      propDirtControls,
    },
  };
}

export function matchedGroundAtlas(vertices: number[], appearance: AppearanceBuilder) {
  const texture = appearance.spans[0]?.texture;
  if (!texture || appearance.spans.some((span) => span.texture !== texture)) return;
  for (let at = 0; at < vertices.length; at += 4) {
    const u = vertices[at] / 128,
      v = 1 - vertices[at + 1] / 128;
    if (
      Math.abs(appearance.uv[at / 2] - u) > 0.00025 ||
      Math.abs(appearance.uv[at / 2 + 1] - v) > 0.00025
    )
      return;
  }
  return texture;
}

export async function loadStreetAsset(
  archive: Archive,
  asset: StreetAsset,
  withMaterials: boolean,
  instances: Promise<DataView> | undefined = undefined,
  resource = asset.indexed
    ? indexedDrawableBlocks(archive, asset)
    : drawableBlocks(archive, asset.streams, asset.system),
): Promise<StreetChunk> {
  if (asset.batchStreams)
    return loadPropBatch(
      archive,
      asset,
      resource,
      asset.affineProps ? undefined : drawableBlocks(archive, asset.batchStreams),
      withMaterials,
    );
  const label = asset.id ?? asset.name;
  const trace = streetWorkerActivityTrace;
  const endInputs = trace?.enabled ? trace("Wait for drawable inputs", label) : undefined;
  const ready = Promise.all([
    asset.placement ??
      (instances ?? placementTable(archive, asset.instance, asset.indexed)).then((table) =>
        readPlacement(table, asset.at, asset.hash),
      ),
    resource,
  ]);
  const [placement, blocks] = await (endInputs ? ready.finally(endInputs) : ready);
  const supports =
    asset.skylineSupports &&
    (await Promise.all(asset.skylineSupports.map((part) => indexedDrawableBlocks(archive, part))));
  const endDecode = trace?.enabled ? trace("Decode drawable geometry", label) : undefined;
  try {
    return decodeStreetAsset(asset, placement, blocks, withMaterials, supports);
  } finally {
    endDecode?.();
  }
}

function decodeStreetAsset(
  asset: StreetAsset,
  placement: Placement,
  blocks: Awaited<ReturnType<typeof drawableBlocks>>,
  withMaterials: boolean,
  supports?: Awaited<ReturnType<typeof indexedDrawableBlocks>>[],
): StreetChunk {
  const vertices: number[] = [],
    indices: number[] = [];
  const waterHint = asset.kind === "water";
  const water = drawableWaterMaterials(blocks.metadata, asset, waterHint);
  const mixedWater = water !== undefined && water.binding >= 0 && !water.allWater;
  const kind =
    water?.allWater || (waterHint && (!asset.indexed || !water))
      ? "water"
      : asset.kind === "road" || asset.kind === "foliage" || asset.kind === "skyline"
        ? asset.kind
        : "structure";
  const data = view(blocks.metadata);
  const scumMesh =
    water?.allWater &&
    water.count === 1 &&
    scumDrawable.test(asset.name) &&
    data.getUint32(water.binding, true) === streetInlandWater.effect;
  const scum = withMaterials && scumMesh ? colorBinding(data, water.binding, 1) : null;
  const inlandWater: { parts: StreetInlandWaterPart[]; uv: number[] } | undefined =
    water?.allWater && !scumMesh ? { parts: [], uv: [] } : undefined;
  const appearance: AppearanceBuilder | undefined = scum
    ? { uv: [], spans: [], waterScum: waterScumTexturePrefix + scum }
    : (withMaterials || mixedWater) && kind !== "water"
      ? {
          uv: [],
          spans: [],
          normals: [],
          mixedWater,
          foliage: kind === "foliage",
          road: kind === "road" ? [] : undefined,
          decalOpacity: kind === "road" || kind === "structure" ? [] : undefined,
          decalBlend: kind === "road" || kind === "structure" ? [] : undefined,
        }
      : undefined;
  const aggregate = kind === "skyline" && (asset.aggregate || districtAggregate.test(asset.name));
  const material =
    kind === "water" && !scum
      ? 67
      : kind === "road"
        ? 68
        : kind === "skyline"
          ? aggregate
            ? streetSkylineMaterial.aggregate
            : streetSkylineMaterial.distant
          : 66;
  appendDrawable(
    blocks,
    asset,
    0,
    0,
    placement,
    placement.position,
    material,
    vertices,
    indices,
    true,
    appearance,
    asset.parts,
    asset.geometryDescriptor ??
      (asset.indexed ? indexedDescriptor(blocks.metadata, asset) : undefined),
    undefined,
    withMaterials,
    undefined,
    inlandWater,
  );
  if (!indices.length) throw new Error("Empty street drawable.");
  if (supports && asset.skylineSupports) {
    for (const [index, part] of asset.skylineSupports.entries()) {
      const resource = supports[index];
      const ref = drawableNameReference(resource.metadata, part);
      const group = ref >= 0 && indexedPartGroup(view(resource.metadata), ref, true, "camera");
      if (!part.placement || !group) throw new Error("Missing skyline support level.");
      const first = indices.length;
      appendDrawable(
        resource,
        part,
        0,
        0,
        part.placement,
        placement.position,
        material,
        vertices,
        indices,
        true,
        appearance,
        group,
        undefined,
        undefined,
        withMaterials,
      );
      if (indices.length === first) throw new Error("Empty skyline support level.");
    }
  }
  const mesh = chunk(
    asset.id ?? asset.name,
    kind,
    placement.position,
    vertices,
    indices,
    appearance,
  );
  if (inlandWater?.parts.some((part) => part.maps))
    mesh.inlandWater = {
      parts: inlandWater.parts,
      uv: inlandWater.parts.some((part) => part.hasHeightUV)
        ? Float32Array.from(inlandWater.uv)
        : undefined,
    };
  mesh.interior = asset.interior;
  if (asset.interior?.finish) liftAlongNormals(mesh, interiorFinishLift);
  mesh.modelName = asset.name;
  if (asset.localBounds && rollerDrawable.test(asset.name)) {
    const nameRef = drawableNameReference(blocks.metadata, asset);
    if (nameRef >= 0)
      mesh.roller = readStreetRoller(
        view(blocks.metadata),
        nameRef - 0xa8,
        placement,
        asset.localBounds,
      );
  }
  mesh.placementLod = asset.placementLod;
  if (aggregate) mesh.aggregate = true;
  if (asset.collisionRef !== undefined) {
    mesh.collision = authoredCollision(view(blocks.metadata), asset.collisionRef, placement);
    const positions = mesh.collision.vertices;
    for (let i = 0; i < positions.length; i++) {
      const axis = i % 3;
      mesh.bounds[axis] = Math.min(mesh.bounds[axis], positions[i]);
      mesh.bounds[axis + 3] = Math.max(mesh.bounds[axis + 3], positions[i]);
    }
  }
  return mesh;
}

export async function placementTable(
  archive: Archive,
  [offset, length, size]: number[],
  indexed = false,
) {
  const data = view(inflate(await archive.read(offset, length), size));
  if (data.byteLength !== size || (!indexed && data.getUint32(0x10, true) !== 0x50524430))
    throw new Error("Invalid gameplay instance resource.");
  return data;
}

function liftAlongNormals({ vertices, normals, bounds }: StreetChunk, distance: number) {
  if (!vertices || !normals) return;
  for (let vertex = 0; vertex < vertices.length / 4; vertex++) {
    const length = Math.hypot(...normals.subarray(vertex * 3, vertex * 3 + 3));
    if (!length) continue;
    for (let axis = 0; axis < 3; axis++)
      vertices[vertex * 4 + axis] += (normals[vertex * 3 + axis] / length) * distance;
  }
  for (let axis = 0; axis < 3; axis++) {
    bounds[axis] -= distance;
    bounds[axis + 3] += distance;
  }
}

export function chunk(
  id: string,
  kind: StreetChunk["kind"],
  origin: Vec3,
  vertices: number[],
  indices: number[],
  appearance?: AppearanceBuilder,
): StreetChunk {
  let left = Infinity,
    bottom = Infinity,
    low = Infinity,
    right = -Infinity,
    top = -Infinity,
    high = -Infinity;
  for (let i = 0; i < vertices.length; i += 4) {
    const x = vertices[i],
      y = vertices[i + 1],
      z = vertices[i + 2];
    left = Math.min(left, x);
    bottom = Math.min(bottom, y);
    low = Math.min(low, z);
    right = Math.max(right, x);
    top = Math.max(top, y);
    high = Math.max(high, z);
  }
  const bounds: Bounds = [left, bottom, low, right, top, high];
  const packedNormals = appearance && collectPlacedNormals(appearance, vertices.length / 4);
  let normals: Int16Array<ArrayBuffer> | undefined;
  if (appearance?.normals?.length) {
    normals = new Int16Array((vertices.length / 4) * 3);
    for (const { first, values } of appearance.normals) normals.set(values, first * 3);
  }
  let road: RoadVertices | undefined;
  let terrainColors: Uint8Array<ArrayBuffer> | undefined;
  if (appearance?.terrainColors?.length) {
    terrainColors = new Uint8Array(vertices.length);
    for (const { first, values } of appearance.terrainColors) terrainColors.set(values, first * 4);
  }
  let terrainTintUV: Float32Array<ArrayBuffer> | undefined;
  if (appearance?.terrainTintUV?.length) {
    terrainTintUV = new Float32Array(vertices.length / 2);
    for (const { first, values } of appearance.terrainTintUV) terrainTintUV.set(values, first * 2);
  }
  let terrainTangents: Int16Array<ArrayBuffer> | undefined;
  if (appearance?.terrainTangents?.length) {
    terrainTangents = new Int16Array(vertices.length);
    for (const { first, values } of appearance.terrainTangents)
      terrainTangents.set(values, first * 4);
  }
  if (appearance?.road?.length) {
    const count = vertices.length / 4;
    road = { uv: new Float32Array(count * 2), weights: new Uint8Array(count * 4) };
    for (const { first, coordinates, weights } of appearance.road) {
      road.uv.set(coordinates, first * 2);
      road.weights.set(weights, first * 4);
    }
  }
  let terrainSecondaryTangents: Int16Array<ArrayBuffer> | undefined;
  if (appearance?.terrainSecondaryTangents?.length) {
    terrainSecondaryTangents = new Int16Array(vertices.length);
    for (const { first, values } of appearance.terrainSecondaryTangents)
      terrainSecondaryTangents.set(values, first * 4);
  }
  let terrainControls: Uint16Array<ArrayBuffer> | undefined;
  if (appearance?.terrainControls?.length) {
    terrainControls = new Uint16Array(vertices.length / 4);
    for (const { first, values } of appearance.terrainControls) terrainControls.set(values, first);
  }
  let decalOpacity: Uint8Array<ArrayBuffer> | undefined;
  if (appearance?.decalOpacity?.length) {
    decalOpacity = new Uint8Array(vertices.length / 4).fill(255);
    for (const { first, values } of appearance.decalOpacity) decalOpacity.set(values, first);
  }
  let decalBlend: Uint8Array<ArrayBuffer> | undefined;
  if (appearance?.decalBlend?.length || appearance?.parallaxDirtBias?.length) {
    decalBlend = new Uint8Array(vertices.length / 4);
    for (const { first, values } of appearance.decalBlend ?? []) decalBlend.set(values, first);
    for (const { first, values } of appearance.parallaxDirtBias ?? [])
      decalBlend.set(values, first);
  }
  // Keep the fixed restart index out of compact WebGL2 index buffers.
  if (appearance?.instanceBaseColor && !terrainTintUV)
    terrainTintUV = new Float32Array((vertices.length / 4) * 2);
  const indexFormat = vertices.length <= 0xffff * 4 ? Uint16Array : Uint32Array;
  return {
    id,
    kind,
    origin,
    bounds,
    vertices: Float32Array.from(vertices),
    indices: indexFormat.from(indices),
    normals,
    packedNormals,
    terrainColors,
    terrainTintUV,
    terrainTangents,
    terrainSecondaryTangents,
    terrainControls,
    road,
    decalOpacity,
    decalBlend,
    dynamic: appearance?.dynamic,
    packedVegetationTint: appearance?.packedVegetationTint,
    instanceBaseColor: appearance?.instanceBaseColor,
    appearance: appearance?.spans.some(
      (span) =>
        span.texture ||
        span.bump ||
        span.unsupportedEffect !== undefined ||
        span.vertexPalette ||
        span.water ||
        span.cutout ||
        span.overlay ||
        span.fallback ||
        span.road ||
        span.terrain,
    )
      ? { uv: Float32Array.from(appearance.uv), spans: appearance.spans }
      : undefined,
  };
}

export const instanceCellSize = 64;

export function instanceOrigin(asset: StreetAsset): Vec3 {
  return [
    Math.floor(asset.center[0] / instanceCellSize) * instanceCellSize,
    Math.floor(asset.center[1] / instanceCellSize) * instanceCellSize,
    0,
  ];
}

export function propDrawDistance({ localBounds, placement }: StreetAsset) {
  if (!localBounds || !placement) return streetHorizon;
  const [left, bottom, low, right, top, high] = localBounds;
  const size = Math.max(right - left, top - bottom, high - low) * Math.max(...placement.scale);
  return Math.max(96, Math.min(streetHorizon, size * 112));
}
