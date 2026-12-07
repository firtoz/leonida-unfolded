import { streetCameraClipDepths } from "../view/street-camera-projection.hot";
import {
  streetGarageBookmarkEye,
  streetGarageDepthOwners,
  streetGarageOcclusionView,
} from "../world/street-garage-visibility";
import type { StreetAsset } from "../assets/street-mesh";
import { streetNearPlane } from "../world/street-grid";
import type { Bounds } from "../../map/native-spatial";
import {
  streetDistance,
  streetFrustum,
  streetGeometryFrustum,
  streetViewChanged,
  type StreetStreamView,
} from "./street-priority";
import { streetGeometryStreaming } from "./street-streaming-constants";
import { isValidStreetShadowAxes, streetShadowIntersectsBounds } from "../lighting/street-shadows";
import { streetWebgpuOcclusion } from "../webgpu/street-webgpu-constants";
import {
  hasStreetOccludingDepth,
  sameStreetOcclusionView,
  streetConfirmedObjectOccluder,
  streetConfirmedSolidDepth,
  streetOpaqueOccluder,
  type StreetDepthTiles,
} from "../webgpu/street-webgpu-occlusion";

function garageSolidTiles(tiles: StreetDepthTiles) {
  if (!tiles.garageShell || !tiles.retainSolid || !tiles.solid) return;
  const columns = Math.ceil(tiles.width / streetWebgpuOcclusion.tilePixels);
  const rows = Math.ceil(tiles.height / streetWebgpuOcclusion.tilePixels);
  if (
    !(columns > 0 && rows > 0) ||
    tiles.columns !== columns ||
    tiles.solid.length !== columns * rows
  )
    return;
  return tiles.solid;
}

/**
 * Test a worker request against a retained shell-only sample. Keep the
 * existing foreground loading radius warm, even behind opaque geometry,
 * so leaving the garage does not depend on a round trip through streaming.
 */
export function streetGarageStreamOccluder(
  view: StreetStreamView | undefined,
  camera: StreetStreamView,
  tiles: StreetDepthTiles,
) {
  const solid = garageSolidTiles(tiles);
  if (
    !solid ||
    !sameStreetOcclusionView(camera, view) ||
    !hasStreetOccludingDepth(camera, { ...tiles, values: solid })
  )
    return;
  const occluded = streetOpaqueOccluder(camera, tiles, true);
  const foreground = streetWebgpuOcclusion.minimumObjectDepthMeters ** 2;
  return (bounds: Parameters<typeof occluded>[0]) =>
    streetDistance(bounds, camera.eye) >= foreground && occluded(bounds);
}

export function streetGarageVegetationOccluder(camera: StreetStreamView, tiles: StreetDepthTiles) {
  const volumes = tiles.priorityShadowVolumes;
  if (!garageSolidTiles(tiles) || !volumes?.every(isValidStreetShadowAxes)) return;
  // Materialized placement batches are instanced and cannot enter the planar
  // reflection pass. Missing caster coverage keeps ordinary streaming active.
  const confirmed = streetConfirmedSolidDepth(tiles);
  if (!confirmed) return;
  const covered = streetConfirmedObjectOccluder(camera, tiles, confirmed);
  if (!covered) return;
  const paddedView = streetFrustum(camera, 1 + 2 / Math.min(tiles.width, tiles.height));
  return (bounds: Bounds) =>
    bounds.every(
      (value, axis) => Number.isFinite(value) && (axis >= 3 || value <= bounds[axis + 3]),
    ) &&
    (!paddedView(bounds, Infinity) || covered(bounds)) &&
    !volumes.some((axes) => streetShadowIntersectsBounds(axes, bounds));
}

// An active or unknown shadow consumer needs per-placement bounds. The
// ordinary distant vegetation batches are instanced and do not enter the
// planar reflection pass.
export function streetGarageCanPostponeDistantVegetation(
  camera: StreetStreamView,
  tiles: StreetDepthTiles,
) {
  if (tiles.priorityShadowVolumes?.length !== 0) return false;
  const { scale } = streetCameraClipDepths(camera);
  const { solidObjectDepthMeters, depthMargin } = streetWebgpuOcclusion;
  const limit = scale - streetNearPlane / solidObjectDepthMeters - depthMargin;
  return garageSolidTiles(tiles)?.every((depth) => depth < limit) ?? false;
}

export function retainGarageFarVegetation(wanted: string[], known: readonly string[]) {
  const base = (id: string) => id.replace(/(?::atlas)?:far$/, "");
  const selected = new Set(wanted.map(base));
  for (const id of known) {
    if (!id.startsWith("packed-impostor:") && !id.endsWith(":far")) continue;
    const family = base(id);
    if (selected.has(family)) continue;
    selected.add(family);
    wanted.push(id);
  }
}

// These two native supports are the only early archive reads added by the
// garage policy. An incomplete catalog leaves the ordinary region path in charge.
export function missingGarageSupports<
  T extends Pick<StreetAsset, "id" | "kind" | "indexed" | "placement">,
>(assets: readonly T[], known: ReadonlySet<string>) {
  const missing: T[] = [];
  for (const owner of streetGarageDepthOwners) {
    if (known.has(owner)) continue;
    const asset = assets.find(
      (candidate) =>
        candidate.id === owner &&
        (candidate.kind === undefined || candidate.kind === "structure") &&
        candidate.indexed &&
        candidate.placement,
    );
    if (!asset) return [];
    missing.push(asset);
  }
  return missing;
}

// The wider scope admits the two small foreground jobs near the garage.
// Only wait for shell proof around the known enclosed starting position.
export function nearGarageProofOrigin(camera: StreetStreamView) {
  return (
    Math.hypot(
      camera.eye[0] - streetGarageBookmarkEye[0],
      camera.eye[1] - streetGarageBookmarkEye[1],
      camera.eye[2] - streetGarageBookmarkEye[2],
    ) <= streetWebgpuOcclusion.minimumObjectDepthMeters
  );
}

// Nearby preview opening verified against the ordinary garage layout.
const garageExit = [-235.313, -1176.903] as const;
const exitX = garageExit[0] - streetGarageBookmarkEye[0];
const exitY = garageExit[1] - streetGarageBookmarkEye[1];
const exitLength = Math.hypot(exitX, exitY);

export function garageExitPrewarmView(
  camera: StreetStreamView,
  origin: readonly [number, number, number] = [0, 0, 0],
) {
  const [x, y] = camera.eye;
  return (
    streetGarageOcclusionView(camera, origin) &&
    Math.hypot(x + origin[0] - garageExit[0], y + origin[1] - garageExit[1]) <=
      streetGeometryStreaming.garageExitPrewarmMeters &&
    facesGarageExit(camera)
  );
}

function facesGarageExit({ yaw, fov }: StreetStreamView) {
  if (fov === undefined || !Number.isFinite(fov) || fov <= 0) return false;
  const facing = (Math.cos(yaw) * exitX + Math.sin(yaw) * exitY) / exitLength;
  return facing >= Math.cos((Math.min(90, fov) * Math.PI) / 360);
}

/** Streaming may depart once per region, independently of the renderer's depth proof. */
export class StreetGarageDeparture {
  private state: "unproved" | "proved" | "departed" = "unproved";

  get departed() {
    return this.state === "departed";
  }

  noteProof() {
    if (this.state === "unproved") this.state = "proved";
  }

  update(camera: StreetStreamView, origin?: readonly [number, number, number]) {
    if (
      this.state !== "proved" ||
      !streetGarageOcclusionView(camera, origin) ||
      (withinGarageSideOfExit(camera, origin) && !facesGarageExit(camera))
    )
      return false;
    this.state = "departed";
    return true;
  }

  reset() {
    this.state = "unproved";
  }
}

export function garagePrewarmViewAdvanced(previous: StreetStreamView, camera: StreetStreamView) {
  const [x, y, z] = camera.eye;
  return (
    Math.hypot(x - previous.eye[0], y - previous.eye[1], z - previous.eye[2]) >=
      streetGeometryStreaming.garageExitPrewarmRetryMeters || streetViewChanged(camera, previous)
  );
}

export function selectGarageExitWoody<T extends { bounds: Bounds }>(
  rows: readonly T[],
  camera: StreetStreamView,
  limit: number,
) {
  const visible = streetGeometryFrustum(camera);
  return rows
    .map((row) => ({ row, distance: streetDistance(row.bounds, camera.eye) }))
    .filter(
      ({ row, distance }) =>
        distance <= streetGeometryStreaming.garageExitWoodyRangeMeters ** 2 &&
        visible(row.bounds, Infinity),
    )
    .sort((a, b) => a.distance - b.distance)
    .slice(0, limit)
    .map(({ row }) => row);
}

// End garage-specific work when the camera reaches the audited exit plane.
export function withinGarageSideOfExit(
  camera: StreetStreamView,
  origin: readonly [number, number, number] = [0, 0, 0],
) {
  if (!streetGarageOcclusionView(camera, origin)) return false;
  const [x, y] = camera.eye;
  return (x + origin[0] - garageExit[0]) * exitX + (y + origin[1] - garageExit[1]) * exitY < 0;
}

export function garageStreamingViewBoundaryChanged(
  previous: StreetStreamView,
  camera: StreetStreamView,
  origin: readonly [number, number, number],
) {
  if (
    (!streetGarageOcclusionView(previous, origin) && !streetGarageOcclusionView(camera, origin)) ||
    sameStreetOcclusionView(previous, camera)
  )
    return false;
  return (
    withinGarageSideOfExit(previous, origin) !== withinGarageSideOfExit(camera, origin) ||
    garageExitPrewarmView(previous, origin) !== garageExitPrewarmView(camera, origin)
  );
}

export function withinGarageReplayReadRange(bounds: Bounds, camera: StreetStreamView) {
  return (
    !bounds.every(Number.isFinite) ||
    streetDistance(bounds, camera.eye) <= streetWebgpuOcclusion.solidObjectDepthMeters ** 2
  );
}
