import { expect, test } from "bun:test";
import {
  StreetEntryOverview,
  streetRegionOverview,
} from "../src/explore/streaming/street-entry-overview.worker";
import { streetOceanFromElevation } from "../src/explore/water/street-ocean";

const position = [20, 60] as const;
function area() {
  const elevation = new Uint16Array(25).fill(28100);
  for (let row = 0; row < 5; row++) elevation[row * 5] = 27700;
  const source = streetOceanFromElevation([0, -1, 1, 1], elevation, 5, 5);
  let builds = 0;
  return {
    ...source,
    terrain(...input: Parameters<typeof source.terrain>) {
      builds++;
      return source.terrain(...input);
    },
    builds: () => builds,
  };
}
test("a matching opening reuses the complete overview once, in ordinary draw order", async () => {
  const source = area();
  const initial = new StreetEntryOverview(async () => source);
  const plain = streetRegionOverview(area(), position, new Set());
  expect(plain.meshes.length).toBeGreaterThan(1);
  await initial.prepare(position);
  expect(source.builds()).toBe(1);
  const prepared = streetRegionOverview(source, [...position], new Set(), initial.take());
  expect(prepared).toEqual(plain);
  expect(source.builds()).toBe(1);
  expect(initial.take()).toBeUndefined();
  const next = streetRegionOverview(source, position, new Set(), initial.take());
  expect(source.builds()).toBe(2);
  expect(next).toEqual(plain);
  expect(next.meshes[0].vertices.buffer).not.toBe(prepared.meshes[0].vertices.buffer);
});
test("a changed source, destination or set of installed tiles triggers a fresh plan", async () => {
  const source = area();
  const initial = new StreetEntryOverview(async () => source);
  const first = streetRegionOverview(source, position, new Set());
  const id = first.meshes[0].id;
  for (const [target, point, known] of [
    [source, [position[0] + 1, position[1]], new Set<string>()],
    [source, [position[0], position[1] - 1], new Set<string>()],
    [source, position, new Set([id])],
    [area(), position, new Set<string>()],
  ] as const) {
    await initial.prepare(position);
    const count = target.builds();
    const next = streetRegionOverview(target, point, known, initial.take());
    expect(target.builds()).toBe(count + 1);
    expect(next).toEqual(streetRegionOverview(area(), point, known));
    if (known.has(id)) expect(next.meshes.some((mesh) => mesh.id === id)).toBe(false);
  }
});
test("a cancellation or first region cannot be followed by late tile construction", async () => {
  const source = area();
  const initial = new StreetEntryOverview(async () => source);
  const loading = initial.prepare(position);
  expect(initial.take()).toBeUndefined();
  await loading;
  expect(source.builds()).toBe(0);
  expect(initial.take()).toBeUndefined();
});
test("overlapping starts share the data and build tiles only for the newest point", async () => {
  const source = area();
  let reads = 0;
  const initial = new StreetEntryOverview(async () => {
    reads++;
    return source;
  });
  const next = [position[0] + 2, position[1]] as const;
  await Promise.all([initial.prepare(position), initial.prepare(next)]);
  expect(reads).toBe(1);
  expect(initial.take()?.point).toEqual(next);
  expect(source.builds()).toBe(1);
});

test("changing inputs or ocean settings cannot reuse a prior provider", async () => {
  const modes: [boolean, boolean][] = [];
  const initial = new StreetEntryOverview(async (live, coarse) => {
    modes.push([live, coarse]);
    return area();
  });
  const abandoned = initial.prepare(position);
  initial.reset();
  await initial.prepare(position);
  await abandoned;
  const current = initial.take()!;
  expect(current.surface).toBe(await initial.open(true, true));
  await initial.open(false, true);
  await initial.open(false, false);
  expect(modes).toEqual([
    [true, true],
    [true, true],
    [false, true],
    [false, false],
  ]);
});

test("a failed preload can be retried without stale completion clearing a replacement", async () => {
  const source = area();
  let reads = 0;
  const initial = new StreetEntryOverview(async () => {
    if (++reads === 1) throw Error("unavailable");
    return source;
  });
  await initial.prepare(position);
  expect(initial.take()).toBeUndefined();
  expect(await initial.open(true, true)).toBe(source);
  expect(reads).toBe(2);
  reads = 0;
  initial.reset();
  const pending = initial.prepare(position);
  initial.reset();
  const recent = initial.open(true, true);
  await pending;
  expect(initial.open(true, true)).toBe(recent);
  expect(await recent).toBe(source);
  expect(reads).toBe(2);
});
