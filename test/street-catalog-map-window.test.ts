import { expect, test } from "bun:test";
import { StreetCatalogMapWindow } from "../src/explore/assets/street-catalog-map-window";
import type { StreetArchiveMember } from "../src/explore/assets/street-rpf9";
import { vegetationDistance } from "../src/explore/foliage/street-vegetation";
import { streetDistance } from "../src/explore/streaming/street-priority";

function map(offset: number, x: number, y: number): StreetArchiveMember {
  return {
    offset,
    end: offset + 16,
    type: 0x49,
    mountBase: 0,
    entityBounds: [x, y, 0, x + 1, y + 1, 3],
  };
}

test("nearby map queries keep the exact boundary, identity and registration order", () => {
  const shared = map(32, 3, 4);
  shared.streamingBounds = [50, 50, 0, 60, 60, 1];
  const fallback = map(64, -6, -1);
  fallback.streamingBounds = fallback.entityBounds;
  delete fallback.entityBounds;
  const distant = map(96, -101, 10);
  const maps = [shared, distant, fallback, shared, map(128, 5.01, 0), map(160, 4, 4)];
  const index = new StreetCatalogMapWindow(maps);
  const visited: number[] = [];
  const inside = index.filter([0, 0], 5, (member) => {
    visited.push(member.offset);
    const b = member.entityBounds ?? member.streamingBounds!;
    return vegetationDistance(0, 0, b[0], b[1], b[3], b[4]) <= 5;
  });
  expect(inside).toEqual([shared, fallback, shared]);
  expect(inside[0]).toBe(shared);
  expect(visited).not.toContain(distant.offset);
  inside.length = 0;
  const eye = [0, 0, 0] as const;
  expect(
    index.filter(eye, 5, (m) => streetDistance(m.entityBounds ?? m.streamingBounds!, eye) <= 25),
  ).toEqual([shared, fallback, shared]);
  expect(index.filter([0, 0], 5, (m) => !!m.entityBounds && m.offset === 32)).toEqual([
    shared,
    shared,
  ]);
});

test("map queries match full scans across travel, altitude, radius changes and late registration", () => {
  const maps = Array.from({ length: 120 }, (_, i) =>
    map(i * 16, (i % 12) * 27 - 171, Math.floor(i / 12) * 16 - 64),
  );
  const index = new StreetCatalogMapWindow(maps);
  const compare = (eye: readonly [number, number, number], radius: number) => {
    const exact = (m: StreetArchiveMember) => streetDistance(m.entityBounds!, eye) <= radius ** 2;
    const expected = maps.filter(exact);
    const actual = index.filter(eye, radius, exact);
    expect(actual.length).toBe(expected.length);
    expect(actual.every((m, i) => m === expected[i])).toBe(true);
  };
  for (const r of [40, 8, 70, 0, 3, 90, 5, 120]) {
    for (let i = 0; i < 64; i++) compare([i * 4 - 140, (i % 17) - 12, i % 9], r);
  }
  compare([0, 0, 0], 10);
  maps.push(map(4096, 0, 0));
  compare([0, 0, 0], 2);
  compare([0, 0, 0], -2);
  compare([0, 0, 0], Infinity);
  maps.push(map(4112, 1e-170, 0));
  compare([0, 0, 0], 1e-180);
  compare([0, 0, 0], Number.MAX_VALUE);
});
