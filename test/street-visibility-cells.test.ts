import { expect, test } from "bun:test";
import type { Bounds } from "../src/map/native-spatial";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { streetFrustum } from "../src/explore/streaming/street-priority";
import { StreetWorld } from "../src/explore/world/street-world";
import type { InteriorScene } from "../src/explore/world/street-interior";

const camera = {
  eye: [0, 0, 10] as const,
  yaw: 0,
  pitch: 0,
  aspect: 1.5,
  fov: 65,
  farPlane: 400,
};

function mesh(id: string, bounds: Bounds, kind: StreetChunk["kind"] = "structure"): StreetChunk {
  return {
    id,
    bounds,
    kind,
    origin: [0, 0, 0],
    vertices: new Float32Array(),
    indices: new Uint16Array(),
  };
}

function world() {
  return new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
}

test("visibility cells skip members without changing scene order or the navigation pass", () => {
  const scene = world();
  const objects = Array.from({ length: 75 }, (_, index) => {
    const x = index % 2 === 0 ? 140 : -130;
    return mesh(String(index), [x, -4, 0, x + 2, 4, 12]);
  });
  scene.install(null, objects);
  const visible = () =>
    scene["visibleChunks"](camera, streetFrustum(camera), true).visible.map(
      (entry) => entry.mesh.id,
    );
  expect(visible().slice(0, 3)).toEqual(["0", "2", "4"]);
  scene.install(null, [mesh("3", [230, -4, 0, 235, 4, 12])]);
  scene.install(null, [mesh("32", [-230, -4, 0, -225, 4, 12])]);
  scene.setNavigation(true);
  scene.installNavigation(["nav"], [mesh("nav", [10, -2, 0, 20, 2, 4], "navigation")]);
  const grouped = visible();
  expect(grouped.slice(0, 5)).toEqual(["0", "2", "3", "4", "6"]);
  expect(grouped.at(-1)).toBe("nav");
  expect([...scene["visibilityCandidates"]()].some(({ mesh }) => mesh.id === "1")).toBeFalse();
  expect(grouped.includes("32")).toBeFalse();
  scene.install(
    objects.filter(({ id }) => id !== "0").map(({ id }) => id),
    [],
  );
  const afterRemoval = visible();
  expect(afterRemoval).toEqual(grouped.slice(1));
  Object.defineProperty(scene, "visibilityCandidates", { value: () => scene["chunks"].values() });
  scene["visibilityPlan"] = undefined;
  expect(visible()).toEqual(afterRemoval);
});

test("visibility cell rejection accounts for extended LOD horizons", () => {
  const scene = world();
  const far = mesh("far", [130, -2, 0, 135, 2, 12]);
  far.drawDistance = 100;
  scene.install(null, [far, mesh("behind", [-150, -2, 0, -140, 2, 12])]);
  Object.defineProperty(scene, "webgpuPreview", {
    value: { meshLodScale: 1.35, foliageLodScale: 1, modelLodScaleAt: () => 1.35 },
  });
  const plan = scene["visibleChunks"](camera, streetFrustum(camera), true);
  expect(plan.visible.map(({ mesh }) => mesh.id)).toEqual(["far"]);
  expect(scene["chunks"].get("far")?.visibilityCell?.visible).toBeFalse();
});

test("inside a room, only the authored coarse parent is paired with its visible detail", () => {
  const scene = world();
  const bounds: Bounds = [-2, -5, 7, 9, 5, 20];
  const interior: InteriorScene = {
    id: "interior",
    placement: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1] },
    bounds,
    rooms: [bounds, bounds],
    portals: [],
    lodParent: [12, 2],
    spatial: {
      bounds,
      volumes: [
        {
          room: 1,
          bounds,
          vertices: [
            [-2, -5, 7],
            [9, -5, 7],
            [-2, 5, 7],
            [-2, -5, 20],
          ],
          triangles: Uint16Array.of(0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3),
        },
      ],
    },
  };
  const detail = mesh("room", [4, -3, 8, 6, 3, 12]);
  detail.interior = { scene: interior, rooms: [1] };
  const coarse = mesh("coarse", bounds);
  coarse.placementLod = { map: 12, ordinal: 2, level: 1, children: 8 };
  const unrelated = mesh("unrelated", bounds);
  unrelated.placementLod = { ...coarse.placementLod, ordinal: 3 };
  scene.install(null, [coarse, unrelated, detail]);

  const plan = scene["visibleChunks"](camera, streetFrustum(camera), true);
  expect(
    [...plan.replacements].map(([parent, children]) => [
      parent.mesh.id,
      children.map(({ mesh }) => mesh.id),
    ]),
  ).toEqual([["coarse", ["room"]]]);

  const outside = { ...camera, eye: [-10, 0, 10] as const };
  const outsidePlan = scene["visibleChunks"](outside, streetFrustum(outside), true);
  expect(outsidePlan.replacements.size).toBe(0);
  expect(outsidePlan.visible.some(({ mesh }) => mesh.id === "coarse")).toBeTrue();

  interior.portals.push({
    from: 1,
    to: 0,
    plane: [1, 0, 0, 2],
    corners: [
      [2, -1, 9],
      [2, 1, 9],
      [2, 1, 11],
      [2, -1, 11],
    ],
  });
  scene.resetInteriorCamera();
  const portalPlan = scene["visibleChunks"](camera, streetFrustum(camera), true);
  const parent = portalPlan.visible.find(({ mesh }) => mesh.id === "coarse")!;
  const clip = portalPlan.interiorLodExteriorClips?.get(parent);
  expect(portalPlan.replacements.has(parent)).toBeTrue();
  expect(clip?.length).toBe(16);
  expect(portalPlan.interiorClipEdges).toContain(clip!);
});

test("distance bands retain separate mesh, vegetation and fallback horizons", () => {
  const scene = world();
  const bounds: Bounds = [41, -2, 8, 43, 2, 12];
  const model = mesh("structure", bounds);
  model.drawDistance = 32;
  const named = mesh("tree", bounds);
  named.modelName = "veg_tree";
  named.drawDistance = 50;
  const detail = mesh("detail", bounds, "foliage");
  detail.vegetation = 50;
  const fallback = mesh("fallback", bounds, "foliage");
  fallback.vegetation = 50;
  fallback.vegetationLod = { key: "tree", level: 1, count: 1, fallback: true };
  scene.install(null, [model, named, detail, fallback]);
  Object.defineProperty(scene, "webgpuPreview", {
    value: {
      meshLodScale: 1.35,
      foliageLodScale: 1,
      distanceQuality: { nearMeters: 10, farMeters: 30 },
      modelLodScaleAt: (distance: number, foliage = false) =>
        foliage && distance > 30 ** 2 ? 0.7 : foliage ? 1 : 1.35,
    },
  });
  const visible = (x: number) => {
    const view = { ...camera, eye: [x, 0, 10] as const };
    return scene.visibleChunks(view, streetFrustum(view), true).visible.map(({ mesh }) => mesh.id);
  };
  expect(visible(0)).toEqual(["structure", "tree", "fallback"]);
  expect(visible(20)).toEqual(["structure", "tree", "detail", "fallback"]);
});
