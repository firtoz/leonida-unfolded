import { view } from "../../archives/archive";
import { treeWindLayout, windResponseLayout as layout } from "./street-wind-constants";

export type WindResponse = {
  tree: Float32Array;
  grass: Float32Array;
  flutter: Float32Array;
};

const f32 = Math.fround;
const count = layout.samples;

// The lookup textures store positive half floats rounded toward zero.
function stored(value: number) {
  if (!value) return 0;
  const step = 2 ** Math.max(-24, Math.floor(Math.log2(value)) - 10);
  return Math.trunc(value / step) * step;
}

function bake(data: DataView, ref: number, end: number, red: Float32Array, green?: Float32Array) {
  const link = data.getUint32(ref, true);
  const size = data.getUint16(ref + 8, true);
  const offset = link >>> layout.blockOffsetShift;
  const start = layout.knots + offset;
  const stride = layout.knotBytes;
  if (
    (link & layout.blockMask) !== layout.knotBlock ||
    data.getUint32(ref + 4, true) ||
    size < 2 ||
    size > data.getUint16(ref + 10, true) ||
    offset % stride ||
    start + size * stride > end
  )
    return false;

  const read = (position: number) => data.getFloat32(position, true);
  const last = start + (size - 1) * stride;
  if (read(start) !== 0 || read(last) !== 1) return false;
  for (let row = start; row <= last; row += stride) {
    if (row > start) {
      const span = read(row) - read(row - stride);
      const ratio = span * read(row + layout.inverseInterval);
      if (!(span > 0 && Math.abs(ratio - 1) < layout.maxInverseError)) return false;
    }
    for (const value of [read(row + layout.values), read(row + layout.values + 4)])
      if (!(value >= 0 && value <= 1)) return false;
  }

  let low = start;
  const gain = f32(1 / (count - 1));
  function channel(at: number, t: number) {
    const a = read(at);
    return stored(f32(a + f32(read(at + stride) - a) * t));
  }
  for (let i = 0; i < count; i++) {
    const x = f32(i * gain);
    while (low + stride < last && x >= read(low + stride)) low += stride;
    const t = f32(f32(x - read(low)) * read(low + stride + layout.inverseInterval));
    const values = low + layout.values;
    red[i] = x >= 1 ? stored(read(last + layout.values)) : channel(values, t);
    if (green) green[i] = x >= 1 ? stored(read(last + layout.values + 4)) : channel(values + 4, t);
  }
  return true;
}

export function readWindResponse(bytes: Uint8Array): WindResponse | undefined {
  if (bytes.length < layout.knots) return;
  const data = view(bytes);
  if (
    data.getUint32(0, false) !== treeWindLayout.magic ||
    data.getUint32(8, true) !== layout.rootTag ||
    data.getUint32(12, true) !== layout.rootBytes ||
    data.getUint32(24, true) !== layout.knotTag
  )
    return;
  const end = layout.knots + data.getUint32(28, true);
  if (end > data.getUint32(4, false) || data.getUint32(4, false) > bytes.length) return;
  const tree = new Float32Array(count);
  const grass = new Float32Array(count);
  const flutter = new Float32Array(count);
  if (bake(data, layout.tree, end, tree, flutter) && bake(data, layout.grass, end, grass))
    return { tree, grass, flutter };
}

function sample(table: Float32Array, position: number) {
  const u = Math.min(count - 1, Math.max(0, position * count - 0.5));
  const low = Math.floor(u);
  return table[low] + (table[Math.min(low + 1, count - 1)] - table[low]) * (u - low);
}

// The viewer strength control covers the full bend range. A motion field
// additionally uses the shorter response range for flutter at leaf tips.
export function plantWindResponse(strength: number, curves?: WindResponse) {
  if (!(strength > 0)) return;
  if (!curves) return [1, strength, strength] as const;
  return [
    sample(curves.tree, strength) / strength,
    sample(curves.grass, strength),
    sample(curves.flutter, (strength * layout.bendSpan) / layout.flutterSpan),
  ] as const;
}
