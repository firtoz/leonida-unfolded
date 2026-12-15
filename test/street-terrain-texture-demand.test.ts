import { expect, test } from "bun:test";
import { StreetWorld } from "../src/explore/world/street-world";
import { terrainNormalPrefix } from "../src/explore/terrain/street-terrain-material";

test.each(["foreground", "layered", "ordinary"])(
  "a missing %s normal leaves the active terrain plan before the next rebuild",
  (route) => {
    const requests: string[] = [];
    const world = new StreetWorld(
      null,
      [0, 0, 0],
      () => {},
      (id) => requests.push(id),
    );
    const id = terrainNormalPrefix + "missing";
    const neighbor = terrainNormalPrefix + "pending";
    const select = () => {
      world.prepareTerrainTextures(
        [],
        route === "ordinary" ? [id, neighbor] : [],
        route === "ordinary"
          ? []
          : [{ ids: [id, neighbor], focus: route === "foreground" ? -1 : undefined }],
      );
    };
    select();
    world.requestPlannedTextures();
    expect(requests).toEqual([id, neighbor]);
    world.installTexture(id, null, false);
    expect(world.textureSelectionDirty).toBe(true);
    expect(world.terrainMissing.has(id)).toBe(true);
    expect(world.terrainPending.has(neighbor)).toBe(true);
    for (let frame = 0; frame < 5; frame++) world.requestPlannedTextures();
    expect(requests).toEqual([id, neighbor]);
    expect(world.foregroundTerrainTextures).not.toContain(id);
    expect(world.layeredMaterialWanted.has(id)).toBe(false);
    expect(world.terrainWanted.has(id)).toBe(false);
    select();
    world.requestPlannedTextures();
    expect(requests).toEqual([id, neighbor]);
    world.refreshTextures();
    select();
    world.requestPlannedTextures();
    expect(requests).toEqual([id, neighbor, id, neighbor]);
  },
);
