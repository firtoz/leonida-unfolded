import {
  vehiclePropPaintNormal,
  terrainSectorWeightChannel,
} from "../materials/street-material-constants";
import { placementMatrix, placementNormalMatrix, type Placement } from "./street-placement";
import { systemReference } from "./street-drawable-pointers";
import { streetNormalChannels, streetPlacedNormals } from "./street-drawable-constants";
import { octahedralDirection, packedNormal, xyzNormal } from "./street-packed-normal";
import type { Vec3 } from "./street-mesh-types";

export function materialUVCoordinates(
  gpu: DataView,
  vertex: number,
  count: number,
  descriptor: number,
) {
  const uv = uvStream(gpu, vertex, count, descriptor);
  if (!uv) return;
  const values = new Float32Array(count * 2);
  for (let i = 0; i < values.length; i++) {
    const at = uv.offset + (i * uv.stride) / 2;
    const value = uv.stride === 8 ? gpu.getFloat32(at, true) : gpu.getInt16(at, true) * uv.scale;
    if (!Number.isFinite(value)) return;
    values[i] = value;
  }
  return values;
}

export function materialVertexChannels(gpu: DataView, vertex: number, count: number) {
  const weightOffset = packedVertexColor(gpu, vertex, count, 0x30);
  if (weightOffset === undefined) return;
  const coordinates = materialUVCoordinates(gpu, vertex, count, 0x10);
  if (!coordinates) return;
  const weights = new Uint8Array(gpu.buffer, gpu.byteOffset + weightOffset, count * 4).slice();
  return { coordinates, weights };
}

// A layer can redirect its whole contribution to the sector page even on
// a mesh with no painted fifth weight.
export function hasTerrainSectorWeight(
  gpu: DataView,
  vertex: number,
  count: number,
  reroute?: readonly number[],
) {
  if (reroute?.some((weight) => weight !== 0)) return true;
  const { vertexDescriptor, blueByte, packedColorBytes, firstNonzeroWeight } =
    terrainSectorWeightChannel;
  const offset = packedVertexColor(gpu, vertex, count, vertexDescriptor);
  if (offset === undefined) return false;
  const end = offset + count * packedColorBytes;
  for (let at = offset + blueByte; at < end; at += packedColorBytes)
    if (gpu.getUint8(at) >= firstNonzeroWeight) return true;
  return false;
}

function packedNormalOffset(
  gpu: DataView,
  vertex: number,
  count: number,
  format: number = streetNormalChannels.octahedral,
) {
  const channel = gpu.getUint32(vertex + 8, true),
    offset = vertex + 2 * (channel >>> 8);
  if (
    gpu.getUint32(vertex, true) !== 0x4042 ||
    (channel & 255) !== format ||
    offset !== vertex + 0x80 + 8 * count ||
    offset + 4 * count > gpu.byteLength
  )
    return;
  return offset;
}

export function placedNormalWords(
  gpu: DataView,
  vertex: number,
  count: number,
  placement: Placement,
) {
  // Only identity shapes are later transformed by the instance shader.
  if (
    placement.linear ||
    placement.scale[0] !== 1 ||
    placement.scale[1] !== 1 ||
    placement.rotation[0] !== 0 ||
    placement.rotation[1] !== 0 ||
    placement.rotation[2] !== 0 ||
    placement.rotation[3] !== 1
  )
    return;
  const offset = packedNormalOffset(gpu, vertex, count);
  if (offset === undefined || (gpu.byteOffset + offset) % Uint32Array.BYTES_PER_ELEMENT) return;
  return new Uint32Array(gpu.buffer, gpu.byteOffset + offset, count);
}

export function normalStream(
  gpu: DataView,
  vertex: number,
  count: number,
  placement: Placement,
  allowXYZ = false,
) {
  const xyz = allowXYZ && gpu.getUint8(vertex + 8) === streetNormalChannels.xyz;
  const offset = packedNormalOffset(
    gpu,
    vertex,
    count,
    xyz ? streetNormalChannels.xyz : streetNormalChannels.octahedral,
  );
  if (offset === undefined) return;
  // The normal uses the inverse transpose of the position's scale and rotation.
  const [a, b, c, d, e, f, g, h, k] = placementNormalMatrix(placement);
  const values = new Int16Array(count * 3);
  const direction = new Float64Array(3);
  let previous = -1,
    n0 = 0,
    n1 = 0,
    n2 = 0;
  for (let i = 0, at = 0; i < count; i++, at += 3) {
    const packed = gpu.getUint32(offset + i * 4, true);
    const normal = xyz ? packed : packed & (packed >>> 31 ? 0x800fffff : 0xffff);
    if (normal !== previous) {
      previous = normal;
      if (xyz) xyzNormal(packed, direction);
      else packedNormal(packed, direction);
      const x = direction[0],
        y = direction[1],
        z = direction[2];
      const nx = a * x + b * y + c * z,
        ny = d * x + e * y + f * z,
        nz = g * x + h * y + k * z;
      const factor = streetPlacedNormals.signedScale / Math.sqrt(nx * nx + ny * ny + nz * nz);
      n0 = Math.round(nx * factor);
      n1 = Math.round(ny * factor);
      n2 = Math.round(nz * factor);
    }
    values[at] = n0;
    values[at + 1] = n1;
    values[at + 2] = n2;
  }
  return values;
}

const tangentCosines = new Float64Array(1024),
  tangentSines = new Float64Array(1024);
for (let i = 0; i < tangentCosines.length; i++) {
  const angle = i * ((2 * Math.PI) / 1023) - Math.PI;
  tangentCosines[i] = Math.cos(angle);
  tangentSines[i] = Math.sin(angle);
}

export function readVehiclePropPaintNormalStrength(data: DataView, binding: number) {
  const { strengthOffset, primaryUvOffset, enabledOffset } = vehiclePropPaintNormal;
  const buffers = systemReference(data, binding + 8, 8);
  const constants =
    buffers < 0
      ? -1
      : systemReference(data, buffers, enabledOffset + Float32Array.BYTES_PER_ELEMENT);
  if (
    constants < 0 ||
    data.getFloat32(constants + primaryUvOffset, true) !== 1 ||
    !data.getFloat32(constants + enabledOffset, true)
  )
    return;
  const strength = data.getFloat32(constants + strengthOffset, true);
  return Number.isFinite(strength) ? strength : undefined;
}

export function terrainTangentStream(
  gpu: DataView,
  vertex: number,
  count: number,
  placement: Placement,
) {
  const offset = packedNormalOffset(gpu, vertex, count);
  if (offset === undefined || (!placement.linear && placement.scale[0] !== placement.scale[1]))
    return;
  const [a, b, c, d, e, f, g, h, k] = placementMatrix(
    placement.linear ? placement : { ...placement, scale: [1, 1] },
    placement.position,
  );
  const values = new Int16Array(count * 4);
  const direction = new Float64Array(3);
  let previous = -1,
    t0 = 0,
    t1 = 0,
    t2 = 0,
    handedness = 0;
  for (let i = 0, at = 0; i < count; i++, at += 4) {
    const packed = gpu.getUint32(offset + i * 4, true);
    if (packed !== previous) {
      previous = packed;
      if (packed >>> 31) {
        packedNormal(packed, direction);
        let x = direction[0],
          y = direction[1],
          z = direction[2];
        const length = Math.sqrt(x * x + y * y + z * z);
        x /= length;
        y /= length;
        z /= length;
        const angle = (packed >>> 20) & 1023;
        const cosine = tangentCosines[angle],
          sine = tangentSines[angle],
          sign = z >= 0 ? 1 : -1,
          denominator = z + sign;
        direction[0] = ((sign * x * x) / denominator - 1) * cosine - ((x * y) / denominator) * sine;
        direction[1] =
          ((sign * x * y) / denominator) * cosine - ((y * y) / denominator - sign) * sine;
        direction[2] = sign * x * cosine - y * sine;
      } else {
        octahedralDirection(
          ((packed >>> 16) & 127) / 63.5 - 1,
          ((packed >>> 23) & 127) / 63.5 - 1,
          direction,
        );
      }
      const x = direction[0],
        y = direction[1],
        z = direction[2];
      const tx = a * x + b * y + c * z,
        ty = d * x + e * y + f * z,
        tz = g * x + h * y + k * z;
      const factor = 32767 / Math.sqrt(tx * tx + ty * ty + tz * tz);
      t0 = Math.round(tx * factor);
      t1 = Math.round(ty * factor);
      t2 = Math.round(tz * factor);
      handedness = (packed >>> 30) & 1 ? 32767 : -32767;
    }
    values[at] = t0;
    values[at + 1] = t1;
    values[at + 2] = t2;
    values[at + 3] = handedness;
  }
  return values;
}

export function dynamicTangentStream(
  gpu: DataView,
  vertex: number,
  count: number,
  placement: Placement,
  descriptor = 0x2c,
) {
  // UV selector 2 uses attr6, exported from the second packed tangent stream.
  const token = gpu.getUint32(vertex + descriptor, true),
    offset = (token >>> 8) * 2;
  if (
    (token & 255) !== 0x27 ||
    offset < 0x80 + count * 8 ||
    vertex + offset + 4 * count > gpu.byteLength
  )
    return;
  const transform = placedVertex(
    placement.linear ? placement : { ...placement, scale: [1, 1] },
    placement.position,
  );
  const values = new Int16Array(count * 4);
  for (let i = 0; i < count; i++) {
    const packed = gpu.getUint32(vertex + offset + i * 4, true);
    const [x, y, z] = transform(
      (packed & 1023) / 511.5 - 1,
      ((packed >>> 10) & 1023) / 511.5 - 1,
      ((packed >>> 20) & 1023) / 511.5 - 1,
    );
    const length = placement.linear ? Math.hypot(x, y, z) || 1 : 1;
    values[i * 4] = Math.round(Math.max(-1, Math.min(1, x / length)) * 32767);
    values[i * 4 + 1] = Math.round(Math.max(-1, Math.min(1, y / length)) * 32767);
    values[i * 4 + 2] = Math.round(Math.max(-1, Math.min(1, z / length)) * 32767);
    values[i * 4 + 3] = Math.round(((packed >>> 30) / 1.5 - 1) * 32767);
  }
  return values;
}

export function placedVertex(placement: Placement, anchor: Vec3) {
  const [a, b, c, d, e, f, g, h, k, dx, dy, dz] = placementMatrix(placement, anchor);
  return (x: number, y: number, z: number): Vec3 => [
    a * x + b * y + c * z + dx,
    d * x + e * y + f * z + dy,
    g * x + h * y + k * z + dz,
  ];
}

export function hasMeshletTable(header: number) {
  // Wreck and scrap drawables use additional flags with the same meshlet,
  // triangle and remap layout.
  const flags = header >>> 16;
  return flags === 0x8000 || flags === 0xc000 || (flags & 0xff00) === 0xe000;
}

export function appendGeometry(
  gpu: DataView,
  v: number,
  i: number,
  piece: number,
  placement: Placement,
  anchor: Vec3,
  vertices: number[],
  indices: number[],
) {
  const u = (at: number) => gpu.getUint32(at, true);
  const { count, read } = positionStream(gpu, v);
  const base = vertices.length / 4;
  const [a, b, c, d, e, f, g, h, k, dx, dy, dz] = placementMatrix(placement, anchor);
  const point = new Float64Array(3);
  for (let j = 0; j < count; j++) {
    read(j, point);
    const x = point[0],
      y = point[1],
      z = point[2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z))
      throw new Error("Non-finite tunnel vertex.");
    vertices.push(
      a * x + b * y + c * z + dx,
      d * x + e * y + f * z + dy,
      g * x + h * y + k * z + dz,
      piece,
    );
  }
  const flags = u(i),
    meshlets = flags & 65535,
    triangles = u(i + 4),
    remaps = u(i + 8);
  const triangleStart = i + 12 + 16 * meshlets,
    remapStart = triangleStart + 4 * triangles;
  if (
    !hasMeshletTable(flags) ||
    !meshlets ||
    !triangles ||
    remapStart + 2 * remaps > gpu.byteLength ||
    u(i + 16) !== 0
  )
    throw new Error("Invalid tunnel meshlet table.");
  for (let j = 0; j < meshlets; j++) {
    const packed = u(i + 16 + j * 16),
      next = j + 1 < meshlets ? u(i + 32 + j * 16) : null;
    const t0 = packed >>> 16,
      t1 = next === null ? triangles : next >>> 16;
    const v0 = packed & 65535,
      v1 = next === null ? remaps : next & 65535;
    if (t0 >= t1 || t1 > triangles || v0 >= v1 || v1 > remaps)
      throw new Error("Invalid tunnel meshlet range.");
    for (let t = t0; t < t1; t++) {
      const triangle = u(triangleStart + 4 * t);
      const p0 = v0 + (triangle & 127),
        p1 = v0 + ((triangle >>> 7) & 127),
        p2 = v0 + ((triangle >>> 14) & 127);
      if (p0 >= v1 || p1 >= v1 || p2 >= v1) throw new Error("Invalid tunnel triangle.");
      const i0 = gpu.getUint16(remapStart + p0 * 2, true),
        i1 = gpu.getUint16(remapStart + p1 * 2, true),
        i2 = gpu.getUint16(remapStart + p2 * 2, true);
      if (i0 >= count || i1 >= count || i2 >= count)
        throw new Error("Invalid tunnel vertex index.");
      indices.push(base + i0, base + i1, base + i2);
    }
  }
}

function positionStream(
  gpu: DataView,
  start: number,
): { count: number; read: (index: number, point: Float64Array) => void } {
  const u = (at: number) => gpu.getUint32(start + at, true);
  const f = (at: number) => gpu.getFloat32(start + at, true);
  if (u(0) === 0x3063 && (u(8) & 255) === 0x63) {
    const end = (u(8) >>> 8) * 2,
      count = (end - 0x60) / 12;
    if (!Number.isInteger(count) || count <= 0 || start + end > gpu.byteLength)
      throw new Error("Invalid float position stream.");
    return {
      count,
      read: (i, point) => {
        point[0] = f(0x60 + i * 12);
        point[1] = f(0x64 + i * 12);
        point[2] = f(0x68 + i * 12);
      },
    };
  }
  // Some parts omit channel 0x21 and store the position count in channel 0x26.
  const header = u(8) || u(4),
    count = ((header >>> 8) - 64) / 4;
  const alternate =
    u(8) === 0 &&
    (header & 255) === 0x26 &&
    (u(12) === (8 * count + 64) * 256 + 0x28 ||
      (u(12) === (6 * count + 64) * 256 + 0x28 && u(16) === (7 * count + 64) * 256 + 0x28) ||
      (u(12) === (6 * count + 64) * 256 + 0x28 &&
        u(16) === (7 * count + 64) * 256 + 0x42 &&
        u(24) === (2 * count + 64) * 256 + 0x26 &&
        u(32) === (3 * count + 64) * 256 + 0x25 &&
        u(48) === (5 * count + 64) * 256 + 0x26) ||
      (u(12) === (8 * count + 64) * 256 + 0x42 &&
        [0x28, 0x42].includes(u(16) & 255) &&
        u(16) >>> 8 === 12 * count + 64));
  if (
    u(0) !== 0x4042 ||
    (!alternate && ![0x21, 0x27].includes(header & 255)) ||
    !Number.isInteger(count) ||
    count <= 0 ||
    start + 0x80 + 8 * count > gpu.byteLength
  )
    throw new Error("Invalid gameplay vertex layout.");
  const ox = f(0x60),
    oy = f(0x64),
    oz = f(0x68),
    sx = f(0x70),
    sy = f(0x74),
    sz = f(0x78);
  // The selector identifies the authored axis stored in the 16-bit lane.
  const order = u(0x6c);
  if (order > 2) throw new Error("Invalid gameplay position axis selector.");
  return {
    count,
    read: (i, point) => {
      const lo = u(0x80 + i * 8),
        hi = u(0x84 + i * 8);
      const a = ox + (lo >>> 8) * sx,
        b = oy + ((lo & 255) | ((hi & 65535) << 8)) * sy,
        c = oz + (hi >>> 16) * sz;
      point[0] = order === 0 ? c : order === 1 ? b : a;
      point[1] = order === 1 ? c : b;
      point[2] = order === 2 ? c : a;
    },
  };
}

export function uvStream(gpu: DataView, vertex: number, count: number, descriptor?: number) {
  const scale = gpu.getFloat32(vertex + 0x7c, true);
  let floats: number | undefined;
  for (
    let offset = descriptor ?? 0x0c;
    offset < (descriptor === undefined ? 0x58 : descriptor + 4);
    offset += 4
  ) {
    const channel = gpu.getUint32(vertex + offset, true);
    if (!channel) break;
    const start = (channel >>> 8) * 2;
    if (start < 0x80 + count * 8) continue;
    const encoding = channel & 255;
    if (
      encoding === 0x28 &&
      Number.isFinite(scale) &&
      scale > 0 &&
      scale <= 64 &&
      vertex + start + count * 4 <= gpu.byteLength
    )
      return { offset: vertex + start, stride: 4, scale: scale / 32768 };
    if (encoding === 0x42 && floats === undefined && vertex + start + count * 8 <= gpu.byteLength)
      floats = vertex + start;
  }
  return floats === undefined ? null : { offset: floats, stride: 8, scale: 1 };
}

export function packedVertexColor(
  gpu: DataView,
  vertex: number,
  count: number,
  descriptor: number,
) {
  const channel = gpu.getUint32(vertex + descriptor, true),
    offset = (channel >>> 8) * 2;
  if (
    (channel & 255) !== 0x26 ||
    offset < 0x80 + count * 8 ||
    vertex + offset + count * 4 > gpu.byteLength
  )
    return;
  return vertex + offset;
}
