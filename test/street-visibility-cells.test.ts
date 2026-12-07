import { expect, test } from "bun:test";
import type { Bounds } from "../src/map/native-spatial";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { streetFrustum } from "../src/explore/streaming/street-priority";
import { StreetWorld } from "../src/explore/world/street-world";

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
