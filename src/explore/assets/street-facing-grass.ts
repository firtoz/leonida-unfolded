import { grassWindEncoding as wind } from "../foliage/street-wind-constants";
import { grassFacingCenters as stream } from "../materials/street-material-constants";

// Camera-facing grass still has real rest positions, wind weights and
// normals. Keep the positions for bounds and use the tangent stream for
// the per-vertex offset from the card's center and its in-plane UV angle.
export function encodeFacingGrass(
  gpu: DataView,
  descriptor: number,
  first: number,
  count: number,
  vertices: number[],
  normals: Int16Array,
  tangents: Int16Array,
) {
  const info = gpu.getUint32(descriptor + stream.descriptor, true);
  const offset = descriptor + (info >>> 8) * 2;
  const stride = stream.components * Float32Array.BYTES_PER_ELEMENT;
  if (
    (info & 255) !== stream.float3 ||
    offset < descriptor + 0x80 ||
    offset + stride * count > gpu.byteLength
  )
    return;
  const snorm = 32767;
  for (let i = 0; i < count; i++) {
    const v = (first + i) * 4;
    const id = vertices[v + 3];
    if (id !== wind.tinted && id !== wind.untinted) continue;
    const c = offset + i * stride;
    const dx = vertices[v] - gpu.getFloat32(c, true);
    const dy = vertices[v + 1] - gpu.getFloat32(c + 4, true);
    const dz = vertices[v + 2] - gpu.getFloat32(c + 8, true);
    if (!(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) <= wind.offsetMeters)) continue;
    const x = normals[3 * i] / snorm;
    const y = normals[3 * i + 1] / snorm;
    const z = normals[3 * i + 2] / snorm;
    const h = Math.hypot(x, y);
    if (!h) continue;
    // Resolve the authored tangent on right=(y,-x,0)/h and up=right×N.
    const j = i * 4;
    const tx = tangents[j],
      ty = tangents[j + 1],
      tz = tangents[j + 2];
    const right = (tx * y - ty * x) / h;
    const up = tz * h - (z * (tx * x + ty * y)) / h;
    const turn = Math.atan2(up, right) / (2 * Math.PI) + 0.5;
    const sign = Math.sign(tangents[j + 3]);
    if (!sign) continue;
    const units = snorm / wind.offsetMeters;
    tangents[j] = Math.round(dx * units);
    tangents[j + 1] = Math.round(dy * units);
    tangents[j + 2] = Math.round(dz * units);
    tangents[j + 3] = sign * (1 + Math.round(turn * wind.angleSteps));
    vertices[v + 3] = id === wind.tinted ? wind.facingTinted : wind.facingUntinted;
  }
}
