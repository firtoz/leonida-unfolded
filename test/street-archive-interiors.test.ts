import { test, expect } from "bun:test";
import { zlibSync } from "fflate";
import { Archive } from "../src/archives/archive.disk";
import { unpackRanges, view } from "../src/archives/archive";
import { drawableNameKey } from "../src/explore/assets/street-drawable-identity";
import { joinDrawablePages } from "../src/explore/assets/street-drawable-resource.disk";
import { readDrawableAliases } from "../src/explore/assets/street-archetypes";
import { StreetWorld } from "../src/explore/world/street-world";
import { streetCapacity } from "../src/explore/streaming/street-capacity";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { streetOceanFromElevation } from "../src/explore/water/street-ocean";
import {
  indexedGraphicsPages,
  readCarvedZlib,
  readIndexedGraphics,
  scanStreetSegment,
} from "../src/explore/index/street-index-scan";
import {
  PlacementDrawables,
  type IndexedPlacement,
} from "../src/explore/index/street-index-placement";
import { joaat } from "../src/map/places";
import { bridgeNavigationGaps } from "../src/explore/world/street-nav-floor";
import type { Bounds } from "../src/map/native-spatial";
import {
  trackInteriorCamera,
  visibleInteriorRooms,
  type InteriorScene,
} from "../src/explore/world/street-interior";
import { poseRoller, readStreetRoller } from "../src/explore/world/street-roller";
import {
  composePlacement,
  placementMatrix,
  placementNormalMatrix,
  type Placement,
} from "../src/explore/assets/street-placement";

test("the local archive scanner validates stream boundaries and discovers drawable names", async () => {
  const metadata = new Uint8Array(96);
  view(metadata).setBigUint64(8, 0x50000040n, true);
  metadata.set(new TextEncoder().encode("veg_grass_fixture.#dr\0"), 0x40);
  const encoded = zlibSync(metadata),
    graphics = zlibSync(new Uint8Array(48).fill(31));
  const offset = 4096 + 16,
    next = Math.ceil((offset + encoded.length) / 16) * 16;
  const bytes = new Uint8Array(next + graphics.length);
  bytes.set(encoded, offset);
  bytes.set(graphics, next);
  const stream = readCarvedZlib(bytes.subarray(offset));
  expect(stream?.stored).toBe(encoded.length);
  expect(stream?.bytes).toEqual(metadata);
  bytes[offset + encoded.length - 1] ^= 1;
  expect(readCarvedZlib(bytes.subarray(offset))).toBeUndefined();
  bytes.set(encoded, offset);
  const segment = await scanStreetSegment(new Archive("fixture", new Blob([bytes])), 0, () => true);
  expect(segment.models).toMatchObject([
    { name: "veg_grass_fixture", system: 1, streams: [[offset, encoded.length, metadata.length]] },
  ]);
});

test("a typed RPF9 drawable root supplies its name without a preceding NUL", async () => {
  const metadata = new Uint8Array(0x150),
    data = view(metadata);
  data.setBigUint64(8, 0x500000b0n, true);
  data.setBigUint64(0x10, 0x500000c0n, true);
  data.setBigUint64(0x50, 0x500000e0n, true);
  data.setBigUint64(0xa8, 0x50000110n, true);
  for (const at of [0x3c, 0x40, 0x44]) data.setFloat32(at, 1, true);
  metadata[0x10f] = 0x26;
  metadata.set(new TextEncoder().encode("prefab_fixture.#dr\0"), 0x110);
  const offset = 4112,
    encoded = zlibSync(metadata),
    end = Math.ceil((offset + encoded.length) / 16) * 16;
  const archiveBytes = new Uint8Array(end);
  archiveBytes.set(encoded, offset);
  const segment = await scanStreetSegment(
    new Archive("fixture", new Blob([archiveBytes])),
    0,
    () => true,
    "full",
    [{ type: 2, offset, end, chunks: [end - offset] }],
  );
  expect(segment.models).toMatchObject([
    {
      name: "prefab_fixture",
      hash: joaat("prefab_fixture"),
      drawable: 0,
      assetType: 2,
      verified: true,
    },
  ]);
});

function splitDrawable(rootLength: number, dictionary = false, earlyName = false) {
  const root = new Uint8Array(rootLength),
    continuation = new Uint8Array(0x200),
    offset = 4112,
    name = "room_fixture",
    label = new TextEncoder().encode(name + ".#dr\0");
  const ptr = (page: Uint8Array, at: number, to: number) =>
    view(page).setBigUint64(at, BigInt(0x50000000 + to), true);
  ptr(root, 8, 0xb0);
  // The second page can resemble the start of a different resource.
  ptr(continuation, 8, rootLength + 0x10);
  if (dictionary) {
    ptr(root, 0x20, 0x50);
    ptr(root, 0x30, 0x60);
    for (const at of [0x28, 0x2a, 0x38, 0x3a]) view(root).setUint16(at, 1, true);
    view(root).setUint32(0x50, joaat(name), true);
    ptr(root, 0x60, rootLength);
  }
  const page = dictionary ? continuation : root;
  ptr(page, 0x10, 0xc0);
  ptr(page, 0x50, 0xe0);
  ptr(page, 0xa8, earlyName ? 0x110 : rootLength + 0x110);
  for (const at of [0x40, 0x44, 0x48]) view(page).setFloat32(at, 1, true);
  (earlyName ? root : continuation).set(label, 0x110);
  const compressed = [
    zlibSync(root, { level: 0 }),
    zlibSync(continuation),
    zlibSync(new Uint8Array(64)),
  ];
  const chunks = compressed.map((part) => Math.ceil(part.length / 16) * 16);
  const end = offset + chunks.reduce((a, b) => a + b);
  const bytes = new Uint8Array(end);
  let at = offset;
  for (const [i, part] of compressed.entries()) {
    bytes.set(part, at);
    at += chunks[i];
  }
  const type = dictionary ? 4 : 2;
  const systemBytes = rootLength + continuation.length;
  const read = (declared: number | undefined, nativeInflate = false, kind = type) =>
    scanStreetSegment(
      new Archive("fixture", new Blob([bytes])),
      0,
      () => true,
      "full",
      [{ offset, end, type: kind, chunks, systemBytes: declared }],
      undefined,
      { nativeInflate },
    );
  return { read, chunks, end, name, systemBytes };
}

test("a typed system extent covers a large room header and preserves the graphics boundary", async () => {
  for (const dictionary of [false, true]) {
    const { read, chunks, end, name, systemBytes } = splitDrawable(
      2 * 1024 * 1024 + 16,
      dictionary,
    );
    for (const native of [false, true]) {
      const { models } = await read(systemBytes, native);
      expect(models).toHaveLength(1);
      expect(models[0]).toMatchObject({
        name,
        system: 2,
        verified: true,
        graphicsRange: { end, chunks: chunks.slice(2) },
      });
    }
    expect((await read(undefined)).models).toHaveLength(0);
    expect((await read(systemBytes, false, 3)).models).toHaveLength(0);
    expect((await read(systemBytes - 1)).models).toHaveLength(0);
  }
});

test("a drawable name can cross a root boundary without swallowing a following page", async () => {
  const { read, chunks, name, systemBytes } = splitDrawable(4080);
  expect(chunks[0]).toBe(4096);
  expect((await read(undefined)).models).toHaveLength(0);
  expect((await read(systemBytes)).models).toMatchObject([{ name, system: 2 }]);
  const early = splitDrawable(4080, false, true);
  expect((await early.read(4080 + 16)).models).toMatchObject([{ name, system: 1 }]);
});

test("drawable lookup needs the authored placement key or an unambiguous typed alias", () => {
  expect(drawableNameKey("foo")).toBe("e271865701f54561");
  const name = "fixture_wall",
    hash = joaat(name),
    alias = joaat("alternate_wall");
  const model = {
    name,
    hash,
    system: 1,
    streams: [[4112, 64, 128]],
    assetType: 1 as const,
    verified: true as const,
    keyedOnly: true as const,
  };
  const row: IndexedPlacement = {
    hash,
    at: 0,
    placement: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1] },
    range: [8192, 64, 256],
  };
  const variants = new PlacementDrawables();
  variants.add(model);
  expect(variants.resolve(row)).toBeUndefined();
  expect(variants.resolve({ ...row, key: drawableNameKey(name) })).toBe(model);
  expect(variants.resolve({ ...row, key: drawableNameKey("wrong_wall") })).toBeUndefined();
  variants.addAlias({ hash: alias, asset: hash, kind: 1 });
  expect(variants.resolve({ ...row, hash: alias })).toBe(model);
  variants.addAlias({ hash: alias, asset: hash, kind: 2 });
  expect(variants.resolve({ ...row, hash: alias })).toBeUndefined();
  variants.add({ ...model, streams: [[12304, 64, 128]] });
  expect(variants.resolve({ ...row, key: drawableNameKey(name) })).toBeUndefined();
});

test("drawable aliases come from the typed CMapTypes schema", () => {
  const data = new DataView(new ArrayBuffer(0x180));
  const word = (at: number, n: number) => data.setUint32(at, n, true);
  const ptr = (at: number, n: number) => word(at, 0x50000000 + n);
  word(0x20, 1);
  ptr(0x28, 0x50);
  ptr(0x38, 0x70);
  data.setUint16(0x48, 1, true);
  data.setUint16(0x4c, 2, true);
  word(0x50, 0x82d6fc83);
  ptr(0x60, 0x90);
  word(0x68, 12);
  data.setUint16(0x6e, 3, true);
  word(0x70, 0xd98bb561);
  word(0x80, 0x82d6fc83);
  word(0x84, 12);
  ptr(0x88, 0xd0);
  for (const [i, hash] of [0xe6e17f14, 0x9a77c7c5, 0x069004b2].entries()) {
    word(0x90 + i * 16, hash);
    word(0x94 + i * 16, i * 4);
    data.setUint8(0x98 + i * 16, i === 2 ? 0x62 : 0x4a);
  }
  word(0xd0, 11);
  word(0xd4, 22);
  word(0xd8, 2);
  expect(readDrawableAliases(data)?.aliases).toEqual([{ hash: 11, asset: 22, kind: 2 }]);
  data.setUint8(0xb8, 0x4a);
  expect(readDrawableAliases(data)?.aliases).toEqual([]);
});

test("indexed drawables can read graphics pages larger than a metadata page", async () => {
  const page = new Uint8Array(3 * 1024 * 1024).fill(19);
  const encoded = zlibSync(page);
  const archive = new Archive("graphics", new Blob([encoded]));
  expect(readCarvedZlib(encoded)).toBeUndefined();
  let decoded: Uint8Array | undefined;
  expect(await readIndexedGraphics(archive, 0, undefined, (bytes) => (decoded = bytes))).toEqual([
    [0, encoded.length, page.length],
  ]);
  expect(decoded?.length).toBe(page.length);
  expect(decoded?.at(-1)).toBe(19);
});

test("an indexed graphics page resumes decoding after the initial read", async () => {
  const page = new Uint8Array(350 * 1024);
  let state = 1;
  for (let i = 0; i < page.length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    page[i] = state;
  }
  const encoded = zlibSync(page);
  expect(encoded.length).toBeGreaterThan(256 * 1024);
  const next = Math.ceil(encoded.length / 16) * 16;
  const following = zlibSync(new Uint8Array(4096).fill(42));
  const input = new Uint8Array(next + following.length);
  input.set(encoded);
  input.set(following, next);
  const archive = new Archive("graphics", new Blob([input]));
  const decoded: Uint8Array[] = [];
  expect(await readIndexedGraphics(archive, 0, undefined, (bytes) => decoded.push(bytes))).toEqual([
    [0, encoded.length, page.length],
    [next, following.length, 4096],
  ]);
  expect(decoded[0]).toEqual(page);
  expect(decoded[1].at(-1)).toBe(42);
  expect(archive.bytesRead).toBe(input.length);
  const prefix = new Uint8Array(16);
  view(prefix).setUint32(4, 0x10000, true);
  view(prefix).setUint32(8, 0x2d0000, true);
  const prefixed = new Archive("prefixed graphics", new Blob([prefix, input]));
  expect(await readIndexedGraphics(prefixed, 0)).toEqual([
    [16, encoded.length, page.length],
    [16 + next, following.length, 4096],
  ]);
});

test("directory graphics reads stop before the next compressed member", async () => {
  const page = new Uint8Array(4096).fill(42),
    chunk = zlibSync(page);
  const end = Math.ceil(chunk.length / 16) * 16;
  const bytes = new Uint8Array(end + chunk.length);
  bytes.set(chunk);
  bytes.set(chunk, end);
  for (const range of [{ end, chunks: [end] }, { end }]) {
    const archive = new Archive("fixture", new Blob([bytes]));
    const result = await indexedGraphicsPages(archive, 0, range);
    expect(result).toEqual({ pages: [page], end });
    expect(archive.bytesRead).toBe(end);
  }
});

test("directory pages share their final allocation and stop before a different resource", async () => {
  const first = Uint8Array.from({ length: 196607 }, (_, i) => i * 17 + 3);
  const second = new Uint8Array(8209).fill(53);
  const following = new Uint8Array(80);
  view(following).setUint32(16, 0x50524430, true);
  following[20] = 0x7a;
  const stored = [first, second, following].map((page) => {
    const compressed = zlibSync(page);
    const bytes = new Uint8Array(Math.ceil(compressed.length / 16) * 16);
    bytes.set(compressed);
    return bytes;
  });
  const file = new Blob(stored);
  const chunks = stored.map((page) => page.length);
  const { pages, end } = await indexedGraphicsPages(new Archive("fixture", file), 0, {
    chunks,
    end: file.size,
  });
  expect(end).toBe(chunks[0] + chunks[1]);
  expect(pages).toEqual([first, second]);
  expect(pages[1].buffer).toBe(pages[0].buffer);
  expect(pages[1].byteOffset).toBe(first.length);
  const received = structuredClone(pages, { transfer: [pages[0].buffer as ArrayBuffer] });
  const result = joinDrawablePages(received);
  expect(result.buffer).toBe(received[0].buffer);
  expect(result.subarray(0, first.length)).toEqual(first);
  expect(result.subarray(first.length)).toEqual(second);
});

test("only exact contiguous drawable pages reuse the backing buffer", () => {
  const data = Uint8Array.of(1, 2, 3, 4, 5, 6);
  const first = data.subarray(0, 2);
  const middle = data.subarray(2, 4);
  const last = data.subarray(4);
  expect(joinDrawablePages([data])).toBe(data);
  expect(joinDrawablePages([first, middle, last]).buffer).toBe(data.buffer);
  for (const pages of [
    [middle],
    [middle, last],
    [first, last],
    [last, first, middle],
    [first, middle, first],
    [first, middle, last, Uint8Array.of(7)],
    [first, middle.slice(), last],
  ]) {
    const result = joinDrawablePages(pages);
    expect(result.buffer).not.toBe(data.buffer);
    expect(result.byteOffset).toBe(0);
    expect(result.buffer.byteLength).toBe(result.length);
    expect([...result]).toEqual(pages.flatMap((page) => [...page]));
  }
  expect(joinDrawablePages([]).length).toBe(0);
});

test("navigation floor bridges enclosed level gaps without extending into open space", () => {
  const vertices: number[] = [],
    faces: number[] = [];
  function quad(left: number, bottom: number, right: number, top: number, z: number) {
    const base = vertices.length / 4;
    vertices.push(left, bottom, z, 73, right, bottom, z, 73, right, top, z, 73, left, top, z, 73);
    faces.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  quad(10, 10, 12, 18, 3);
  quad(16, 10, 18, 18, 3);
  quad(12, 10, 16, 12, 3);
  quad(12, 16, 16, 18, 3);
  quad(30, 10, 32, 18, 6);
  quad(36, 10, 38, 18, 6);
  quad(32, 10, 36, 12, 9);
  quad(32, 16, 36, 18, 9);
  const floor = bridgeNavigationGaps(Float32Array.from(vertices), faces);
  const fills = (x: number, y: number) => {
    for (let i = vertices.length; i < floor.length; i += 16) {
      if (x >= floor[i] && x <= floor[i + 4] && y >= floor[i + 1] && y <= floor[i + 9])
        return floor[i + 2];
    }
  };
  expect(fills(14, 14)).toBe(3);
  expect(fills(9, 14)).toBeUndefined();
  expect(fills(34, 14)).toBeUndefined();
});

test("sea surface follows the coast and leaves isolated depressions dry", () => {
  const elevation = new Uint16Array(25).fill(28100);
  for (let y = 0; y < 5; y++) elevation[5 * y] = 27700;
  elevation[13] = 27500;
  const coast = streetOceanFromElevation([0, -1, 1, 1], elevation, 5, 5);
  const water = coast.water([20, 60], new Set());
  expect(water.meshes).toHaveLength(1);
  const result = water.meshes[0];
  expect(result.kind).toBe("water");
  expect(result.bounds[3]).toBeLessThan(40);
  expect(result.appearance?.uv.some((depth) => depth > 2)).toBe(true);
  expect(coast.water([20, 60], new Set(water.wanted))).toEqual({
    wanted: water.wanted,
    meshes: [],
  });
  const terrain = coast.terrain([20, 60], new Set());
  expect(terrain.meshes).toHaveLength(1);
  const land = terrain.meshes[0];
  expect(land.visualOnly).toBe(true);
  expect(land.normals).toHaveLength((land.vertices.length / 4) * 3);
  expect(land.normals?.some((component, index) => index % 3 === 0 && component < 0)).toBe(true);
  const x = (i: number) => land.vertices[4 * i] + land.origin[0];
  // Nearest water and land triangles share the interpolated coastline.
  expect(Math.min(...Array.from(land.indices, x))).toBeCloseTo(result.bounds[3], 4);
  expect(coast.terrain([20, 60], new Set(terrain.wanted))).toEqual({
    wanted: terrain.wanted,
    meshes: [],
  });
  const seabed = coast.seabed([20, 60], new Set());
  expect(seabed.meshes).toHaveLength(1);
  const bottom = seabed.meshes[0];
  expect(bottom.visualOnly).toBe(true);
  expect(bottom.bounds.slice(0, 2)).toEqual(result.bounds.slice(0, 2));
  expect(bottom.bounds[3]).toBe(result.bounds[3]);
  expect(bottom.bounds[5]).toBeLessThan(0);
  expect(bottom.bounds[2]).toBeLessThan(-2);
  expect(coast.seabed([20, 60], new Set(seabed.wanted))).toEqual({
    wanted: seabed.wanted,
    meshes: [],
  });
  const openSea = streetOceanFromElevation([0, -1, 1, 1], new Uint16Array(25).fill(24000), 5, 5);
  const near = openSea.water([20, 60], new Set()).meshes[0];
  const distant = openSea.water([2048, 60], new Set()).meshes[0];
  expect(near.indices.length).toBeGreaterThan(distant.indices.length);
  expect(near.bounds).toEqual(distant.bounds);
});

test("absolute byte range tables preserve values above 4 GiB", () => {
  const numbers = [40 * 2 ** 30 + 16, 1690, 4096, 600];
  const output: number[] = [];
  for (let n of numbers) {
    while (n >= 128) {
      output.push((n % 128) + 128);
      n = Math.floor(n / 128);
    }
    output.push(n);
  }
  expect(unpackRanges(btoa(String.fromCharCode(...output)))).toEqual([
    [numbers[0], 1690],
    [numbers[0] + 4096, 600],
  ]);
});

test("masked CPU count changes scheduling while memory determines scene detail", () => {
  const four = streetCapacity({ deviceMemory: 4, hardwareConcurrency: 4 });
  const sixteen = streetCapacity({ deviceMemory: 4, hardwareConcurrency: 16 });
  expect(four.geometryReads).toBeLessThan(sixteen.geometryReads);
  expect(four.materialTextures).toBe(sixteen.materialTextures);
  expect(four.detailCells).toBe(sixteen.detailCells);
  expect(four.detailCells).toBe(9);
  expect(streetCapacity({ hardwareConcurrency: 4 }).detailCells).toBe(
    streetCapacity({ hardwareConcurrency: 16 }).detailCells,
  );
  expect(streetCapacity({ deviceMemory: 2, hardwareConcurrency: 16 }).detailCells).toBeLessThan(
    four.detailCells,
  );
});

test("reannouncing packed foliage retains the resident chunk until its fade inputs change", () => {
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const world = new StreetWorld(
    gl,
    [89, 1, 3],
    () => {},
    () => {},
  );
  const bounds: Bounds = [100, -2, 0, 104, 2, 5];
  const mesh: StreetChunk = {
    id: "packed-impostor:test",
    kind: "foliage",
    origin: [0, 0, 0],
    bounds,
    geometryKey: "impostor:test",
    vertices: new Float32Array(),
    indices: new Uint16Array(),
    packedSlodCenter: [0, 0, 2],
    vegetation: 500,
    instances: {
      affine: true,
      ids: ["plant"],
      poses: new Float32Array(16),
      tiles: [{ first: 0, count: 1, bounds }],
    },
  };
  world.install(null, [structuredClone(mesh)], undefined, "vegetation");
  const original = world["chunks"].get(mesh.id);
  expect(world.install(null, [structuredClone(mesh)], undefined, "vegetation")).toBeFalse();
  expect(world["chunks"].get(mesh.id)).toBe(original);
  const faded = structuredClone(mesh);
  faded.instances!.poses[13] = 250;
  expect(world.install(null, [faded], undefined, "vegetation")).toBeTrue();
  expect(world["chunks"].get(mesh.id)?.mesh).toBe(faded);
});

test("tilted interior placements retain their parent scale and perpendicular normals", () => {
  const parent: Placement = {
    position: [100, 200, 10],
    rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2],
    scale: [2, 3],
  };
  const child: Placement = {
    position: [1, 2, 3],
    rotation: [Math.sin(Math.PI / 8), 0, 0, Math.cos(Math.PI / 8)],
    scale: [1, 4],
  };
  const placement = composePlacement(parent, child);
  const [a, b, c, d, e, f, g, h, k, x, y, z] = placementMatrix(placement, parent.position);
  expect(x).toBeCloseTo(-4);
  expect(y).toBeCloseTo(2);
  expect(z).toBeCloseTo(9);
  expect(d).toBeCloseTo(2);
  expect(b).toBeCloseTo(-Math.SQRT2);
  expect(h).toBeCloseTo(3 * Math.SQRT1_2);
  expect(c).toBeCloseTo(4 * Math.SQRT2);
  expect(k).toBeCloseTo(12 * Math.SQRT1_2);
  const [, , nx, , , ny, , , nz] = placementNormalMatrix(placement);
  expect(nx * a + ny * d + nz * g).toBeCloseTo(0);
  expect(nx * b + ny * e + nz * h).toBeCloseTo(0);
  expect(nx * c + ny * f + nz * k).toBeGreaterThan(0);
});

test("portal traversal requires overlapping apertures and preserves a close opening", () => {
  const bounds: Bounds = [1, -10, -10, 20, 10, 10];
  const first: InteriorScene["portals"][number] = {
    from: 0,
    to: 1,
    plane: [1, 0, 0, 2],
    corners: [
      [2, 1.6, -1.6],
      [2, -1.2, -1.6],
      [2, 1.6, 1.2],
    ],
  };
  const second: typeof first = {
    from: 1,
    to: 2,
    plane: [1, 0, 0, 4],
    corners: [
      [4, 2.4, 3.2],
      [4, -3.2, -2.4],
      [4, -3.2, 3.2],
    ],
  };
  const scene: InteriorScene = {
    id: "portal-test",
    placement: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1] },
    bounds,
    rooms: [bounds, bounds, bounds],
    portals: [first, second],
  };
  const camera = { eye: [0, 0, 0] as const, yaw: 0, pitch: 0, aspect: 1, fov: 90 };
  expect([...visibleInteriorRooms(scene, camera).keys()]).toEqual([0, 1]);
  second.corners = first.corners.map(([x, y, z]) => [2 * x, 2 * y, 2 * z]);
  expect([...visibleInteriorRooms(scene, camera).keys()]).toEqual([0, 1, 2]);
  expect(
    visibleInteriorRooms(
      { ...scene, bounds: [2, -10, -10, 20, 10, 10] },
      { ...camera, eye: [1.95, 0.4, -0.4] },
    ).has(1),
  ).toBeTrue();
});

test("continuous interior room tracking crosses apertures and preserves the room through walls", () => {
  const bounds: Bounds = [-2, -3, -3, 2, 3, 3];
  const scene: InteriorScene = {
    id: "portal-crossing",
    placement: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1] },
    bounds,
    rooms: [bounds, bounds],
    portals: [
      {
        from: 0,
        to: 1,
        plane: [1, 0, 0, 0],
        corners: [
          [0, -1, -1],
          [0, 1, -1],
          [0, 1, 1],
          [0, -1, 1],
        ],
      },
    ],
  };
  const outside = { eye: [-0.2, 0, 0] as const, rooms: [0] };
  const threshold = trackInteriorCamera(scene, [0, 0, 0], outside);
  expect(threshold.rooms).toEqual([0]);
  const inside = trackInteriorCamera(scene, [0.2, 0, 0], threshold);
  expect(inside.rooms).toEqual([1]);
  expect(trackInteriorCamera(scene, inside.eye, inside)).toBe(inside);
  expect(trackInteriorCamera(scene, outside.eye, inside).rooms).toEqual([0]);
  expect(trackInteriorCamera(scene, [0.2, 2, 0], { eye: [-0.2, 2, 0], rooms: [0] }).rooms).toEqual([
    0,
  ]);
  scene.rooms.push(bounds);
  scene.portals.unshift({
    from: 1,
    to: 2,
    plane: [1, 0, 0, 1],
    corners: [
      [1, -1, -1],
      [1, 1, -1],
      [1, 1, 1],
      [1, -1, 1],
    ],
  });
  const further = trackInteriorCamera(scene, [1.2, 0, 0], outside);
  expect(further.rooms).toEqual([2]);
  expect(trackInteriorCamera(scene, outside.eye, further).rooms).toEqual([0]);
  scene.portals[0].flags = 4;
  expect(trackInteriorCamera(scene, [1.2, 0, 0], outside).rooms).toEqual([1]);
});

test("authored room volumes classify fresh views and recover missed portal crossings", () => {
  const bounds: Bounds = [0, 0, 0, 1, 1, 1];
  const scene: InteriorScene = {
    id: "room-volume",
    placement: { position: [10, 20, 30], rotation: [0, 0, 0, 1], scale: [2, 3] },
    bounds,
    rooms: [bounds, bounds],
    portals: [],
    spatial: {
      bounds,
      volumes: [
        {
          room: 1,
          bounds,
          vertices: [
            [0, 0, 0],
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, 1],
          ],
          triangles: Uint16Array.of(0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3),
        },
      ],
    },
  };
  const inside = [10.2, 20.2, 30.3] as const;
  const outside = [11.8, 21.8, 32.7] as const;
  expect(trackInteriorCamera(scene, inside).rooms).toEqual([1]);
  expect(trackInteriorCamera(scene, outside).rooms).toEqual([0]);
  expect(trackInteriorCamera(scene, inside, { eye: outside, rooms: [0] }).rooms).toEqual([1]);
  expect(
    trackInteriorCamera(scene, outside, { eye: [12.2, 22.2, 33.2], rooms: [0] }).rooms,
  ).toEqual([0]);
  expect(trackInteriorCamera(scene, [10.2, 20.2, 29.99975]).rooms).toEqual([1]);
});

test("an authored roller rises and restores its exact closed geometry", () => {
  const data = new DataView(new ArrayBuffer(0x180));
  data.setUint32(0x90, 0x500000a0, true);
  data.setUint32(0xe0, 0x50000140, true);
  data.setFloat32(0x158, 4, true);
  data.setUint32(0x160, 0xbca7812c, true);
  const placement: Placement = { position: [10, 20, 30], rotation: [0, 0, 0, 1], scale: [1, 1] };
  const roller = readStreetRoller(data, 0, placement, [-2, -0.5, 0, 2, 0.1, 4.2])!;
  expect(roller.travel).toBe(4);
  const closed = Float32Array.of(10, 20, 30, 66, 10, 19.5, 34.1, 66),
    vertices = closed.slice();
  poseRoller(roller, placement.position, closed, vertices, 0.5);
  expect(vertices[2]).toBeGreaterThan(32);
  expect(vertices.slice(4)).toEqual(closed.slice(4));
  poseRoller(roller, placement.position, closed, vertices, 1);
  expect(vertices[2]).toBeGreaterThan(34);
  poseRoller(roller, placement.position, closed, vertices, 0);
  expect(vertices).toEqual(closed);
});

test("an opened roller keeps its walking clearance when streamed back into FPS", () => {
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const world = new StreetWorld(
    gl,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const shutter = (): StreetChunk => ({
    id: "roller",
    kind: "structure",
    origin: [0, 0, 0],
    bounds: [-2, 0, 0, 2, 0, 4],
    vertices: Float32Array.of(-2, 0, 0, 66, 2, 0, 0, 66, -2, 0, 4, 66, 2, 0, 4, 66),
    indices: Uint16Array.of(0, 1, 2, 1, 3, 2),
    roller: { anchor: [0, 0, 0], up: [0, 0, 1], back: [0, -1, 0], travel: 4, radius: 0.2 },
  });
  world.install(null, [shutter()]);
  expect(world.blocked(0, -1, 0, 1, 0)).toBeTrue();
  world.toggleRoller("roller", 0, 0);
  world.updateRollers(0);
  expect(world.blocked(0, -1, 0, 1, 0)).toBeFalse();
  world.install([], []);
  world.install(null, [shutter()]);
  expect(world.blocked(0, -1, 0, 1, 0)).toBeFalse();
  expect(
    world.rollerButton({ eye: [0, -3, 1.6], yaw: Math.PI / 2, pitch: 0, aspect: 1 })?.open,
  ).toBeTrue();
  world.toggleRoller("roller", 0, 0);
  world.updateRollers(0);
  expect(world.blocked(0, -1, 0, 1, 0)).toBeTrue();
});

test("instance ranges reuse the pose binding until prop attributes switch buffers", () => {
  const bound: WebGLBuffer[] = [],
    offsets: number[] = [],
    counts: number[] = [];
  const gl = {
    UNSIGNED_SHORT: 0x1403,
    getExtension: () => null,
    bindBuffer: (_target: number, buffer: WebGLBuffer) => bound.push(buffer),
    vertexAttribPointer: (
      attribute: number,
      _size: number,
      _type: number,
      _norm: boolean,
      _stride: number,
      offset: number,
    ) => {
      if (attribute === 15) offsets.push(offset);
    },
    drawElementsInstanced: (
      _mode: number,
      _count: number,
      _type: number,
      _offset: number,
      instances: number,
    ) => counts.push(instances),
  } as unknown as WebGL2RenderingContext;
  const world = new StreetWorld(
    gl,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const vao = {} as WebGLVertexArrayObject,
    poseBuffer = { name: "poses" } as WebGLBuffer;
  const controls = { name: "controls" } as WebGLBuffer;
  const resident: Parameters<StreetWorld["drawTriangles"]>[0] = {
    vao,
    vertices: poseBuffer,
    indices: poseBuffer,
    poses: poseBuffer,
    instances: 8,
    instanceMode: 2,
    instanceStart: 0,
    instanceExtras: true,
    count: 6,
    indexType: gl.UNSIGNED_SHORT,
    indexBytes: 2,
    frame: 0,
    bytes: 0,
  };
  const ranges = [
    { first: 1, count: 2 },
    { first: 4, count: 3 },
  ];
  world["drawTriangles"](resident, 0, 6, ranges);
  expect(bound).toEqual([poseBuffer]);
  expect(offsets).toEqual([64 + 48, 4 * 64 + 48]);
  world["drawTriangles"](
    {
      ...resident,
      instanceMode: 1,
      instanceExtras: undefined,
      instanceStart: 0,
      propInstances: controls,
    },
    0,
    6,
    ranges,
  );
  expect(bound).toEqual([poseBuffer, poseBuffer, controls, poseBuffer, controls]);
  expect(offsets).toEqual([64 + 48, 4 * 64 + 48, 3, 12]);
  expect(counts).toEqual([2, 3, 2, 3]);
});
