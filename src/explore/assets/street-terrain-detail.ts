import { spxUv3StaticLayout as layout } from "../materials/street-material-constants";
import { detailAtlasSlicePrefix, type TerrainLayers } from "../terrain/street-terrain-material";
import { systemReference } from "./street-drawable-pointers";
import { placementMatrix, type Placement } from "./street-placement";

type Vector = readonly [number, number, number, number];

export function terrainAtlasDetail(
  data: DataView,
  material: number,
  buffers: number,
  slices: Vector,
  layers: Vector[],
  kind: "spx" | "parallax",
  placement?: Placement,
): TerrainLayers["detail"] {
  if (!placement || layers.length !== slices.length) return;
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
  // Neither color nor roughness may leak through when both switches in
  // the long row are zero. The short row can still contain nonzero gains.
  const read = (field: number) =>
    layers.map(([color, normal], lane) =>
      color > 0 || normal > 0
        ? data.getFloat32(small + lane * layout.detailRowBytes + field, true)
        : 0,
    ) as TerrainLayers["primary"];
  const strength = read(layout.detailColorStrength);
  const roughnessLow = read(layout.detailLowRoughness);
  const roughnessHigh = read(layout.detailHighRoughness);
  if (kind === "spx") {
    // Keep the existing normal-only SPX subset.
    for (
      let offset = 0;
      offset < layout.detailSmallBufferBytes;
      offset += Float32Array.BYTES_PER_ELEMENT
    ) {
      if (data.getFloat32(small + offset, true) !== 0) return;
    }
  } else if (
    !strength.every((value) => value >= 0 && value <= 1) ||
    !roughnessLow.every((value) => Math.abs(value) <= 1) ||
    !roughnessHigh.every((value) => Math.abs(value) <= 1) ||
    !layers.some(([color, normal]) => color > 0 || normal > 0)
  )
    return;
  // An unused layer can have a zero UV scale. Keep its multipliers at
  // zero, and avoid passing degenerate gradients to the sampler.
  if (kind === "parallax")
    layers = layers.map((row) => (row.every((value) => value === 0) ? [0, 0, 1, 1] : row));
  const [x, , , y, , , z] = placementMatrix(placement, placement.position);
  const basis = Math.hypot(x, y, z);
  if (
    !Number.isFinite(basis) ||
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
    strength,
    ...(kind === "parallax" ? { roughnessLow, roughnessHigh } : {}),
    u: layers.map((layer) => basis * layer[2]) as TerrainLayers["primary"],
    v: layers.map((layer) => basis * layer[3]) as TerrainLayers["primary"],
    normalStrength: layers.map((layer) => layer[1]) as TerrainLayers["primary"],
  };
}
