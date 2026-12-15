import type { StreetChunk } from "../assets/street-mesh";
import { plantLevelSelection, plantLevelSettings } from "../foliage/street-plant-level-constants";
import type { StreetWebgpuPreview } from "../webgpu/street-webgpu-preview";
import {
  StreetPlantSelection,
  type PlantLevelCommand,
} from "../webgpu/street-webgpu-plant-levels.hot";
import { streetAffineInstanceLayout } from "./street-instance-layout";
import { setPlantLevelCuts, stillBeyondPlantLevels } from "./street-plant-levels.hot";
import { sameStreetInstanceRanges } from "./street-visible-instances";
import type { StreetWorld } from "./street-world";
import type { InstanceRange } from "./street-world-types";

type Layout = {
  boxes: Float32Array;
  tileAt: Uint32Array;
  poses: Float32Array;
  scale: number;
  cuts: Float64Array;
  oneMask: boolean;
  visible?: InstanceRange[];
  x: number;
  y: number;
  z: number;
  first: number;
  last: number;
  nearest: number;
  farCut: number;
};
const layouts = new WeakMap<StreetChunk, Layout | null>();

function layout(mesh: StreetChunk) {
  const levels = mesh.plantLevels!,
    spans = mesh.appearance!.spans;
  if (
    levels.length < 2 ||
    levels.length > plantLevelSelection.levels ||
    levels[0].firstSpan !== 0 ||
    mesh.vegetationLod ||
    mesh.placementLod ||
    mesh.cropCanopy ||
    mesh.packedSlodCenter ||
    mesh.interior ||
    spans.some(
      (span) =>
        !span.texture ||
        !span.cutout ||
        span.overlay ||
        span.water ||
        span.terrain ||
        span.vertexPalette ||
        span.surfacePalette ||
        span.instancePalette ||
        span.propLayers ||
        span.staticLayers ||
        span.room ||
        span.road ||
        span.fallback ||
        span.ground,
    )
  )
    return null;
  // An authored geometry box need not contain its pivot. These exact extrema
  // are computed only once, in the same coordinate space as the eye.
  const { poses, tiles } = mesh.instances!;
  const stride = streetAffineInstanceLayout.strideFloats;
  const total = poses.length / stride;
  if (!Number.isInteger(total) || total <= 0 || total > plantLevelSelection.maxInstances)
    return null;
  const tileCount = tiles?.length ?? 1;
  const boxes = new Float32Array(tileCount * 6);
  const tileAt = new Uint32Array(total);
  let end = 0;
  for (let i = 0; i < tileCount; i++) {
    const start = tiles?.[i].first ?? 0;
    const count = tiles?.[i].count ?? total;
    if (start !== end || !Number.isInteger(count) || count <= 0 || start + count > total)
      return null;
    end = start + count;
    tileAt.fill(i, start, end);
    const base = i * 6;
    for (let j = 0; j < 3; j++) {
      let low = Infinity,
        high = -Infinity;
      for (let k = start; k < end; k++) {
        const p = poses[k * stride + j];
        low = Math.min(low, p);
        high = Math.max(high, p);
      }
      if (!Number.isFinite(low) || !Number.isFinite(high)) return null;
      boxes[base + j] = low;
      boxes[base + j + 3] = high;
    }
  }
  if (end !== total) return null;
  return {
    boxes,
    tileAt,
    poses,
    scale: NaN,
    x: NaN,
    y: NaN,
    z: NaN,
    first: 0,
    last: 0,
    nearest: 0,
    farCut: 0,
    oneMask: spans.every((span) => span.texture === spans[0].texture),
    cuts: new Float64Array(levels.length - 1),
  };
}

export type ResidentPlantLevels = {
  first: number;
  last: number;
  command?: (level: number, first: number, count: number) => PlantLevelCommand;
};

export function residentPlantDraws(
  world: StreetWorld,
  preview: StreetWebgpuPreview,
  mesh: StreetChunk,
  eye: readonly [number, number, number],
  scale: number,
  visible: InstanceRange[] | undefined,
  ready: number,
  shadow = false,
): ResidentPlantLevels | undefined {
  const pipeline = preview.plantLevelPipeline;
  if (
    !pipeline ||
    !preview.initialSceneReady ||
    !preview.canRecoverVisiblePlantColor ||
    preview.inspection?.active ||
    preview.meshDebugDraws ||
    (!shadow && !preview.pass?.drawIndexedIndirect) ||
    !mesh.instances?.affine ||
    !mesh.appearance ||
    mesh.kind !== "foliage" ||
    ready !== (1 << mesh.plantLevels!.length) - 1 ||
    visible?.length === 0
  )
    return;
  const geometry = preview.geometry.get(mesh);
  if (!geometry?.poses || geometry.poseSource !== mesh.instances.poses) return;
  let resident = layouts.get(mesh);
  if (resident === undefined || (resident && resident.poses !== mesh.instances.poses)) {
    resident = layout(mesh);
    layouts.set(mesh, resident);
  }
  if (!resident || (shadow && !resident.oneMask)) return;
  const { boxes, tileAt, cuts } = resident;
  const sameScale = resident.scale === scale;
  if (!sameScale) {
    resident.farCut = setPlantLevelCuts(
      mesh.plantLevels!,
      scale * (mesh.packedPlantRange ? plantLevelSettings.packedRangeScale : 1),
      cuts,
    );
    resident.scale = scale;
  }
  let { first, last } = resident;
  const same =
    resident.visible === visible ||
    (visible && resident.visible && sameStreetInstanceRanges(visible, resident.visible));
  const sameEye = resident.x === eye[0] && resident.y === eye[1] && resident.z === eye[2];
  const reuse =
    same &&
    ((sameScale && sameEye) ||
      (first === cuts.length &&
        stillBeyondPlantLevels(resident, eye, resident.nearest, resident.farCut)));
  if (!reuse) {
    // Only the visible intervals can contribute. Conservatively include each
    // touched tile's pivot box, even if an interval covers just part of it.
    let nearest = Infinity,
      farthest = 0;
    ranges: for (let r = 0; r < (visible?.length ?? 1); r++) {
      const first = visible?.[r].first ?? 0;
      const last = first + (visible?.[r].count ?? tileAt.length) - 1;
      const stop = tileAt[last];
      for (let tile = tileAt[first]; tile <= stop; tile++) {
        const base = tile * 6;
        let min = 0,
          max = 0;
        for (let i = 0; i < 3; i++) {
          const a = boxes[base + i] - eye[i],
            b = boxes[base + i + 3] - eye[i];
          const d = Math.max(0, a, -b);
          min += d * d;
          max += Math.max(a * a, b * b);
        }
        nearest = Math.min(nearest, min);
        farthest = Math.max(farthest, max);
        if (nearest <= cuts[0] && farthest > cuts[cuts.length - 1]) break ranges;
      }
    }
    first = last = 0;
    while (first < cuts.length && nearest > cuts[first]) first++;
    while (last < cuts.length && farthest > cuts[last]) last++;
    resident.visible = visible;
    resident.x = eye[0];
    resident.y = eye[1];
    resident.z = eye[2];
    resident.first = first;
    resident.last = last;
    resident.nearest = nearest;
  }
  // A single tier reuses the original accepted ranges without a dispatch.
  if (first === last) return { first, last };

  // The focus ray identifies the rendered span from its original pose IDs.
  // Recover exact per-tier ranges on capture frames without a GPU readback.
  if (!shadow && preview.recordFocusCutout) return;

  // Every potentially submitted material must already be resident. Otherwise
  // the CPU selector determines exactly which textures need to be requested.
  const spans = mesh.appearance.spans;
  for (const span of spans) {
    const key = span.texture!;
    const diffuse = (!shadow && world.closeTextures.get(key)) || world.textures.get(key);
    if (!diffuse || !preview.textures.has(diffuse)) return;
    if (!shadow && mesh.terrainTangents) {
      const normal =
        (span.bump && world.terrainTextures.get(span.bump)) || world.detailNormals.get(diffuse);
      const spec = normal && span.plantSurface && world.terrainTextures.get(span.plantSurface.spec);
      if (
        (normal && (!geometry.tangents || !preview.textures.has(normal))) ||
        (spec && !preview.textures.has(spec))
      )
        return;
    }
  }
  const selection = (preview.plantSelection ??= new StreetPlantSelection(preview.device, pipeline));
  const command = selection.add(
    mesh.instances.poses,
    geometry.poses,
    eye,
    cuts,
    visible,
    spans.length,
  );
  if (command) return { first, last, command };
}
