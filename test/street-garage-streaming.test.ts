import { expect, test } from "bun:test";
import { retainDistantVegetation } from "../src/explore/foliage/street-vegetation";
import {
  StreetGarageDeparture,
  garageExitPrewarmView,
  garagePrewarmViewAdvanced,
  garageStreamingViewBoundaryChanged,
  missingGarageSupports,
  nearGarageProofOrigin,
  selectGarageExitWoody,
  streetGarageCanPostponeDistantVegetation,
  streetGarageStreamOccluder,
  streetGarageVegetationOccluder,
  withinGarageSideOfExit,
  withinGarageReplayReadRange,
} from "../src/explore/streaming/street-garage-streaming";
import {
  streetGarageBookmarkEye,
  streetGarageDepthOwners,
} from "../src/explore/world/street-garage-visibility";
import type { StreetAsset } from "../src/explore/assets/street-mesh";
import type { Bounds } from "../src/map/native-spatial";
import {
  allowsStreetGeometry,
  streetGeometryFrustum,
  type StreetStreamView,
} from "../src/explore/streaming/street-priority";
import { streetWebgpuOcclusion } from "../src/explore/webgpu/street-webgpu-constants";
import type { StreetDepthTiles } from "../src/explore/webgpu/street-webgpu-occlusion";

const camera: StreetStreamView = {
  eye: [0, 0, 0],
  yaw: 0,
  pitch: 0,
  fov: 90,
  aspect: 1,
  pixelHeight: 720,
  farPlane: 180,
};
const tile = streetWebgpuOcclusion.tilePixels;
const sample = (): StreetDepthTiles => ({
  width: 4 * tile,
  height: 4 * tile,
  columns: 4,
  values: new Float32Array(16),
  solid: new Float32Array(16).fill(0.96),
  garageShell: true,
  retainSolid: true,
});

test("garage streaming requires tagged resident shell depth for the exact view", () => {
  const tiles = sample();
  expect(streetGarageStreamOccluder(undefined, camera, tiles)).toBeUndefined();
  expect(streetGarageStreamOccluder({ ...camera, yaw: 0.01 }, camera, tiles)).toBeUndefined();
  expect(
    streetGarageStreamOccluder(camera, camera, { ...tiles, garageShell: undefined }),
  ).toBeUndefined();
  expect(
    streetGarageStreamOccluder(camera, camera, { ...tiles, retainSolid: undefined }),
  ).toBeUndefined();
  expect(streetGarageStreamOccluder(camera, camera, { ...tiles, columns: 3 })).toBeUndefined();
  expect(streetGarageStreamOccluder(camera, camera, tiles)).toBeDefined();
});

test("garage streaming retains nearby bounds and falls back at an aperture", () => {
  const tiles = sample();
  const occludes = streetGarageStreamOccluder(camera, camera, tiles)!;
  expect(occludes([24, -1, -1, 26, 1, 1])).toBe(true);
  expect(occludes([10, -1, -1, 11, 1, 1])).toBe(false);
  expect(occludes([24, 30, 0, 26, 31, 1])).toBe(false);
  tiles.solid![5] = 1;
  expect(occludes([24, -1, -1, 26, 1, 1])).toBe(false);
  tiles.solid!.fill(1);
  expect(streetGarageStreamOccluder(camera, camera, tiles)).toBeUndefined();
});

test("garage distant vegetation needs a sealed view and no active shadow consumers", () => {
  const tiles = { ...sample(), priorityShadowVolumes: [] };
  expect(streetGarageCanPostponeDistantVegetation(camera, tiles)).toBe(true);
  expect(
    streetGarageCanPostponeDistantVegetation(camera, {
      ...tiles,
      priorityShadowVolumes: undefined,
    }),
  ).toBe(false);
  expect(
    streetGarageCanPostponeDistantVegetation(camera, {
      ...tiles,
      priorityShadowVolumes: [
        [
          [1, 0, 0, 0],
          [0, 1, 0, 0],
          [0, 0, 1, 0],
        ],
      ],
    }),
  ).toBe(false);
  tiles.solid![0] = 1;
  expect(streetGarageCanPostponeDistantVegetation(camera, tiles)).toBe(false);
  expect(streetGarageCanPostponeDistantVegetation(camera, { ...tiles, solid: undefined })).toBe(
    false,
  );
});

test("garage vegetation needs matching camera depth and an independent caster exclusion", () => {
  const tiles = sample();
  const outside: Bounds = [24, -1, -1, 26, 1, 1];
  expect(streetGarageVegetationOccluder(camera, tiles)).toBeUndefined();
  const noCasters = { ...tiles, priorityShadowVolumes: [] };
  expect(streetGarageVegetationOccluder(camera, noCasters)?.(outside)).toBe(true);
  expect(streetGarageVegetationOccluder(camera, noCasters)?.([24, 40, -1, 26, 42, 1])).toBe(true);
  expect(streetGarageVegetationOccluder(camera, noCasters)?.([24, 40, -1, 26, NaN, 1])).toBe(false);
  expect(
    streetGarageVegetationOccluder(camera, {
      ...noCasters,
      values: new Float32Array(16).fill(1),
    })?.(outside),
  ).toBe(false);
  expect(
    streetGarageVegetationOccluder(camera, {
      ...noCasters,
      priorityShadowVolumes: [
        [
          [1, 0, 0, -25],
          [0, 1, 0, 0],
          [0, 0, 1, 0],
        ],
      ],
    })?.(outside),
  ).toBe(false);
  expect(
    streetGarageVegetationOccluder(camera, { ...noCasters, values: new Float32Array(1) }),
  ).toBeUndefined();
  expect(
    streetGarageVegetationOccluder(camera, { ...noCasters, priorityShadowVolumes: [[]] }),
  ).toBeUndefined();
});

test("garage deferral retains distant vegetation without replacing selected near variants", () => {
  const wanted = ["front"];
  retainDistantVegetation(wanted, [
    "front:far",
    "hidden:atlas:far",
    "hidden:far",
    "packed-impostor:known",
    "packed-impostor:known",
    "near-not-in-current-region",
  ]);
  expect(wanted).toEqual(["front", "hidden:atlas:far", "packed-impostor:known"]);
});

test("only missing indexed supports are prioritized and incomplete support falls back", () => {
  const [shell, floor] = streetGarageDepthOwners;
  const placement: NonNullable<StreetAsset["placement"]> = {
    position: [0, 0, 0],
    rotation: [0, 0, 0, 1],
    scale: [1, 1],
  };
  type Support = Pick<StreetAsset, "id" | "kind" | "indexed" | "placement">;
  const shellAsset: Support = { id: shell, indexed: true, placement };
  const floorAsset: Support = { id: floor, indexed: true, placement };
  const unrelated = { id: "synthetic", indexed: true as const, placement };
  expect(missingGarageSupports([floorAsset, unrelated, shellAsset], new Set())).toEqual([
    shellAsset,
    floorAsset,
  ]);
  expect(missingGarageSupports([floorAsset], new Set([shell]))).toEqual([floorAsset]);
  expect(missingGarageSupports([shellAsset], new Set())).toEqual([]);
  expect(missingGarageSupports([shellAsset, { ...floorAsset, kind: "prop" }], new Set())).toEqual(
    [],
  );
});

test("the bounded proof wait excludes the outer garage approach", () => {
  const [x, y, z] = streetGarageBookmarkEye;
  expect(nearGarageProofOrigin({ ...camera, eye: [x, y, z] })).toBe(true);
  expect(nearGarageProofOrigin({ ...camera, eye: [x, y + 20, z] })).toBe(false);
});

test("woody prewarm qualifies only the near approach facing outward", () => {
  const approaching: StreetStreamView = {
    ...camera,
    eye: [-237.55, -1189.678, 2.926],
    yaw: Math.PI * 0.44,
  };
  expect(garageExitPrewarmView(approaching)).toBe(true);
  expect(garageExitPrewarmView({ ...approaching, yaw: approaching.yaw + Math.PI })).toBe(false);
  expect(garageExitPrewarmView({ ...approaching, eye: streetGarageBookmarkEye })).toBe(false);
});

test("woody prewarm picks a fixed window of nearest on-screen candidates", () => {
  const row = (id: string, bounds: Bounds) => ({ id, bounds });
  const near = row("near", [15, -1, -1, 17, 1, 1]);
  const mid = row("mid", [46, -1, -1, 50, 1, 1]);
  const far = row("far", [82, -1, -1, 84, 1, 1]);
  const behind = row("behind", [-10, -1, -1, -8, 1, 1]);
  expect(selectGarageExitWoody([far, mid, behind, near], camera, 2)).toEqual([near, mid]);
  expect(selectGarageExitWoody([far, mid, behind, near], camera, 1)).toEqual([near]);
});

test("garage-specific work ends at the door with either world or relative camera coordinates", () => {
  expect(withinGarageSideOfExit({ ...camera, eye: streetGarageBookmarkEye })).toBe(true);
  expect(withinGarageSideOfExit({ ...camera, eye: [-235.313, -1176.903, 2.926] })).toBe(false);
  expect(withinGarageSideOfExit({ ...camera, eye: [-235.284, -1176.737, 2.926] })).toBe(false);
  expect(withinGarageSideOfExit({ ...camera, eye: [0, 0, 0] }, streetGarageBookmarkEye)).toBe(true);
  expect(
    withinGarageSideOfExit({ ...camera, eye: [5.103, 29.31, 0] }, streetGarageBookmarkEye),
  ).toBe(false);
});

test("a live near-first replay retains mixed batches with a nearby visible placement", () => {
  const far: Bounds = [50, -1, -1, 52, 1, 1];
  const near: Bounds = [15, -1, -1, 17, 1, 1];
  const outside: Bounds = [-12, -1, -1, -10, 1, 1];
  const gate = { view: camera, visible: streetGeometryFrustum(camera) };
  const staged = {
    ...gate,
    admits: (bounds: Bounds) => withinGarageReplayReadRange(bounds, camera),
  };
  expect(allowsStreetGeometry({ bounds: [far] }, gate)).toBe(true);
  expect(allowsStreetGeometry({ bounds: [far] }, staged)).toBe(false);
  expect(allowsStreetGeometry({ bounds: [far, near] }, staged)).toBe(true);
  expect(allowsStreetGeometry({ bounds: [far, outside] }, staged)).toBe(false);
  expect(allowsStreetGeometry({ bounds: [far, near] }, { ...staged, occludes: () => true })).toBe(
    false,
  );
});

test("garage exit view updates bypass the normal camera throttle only at a boundary", () => {
  const origin = [-240, -1200, 0] as const;
  const inside: StreetStreamView = { ...camera, yaw: Math.PI * 0.44, eye: [4.5, 22.9, 2.926] };
  const throughDoor: StreetStreamView = { ...inside, eye: [4.7, 23.25, 2.926] };
  const sameSide: StreetStreamView = { ...inside, eye: [4.5, 22.95, 2.926] };
  const turned: StreetStreamView = { ...inside, yaw: inside.yaw + Math.PI };
  expect(garageStreamingViewBoundaryChanged(inside, throughDoor, origin)).toBe(true);
  expect(garageStreamingViewBoundaryChanged(inside, sameSide, origin)).toBe(false);
  expect(garageStreamingViewBoundaryChanged(turned, inside, origin)).toBe(true);
  expect(garageStreamingViewBoundaryChanged(inside, inside, origin)).toBe(false);
  expect(garageStreamingViewBoundaryChanged(inside, throughDoor, [0, 0, 0])).toBe(false);
});

test("garage departure hands streaming back once, even if the outward and inward views prove again", () => {
  const departure = new StreetGarageDeparture();
  const indoor: StreetStreamView = { ...camera, eye: streetGarageBookmarkEye, yaw: -Math.PI / 3 };
  const outward = { ...indoor, yaw: Math.PI * 0.44 };
  expect(garageExitPrewarmView(outward)).toBe(false);
  expect(departure.update(outward)).toBe(false);
  departure.noteProof();
  expect(departure.update(indoor)).toBe(false);
  expect(departure.update(outward)).toBe(true);
  expect(departure.departed).toBe(true);
  departure.noteProof();
  expect(departure.update(indoor)).toBe(false);
  expect(departure.update(outward)).toBe(false);
  expect(departure.departed).toBe(true);

  departure.reset();
  expect(departure.departed).toBe(false);
  expect(departure.update(outward)).toBe(false);
  departure.noteProof();
  expect(departure.update(outward)).toBe(true);
});

test("an armed garage departure ignores unrelated and invalid views and admits the exit plane", () => {
  const departure = new StreetGarageDeparture();
  const origin = [-240, -1200, 0] as const;
  const inward = { ...camera, eye: [4.687, 23.097, 2.926] as const, yaw: -Math.PI / 2 };
  departure.noteProof();
  expect(departure.update(camera)).toBe(false);
  expect(departure.update({ ...inward, farPlane: undefined }, origin)).toBe(false);
  expect(departure.update(inward)).toBe(false);
  expect(departure.departed).toBe(false);
  expect(departure.update({ ...inward, eye: [4.716, 23.263, 2.926] }, origin)).toBe(true);
});

test("empty prewarm selection may retry after meaningful movement only", () => {
  expect(garagePrewarmViewAdvanced(camera, camera)).toBe(false);
  expect(garagePrewarmViewAdvanced(camera, { ...camera, eye: [0, 2, 0] })).toBe(false);
  expect(garagePrewarmViewAdvanced(camera, { ...camera, eye: [0, 4, 0] })).toBe(true);
  expect(garagePrewarmViewAdvanced(camera, { ...camera, yaw: Math.PI / 3 })).toBe(true);
});
