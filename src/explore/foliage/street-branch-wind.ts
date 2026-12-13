import { view } from "../../archives/archive";
import type { AppearanceBuilder, Vec3 } from "../assets/street-mesh-types";
import {
  branchBendCurves,
  branchWindEncoding as encoding,
  treeWindLayout as layout,
  flowLinkEncoding as flow,
} from "./street-wind-constants";

type Branch = {
  frame: Vec3;
  height: [number, number, number, number];
  inverseLength: number;
  gain: number;
  motion: number;
  curve: (typeof branchBendCurves)[number];
};

function half(data: DataView, offset: number) {
  const bits = data.getUint16(offset, true);
  const exponent = bits >>> 10;
  if (exponent >= 31) return NaN; // coefficients must be finite and nonnegative
  const fraction = bits & 1023;
  return exponent ? (1024 + fraction) * 2 ** (exponent - 25) : fraction * 2 ** -24;
}

function vector(data: DataView, start: number): Vec3 {
  return [
    data.getFloat32(start, true),
    data.getFloat32(start + 4, true),
    data.getFloat32(start + 8, true),
  ];
}

// Store q.xyz / (1 + q.w) for the quaternion with nonnegative w. This
// avoids a singularity for near-horizontal links and fits three UNORMs.
function frameBytes(x: Vec3, y: Vec3): Vec3 | undefined {
  const dot = x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  if (
    !(
      Math.abs(Math.hypot(...x) - 1) < encoding.axisTolerance &&
      Math.abs(Math.hypot(...y) - 1) < encoding.axisTolerance &&
      Math.abs(dot) < encoding.axisTolerance
    )
  )
    return;
  const z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  const trace = x[0] + y[1] + z[2];
  // Compute the largest quaternion component first.
  let a, b, c, w;
  if (trace > 0) {
    a = y[2] - z[1];
    b = z[0] - x[2];
    c = x[1] - y[0];
    w = 1 + trace;
  } else if (x[0] > y[1] && x[0] > z[2]) {
    a = 1 + x[0] - y[1] - z[2];
    b = x[1] + y[0];
    c = x[2] + z[0];
    w = y[2] - z[1];
  } else if (y[1] > z[2]) {
    a = x[1] + y[0];
    b = 1 - x[0] + y[1] - z[2];
    c = y[2] + z[1];
    w = z[0] - x[2];
  } else {
    a = x[2] + z[0];
    b = y[2] + z[1];
    c = 1 - x[0] - y[1] + z[2];
    w = x[1] - y[0];
  }
  const scale = (w < 0 ? -1 : 1) / (Math.hypot(a, b, c, w) + Math.abs(w));
  const byte = (value: number) => Math.round((value * scale * 0.5 + 0.5) * encoding.byteMaximum);
  return [byte(a), byte(b), byte(c)];
}

function readBranch(data: DataView, at: number): Branch | undefined {
  const length = data.getFloat32(at + layout.length, true);
  const curve = branchBendCurves[data.getUint32(at + layout.selector, true)];
  const response = half(data, at + layout.response),
    projected = half(data, at + layout.projectedGain);
  const gain = response * projected;
  // Only the verified, parentless profiles have a matching shader packet.
  // Other links retain their own steady-force coefficients below.
  let motion = 0;
  if (projected === flow.projectedGain) {
    if (response === flow.ordinaryResponse) motion = flow.branch;
    if (response === flow.fallbackResponse) motion = flow.fallback;
  }
  const row = at + layout.heightRow;
  const height: Branch["height"] = [...vector(data, row), data.getFloat32(row + 12, true)];
  const frame = frameBytes(vector(data, at + layout.axisX), vector(data, at + layout.axisY));
  if (
    !curve ||
    !frame ||
    !Number.isFinite(gain) ||
    !Number.isFinite(length) ||
    !(length >= layout.minimumLength) ||
    !height.every(Number.isFinite)
  )
    return;
  return { frame, height, inverseLength: 1 / length, gain, curve, motion };
}

export function readBranchWind(bytes: Uint8Array) {
  const data = view(bytes);
  const root = layout.headerBytes,
    start = root + layout.rootBytes;
  if (
    bytes.byteLength < start ||
    data.getUint32(0) !== layout.magic ||
    data.getUint32(8, true) !== layout.rootTag ||
    data.getUint32(12, true) !== layout.rootBytes ||
    data.getUint32(24, true) !== layout.branchTag ||
    data.getBigUint64(root + layout.arrayReferenceOffset, true) !== BigInt(layout.arrayBlock)
  )
    return;
  const count = data.getUint32(root + layout.countOffset, true);
  if (
    !count ||
    count > encoding.byteMaximum ||
    data.getUint32(28, true) !== count * layout.stride ||
    start + count * layout.stride > data.byteLength
  )
    return;
  const branches: Branch[] = [];
  for (let i = 0; i <= count; i++) {
    const at = i === count ? root + layout.defaultOffset : start + i * layout.stride;
    // A parent chain needs the transforms of all its ancestors. Keep
    // multi-link plants rigid until that route is available as a whole.
    if (data.getUint8(at + layout.parentCount)) return;
    const branch = readBranch(data, at);
    if (!branch) return;
    branches.push(branch);
  }
  return branches;
}

// Map nonnegative coefficients to [0,1) without a model-specific range.
function responseByte(value: number) {
  return Math.min(
    encoding.byteMaximum - 1,
    Math.round(encoding.byteMaximum * (value / (1 + value))),
  );
}

export function encodeBranchWind(
  vertices: number[],
  appearance: AppearanceBuilder,
  branches: Branch[],
) {
  const word = new Uint32Array(1);
  const tag = new Float32Array(word.buffer);
  for (const { first, indices, phase } of appearance.windLinks ?? []) {
    // The packed color and opacity streams replace a whole vertex range.
    // Keep it intact if even one vertex still needs its original attributes.
    if (
      indices.some(
        (index, i) =>
          index >= branches.length || vertices[(first + i) * 4 + 3] !== encoding.ordinaryMaterial,
      )
    )
      continue;
    const parameters = new Uint8Array(indices.length * 4);
    const slopes = new Uint8Array(indices.length);
    for (let i = 0; i < indices.length; i++) {
      const j = (first + i) * 4;
      const { frame, curve, gain, height, inverseLength, motion } = branches[indices[i]];
      // The last row maps model space directly onto the branch axis.
      const h =
        vertices[j] * height[0] +
        vertices[j + 1] * height[1] +
        vertices[j + 2] * height[2] +
        height[3];
      const t = Math.min(1, Math.max(0, h * inverseLength));
      const t2 = t * t;
      const displacement = gain * t2 * (curve[0] + curve[1] * t2);
      const slope = gain * t * inverseLength * (curve[2] + curve[3] * t2);
      parameters.set(frame, i * 4);
      parameters[i * 4 + 3] = responseByte(displacement);
      slopes[i] = responseByte(slope);
      if (motion && phase && phase.length === indices.length * 2) {
        word[0] =
          indices[i] |
          (phase[2 * i] << 8) |
          (phase[2 * i + 1] << 16) |
          (motion << flow.highByteShift);
        vertices[j + 3] = tag[0];
      } else vertices[j + 3] = encoding.material;
    }
    (appearance.terrainColors ??= []).push({ first, values: parameters });
    (appearance.decalOpacity ??= []).push({ first, values: slopes });
  }
}
