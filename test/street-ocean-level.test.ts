import { expect, test } from "bun:test";
import { readStreetEnvironment } from "../src/explore/environment/street-environment";
import { streetOceanFromElevation } from "../src/explore/water/street-ocean";

test("ocean level presets read signed offsets only from water level modifiers", () => {
  const environment = readStreetEnvironment([
    '<?xml version="1.0"?><timecycle_modifier_data>' +
      ["default", "high", "low", "surge", "unrelated"]
        .map(
          (name, i) =>
            '<modifier name="water_level_' +
            name +
            '"><water_ocean_tidal_offset>' +
            [0, 0.42, -0.42, 1, 3][i] +
            " 0.0</water_ocean_tidal_offset></modifier>",
        )
        .join("") +
      "</timecycle_modifier_data>",
  ]);
  expect(environment?.oceanLevels).toEqual([
    { name: "default", meters: 0 },
    { name: "high", meters: 0.42 },
    { name: "low", meters: -0.42 },
    { name: "surge", meters: 1 },
  ]);
});

test("the surface moves across connected terrain while the underlying bed stays put", () => {
  const elevation = new Uint16Array(25).fill(28100);
  for (let y = 0; y < 5; y++) {
    elevation[5 * y] = 27700;
    elevation[5 * y + 1] = 28000;
  }
  elevation[13] = 27500;
  const build = (level: number) => {
    const ocean = streetOceanFromElevation(
      [0, -1, 1, 1],
      elevation,
      5,
      5,
      undefined,
      undefined,
      undefined,
      level,
    );
    const water = ocean.water([20, 60], new Set()).meshes[0];
    const bed = ocean.seabed([20, 60], new Set()).meshes[0];
    expect(water.bounds[2]).toBe(level);
    expect(water.bounds[5]).toBe(level);
    for (let i = 2; i < water.vertices.length; i += 4) expect(water.vertices[i]).toBeCloseTo(level);
    return { extent: water.bounds[3], bed: bed.bounds[2] };
  };
  const low = build(-0.45),
    base = build(0),
    intermediate = build(0.23),
    high = build(0.45);
  expect(low.extent).toBeLessThan(base.extent);
  expect(intermediate.extent).toBeGreaterThan(base.extent);
  expect(intermediate.extent).toBeLessThan(high.extent);
  expect(intermediate.bed).toBeCloseTo(base.bed);
  expect(high.extent).toBeLessThan(60);
  expect(low.bed).toBeCloseTo(high.bed);
});

test("live water shares the low-water edge with the fine shore and keeps a fixed bed", async () => {
  const elevation = new Uint16Array(25).fill(28100);
  for (let i = 0; i < 5; ++i) elevation[i * 5] = 27700;
  const ocean = streetOceanFromElevation(
    [0, -1, 1, 1],
    elevation,
    5,
    5,
    undefined,
    async () => [],
    undefined,
    2,
    -0.45,
  );
  const water = ocean.water([20, 60], new Set()).meshes[0];
  const bed = ocean.seabed([20, 60], new Set()).meshes[0];
  const shore = (await ocean.shoreline([20, 60], new Set(), () => true)).meshes[0];
  expect(water.bounds[2]).toBe(-0.45);
  expect(water.bounds[5]).toBe(2);
  expect(water.bounds[3]).toBeCloseTo(shore.bounds[0]);
  expect(bed.bounds[3]).toBeCloseTo(water.bounds[3]);
  for (let i = 0; i < water.vertices.length; i += 4) {
    const depth = water.appearance!.uv[i / 2];
    expect(depth).toBeGreaterThanOrEqual(2.45 - 1e-6);
    expect(water.vertices[i + 2] - depth - 0.15).toBeCloseTo(bed.vertices[i + 2]);
  }
});

test("complete shore tiles retain their paired land after transfer and retry partial reads", async () => {
  const elevation = new Uint16Array(25).fill(28100);
  for (let i = 0; i < 5; i++) elevation[5 * i] = 27700;
  const size = 32;
  const samples = new Uint16Array(size * size).fill(33000);
  for (let y = 0; y < size; y++) samples.fill(32000, y * size, y * size + size / 2);
  let reads = 0;
  const ocean = streetOceanFromElevation(
    [0, -1, 1, 1],
    elevation,
    5,
    5,
    undefined,
    async (_bounds, _active, incomplete) => {
      reads++;
      if (reads === 1) throw Error("Transient read");
      if (reads === 2) incomplete?.();
      return [
        {
          column: 0,
          row: 0,
          west: 0,
          north: 128,
          width: size,
          height: size,
          stepX: 4,
          stepY: 4,
          samples,
        },
      ];
    },
    undefined,
    2,
    -0.45,
    1,
  );
  const load = (known = new Set<string>()) => ocean.shoreline([20, 60], known, () => true);
  expect((await load()).meshes.length).toBeGreaterThan(0);
  await load();
  const first = await load();
  expect(reads).toBe(3);
  expect(first.wanted).toEqual(["overview:0,0", "ocean:shore:0,0"]);
  const transfer = first.meshes.flatMap((mesh) => [
    mesh.vertices.buffer,
    mesh.indices.buffer,
    ...(mesh.appearance ? [mesh.appearance.uv.buffer] : []),
    ...(mesh.normals ? [mesh.normals.buffer] : []),
  ]);
  const reference = structuredClone(first, { transfer });
  expect(first.meshes[0].vertices.byteLength).toBe(0);
  const next = await load();
  expect(next).toEqual(reference);
  const compact = await load();
  const [land, water] = compact.meshes.map((mesh) => mesh.coarseCoast);
  expect(land?.id).toBe(first.wanted[0]);
  expect(land?.overview).toBe(true);
  expect(water?.id).toBe(first.wanted[1]);
  expect(water?.indices.length).toBeLessThan(reference.meshes[1].indices.length);
  expect(water?.appearance?.uv.length).toBe(water!.vertices.length / 2);
  expect(water?.appearance?.spans[0].count).toBe(water!.indices.length);
  expect(land?.indices.buffer).not.toBe(compact.meshes[0].indices.buffer);
  expect(water?.indices.buffer).not.toBe(compact.meshes[1].indices.buffer);
  // Transferring the alternate geometry must leave the cache intact.
  structuredClone(compact, { transfer: [land!.indices.buffer, water!.vertices.buffer] });
  next.meshes[0].vertices[0] = 1234;
  next.meshes[1].origin[0] = 1234;
  expect(await load()).toEqual(reference);
  expect(await load(new Set(reference.wanted))).toEqual({
    wanted: ["ocean:shore:0,0"],
    meshes: [],
  });
  expect(reads).toBe(3);
});
