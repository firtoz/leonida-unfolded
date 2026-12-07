import { expect, spyOn, test } from "bun:test";
import { StreetNativeCatalog } from "../src/explore/assets/street-native-catalog";
import type { StreetArchiveMember } from "../src/explore/assets/street-rpf9";

const member = (offset: number): StreetArchiveMember => ({
  offset,
  end: offset + 16,
  type: 0x49,
  mountBase: 0,
});
const [a, b, c, d] = [16, 32, 48, 64].map(member);
const emptyScan = { maps: [], models: [], vegetation: [], bytes: 0 };
const active = () => true;

test("an overlapping catalog query joins a ready member without waiting for its owner's tail", async () => {
  const catalog = new StreetNativeCatalog(new Blob(), new Blob());
  const releaseFirst = Promise.withResolvers<void>();
  const releaseTail = Promise.withResolvers<void>();
  const calls: number[][] = [];
  spyOn(catalog["directory"], "readMembers").mockImplementation(
    async (members, _scope, _active, _visit, options) => {
      calls.push(members.map(({ offset }) => offset));
      if (calls.length === 1) {
        await releaseFirst.promise;
        options?.onMemberComplete?.(a.offset);
        await releaseTail.promise;
      }
      for (const row of members) options?.onMemberComplete?.(row.offset);
      return emptyScan;
    },
  );
  const owner = catalog["readMaps"]([a, b], active, 32);
  let joinedFinished = false;
  const joined = catalog["readMaps"]([a, c, d], active, 110).then(() => {
    joinedFinished = true;
  });
  try {
    expect(calls).toEqual([
      [a.offset, b.offset],
      [c.offset, d.offset],
    ]);
    expect(joinedFinished).toBeFalse();
    releaseFirst.resolve();
    await Bun.sleep(0);
    expect(joinedFinished).toBeTrue();
    expect(catalog["placements"].has(b.offset)).toBeFalse();
  } finally {
    releaseFirst.resolve();
    releaseTail.resolve();
    await Promise.all([owner, joined]);
  }
  await catalog["readMaps"]([a, b, c, d], active, 110);
  expect(calls).toHaveLength(2);
});

test("a nearby query claims its member independently of a wider scan with fewer maps", async () => {
  const catalog = new StreetNativeCatalog(new Blob(), new Blob());
  const releaseWide = Promise.withResolvers<void>();
  const calls: number[][] = [];
  spyOn(catalog["directory"], "readMembers").mockImplementation(
    async (members, _scope, _active, _visit, options) => {
      calls.push(members.map(({ offset }) => offset));
      if (calls.length === 1) await releaseWide.promise;
      for (const row of members) options?.onMemberComplete?.(row.offset);
      return emptyScan;
    },
  );
  const wide = catalog["readMaps"]([a], active, 3200);
  const near = catalog["readMaps"]([a, b, c], active, 110);
  try {
    expect(calls).toEqual([[a.offset], [a.offset, b.offset, c.offset]]);
    await near;
    expect(catalog["placements"].has(a.offset)).toBeTrue();
    expect(catalog["placements"].has(b.offset)).toBeTrue();
  } finally {
    releaseWide.resolve();
    await Promise.all([wide, near]);
  }
});

test("interiors join a pending nearby placement map and can finish before its tail", async () => {
  const catalog = new StreetNativeCatalog(new Blob(), new Blob());
  const releaseFirst = Promise.withResolvers<void>();
  const releaseTail = Promise.withResolvers<void>();
  const calls: number[][] = [];
  spyOn(catalog["directory"], "readMembers").mockImplementation(
    async (members, _scope, _active, _visit, options) => {
      calls.push(members.map(({ offset }) => offset));
      if (members.length > 1) {
        expect(options?.readAhead).toBeTrue();
        await releaseFirst.promise;
        options?.onMemberComplete?.(a.offset);
        await releaseTail.promise;
      }
      for (const { offset } of members) options?.onMemberComplete?.(offset);
      return emptyScan;
    },
  );
  const near = catalog["readMaps"]([a, b, c], active, 110, "nearbyPlacements");
  const interiors = catalog["readMaps"]([a], active, 32, "interiors");
  try {
    releaseFirst.resolve();
    await interiors;
    expect(calls).toEqual([[a.offset, b.offset, c.offset]]);
    expect(catalog["placements"].has(a.offset)).toBeTrue();
    expect(catalog["placements"].has(b.offset)).toBeFalse();
  } finally {
    releaseFirst.resolve();
    releaseTail.resolve();
    await Promise.all([near, interiors]);
  }
});

test.each(["cancellation", "read failure"])(
  "a live catalog query retries shared members after owner %s",
  async (failure) => {
    const catalog = new StreetNativeCatalog(new Blob(), new Blob());
    const releaseOwner = Promise.withResolvers<void>();
    const calls: number[][] = [];
    let ownerActive = true;
    spyOn(catalog["directory"], "readMembers").mockImplementation(
      async (members, _scope, current, _visit, options) => {
        calls.push(members.map(({ offset }) => offset));
        if (calls.length === 1) {
          await releaseOwner.promise;
          if (failure === "read failure") throw new Error("Fixture archive failure");
        }
        if (current()) for (const row of members) options?.onMemberComplete?.(row.offset);
        return emptyScan;
      },
    );
    const owner = catalog["readMaps"]([a], () => ownerActive, 32).catch((error: Error) => error);
    const joined = catalog["readMaps"]([a, b], active, 110);
    try {
      expect(calls).toEqual([[a.offset], [b.offset]]);
    } finally {
      if (failure === "cancellation") ownerActive = false;
      releaseOwner.resolve();
      await joined;
    }
    expect(calls).toEqual([[a.offset], [b.offset], [a.offset]]);
    expect(catalog["placements"].has(a.offset)).toBeTrue();
    const result = await owner;
    if (failure === "read failure") expect(result).toBeInstanceOf(Error);
    else expect(result).toBeUndefined();
  },
);
