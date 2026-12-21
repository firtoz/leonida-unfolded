import { test, expect } from "bun:test";
import { zlibSync } from "fflate";
import { Archive } from "../src/archives/archive.disk";
import { view } from "../src/archives/archive";
import { bc1, blockOffset, type Pack, type Texture } from "../src/textures/texture";
import { loadPack, readMip, readTextureChunk } from "../src/textures/texture-pack.disk";
import { decodeBcpackBc1 } from "../src/textures/bcpack";
import { decodeBcpackColor } from "../src/textures/bcpack-color";
import {
  readTerrainLayerInput,
  readRectangularAlphaMask,
} from "../src/explore/materials/street-texture-inputs.disk";
import { StreetTextures } from "../src/explore/materials/street-textures.disk";
import { readStreetCube } from "../src/explore/environment/street-cube-texture";
import { compressedMaterialFormats } from "../src/explore/streaming/street-capacity";
import { terrainHeightPrefix } from "../src/explore/terrain/street-terrain-material";

test("BC1 preserves palettes, edge blocks and optional transparency at a tiled offset", () => {
  const tiled = new Uint8Array(4096 + 13).subarray(13);
  const input = view(tiled);
  const red565 = 0xf800,
    blue565 = 0x001f;
  function write(x: number, y: number, a: number, b: number, indices: number) {
    const at = blockOffset(3 + x, 1 + y, 2, 8);
    input.setUint16(at, a, true);
    input.setUint16(at + 2, b, true);
    input.setUint32(at + 4, indices, true);
  }
  // Alternate four- and three-color blocks, with reversed rows and a
  // final row and column that stop partway through the block.
  write(0, 0, red565, blue565, 0x001b00e4);
  write(1, 0, blue565, red565, 0xffffffff);
  write(0, 1, blue565, red565, 0x1b);
  write(1, 1, red565, blue565, 0x39);
  const redPixel = [255, 0, 0, 255],
    bluePixel = [0, 0, 255, 255];
  const warm = [170, 0, 85, 255],
    cool = [85, 0, 170, 255];
  for (const keepAlpha of [false, true]) {
    const { rgba } = bc1(tiled, 7, 5, keepAlpha, 3, 1);
    const black = [0, 0, 0, keepAlpha ? 0 : 255];
    const row = (y: number) => Array.from(rgba.subarray(y * 7 * 4, (y + 1) * 7 * 4));
    expect(row(0)).toEqual([redPixel, bluePixel, warm, cool, black, black, black].flat());
    expect(row(2)).toEqual([cool, warm, bluePixel, redPixel, black, black, black].flat());
    expect(row(4)).toEqual(
      [black, [127, 0, 127, 255], redPixel, bluePixel, bluePixel, warm, cool].flat(),
    );
  }
});

test("RDS5 and ETPF join to a real swizzled BC1 mip", async () => {
  const texture = new Uint8Array(8192),
    mipColors = view(texture);
  for (let y = 0; y < 32; y++)
    for (let x = 0; x < 32; x++) mipColors.setUint16(blockOffset(x, y, 32, 8), 0xf800, true);
  const packed = zlibSync(texture),
    file = new Uint8Array(512 + packed.length);
  file.set(new TextEncoder().encode("RDS5"));
  const d = view(file);
  d.setUint32(4, 3, true);
  const end = file.length;
  const padded = new Uint8Array(256 * Math.ceil(end / 256));
  padded.set(file);
  const v = view(padded);
  v.setBigUint64(24, 2n | (0x20n << 24n) | (BigInt(padded.length - end) << 52n), true);
  v.setBigUint64(32, BigInt(padded.length / 256) | (2n << 30n), true);
  padded.set(new TextEncoder().encode("ETPF"), 48);
  v.setUint32(52, 0x27a, true);
  v.setUint32(56, 1, true);
  v.setUint32(64, 127 | (127 << 14), true);
  v.setUint32(68, 0x243, true);
  v.setBigUint64(80, 0xdef0aabbccddeeffn, true);
  padded.set(packed, 512);
  const pack = await loadPack(new Archive("synthetic.ttpf", new Blob([padded])));
  const row = pack.descriptors[0];
  expect(row.id).toBe("0xdef0aabbccddeeff");
  const mip = await readMip(pack, row, 128);
  expect(mip?.offset).toBe(512);
  expect([...bc1(mip!.data, 128, 128).rgba.slice(0, 4)]).toEqual([255, 0, 0, 255]);
});

test("pack reads merge requested neighbors and decode rows independently", async () => {
  class TrackedArchive extends Archive {
    readonly ranges: number[][] = [];
    async read(at: number, length: number) {
      this.ranges.push([at, length]);
      return super.read(at, length);
    }
  }
  const raw = Uint8Array.of(1, 2, 3, 4),
    color = Uint8Array.of(5, 6, 7, 8),
    compressed = zlibSync(color);
  const bytes = new Uint8Array(24 + compressed.length);
  bytes.set(raw);
  bytes.set(compressed, 8);
  bytes.set(raw, 20 + compressed.length);
  const source = new TrackedArchive("fixture", new Blob([bytes]));
  const pack: Pack = {
    source,
    descriptors: [],
    offsets: [0, 8, 8 + compressed.length, 20 + compressed.length, bytes.length],
    addresses: [0, 4, 8, 12],
    eofAddress: 16,
    codecs: Uint8Array.of(0, 32, 0, 0),
    padding: Uint16Array.of(4, 0, 8, 0),
  };
  const rows = await Promise.all([3, 1, 0, 0].map((row) => readTextureChunk(pack, row, 4)));
  expect(rows).toEqual([raw, color, raw, raw]);
  expect(source.ranges).toEqual([
    [0, 8 + compressed.length],
    [20 + compressed.length, 4],
  ]);
  expect(rows[2]!.buffer).not.toBe(rows[3]!.buffer);
  bytes[8] = 0;
  const damaged = new TrackedArchive("damaged", new Blob([bytes]));
  const damagedPack = { ...pack, source: damaged };
  const outcome = await Promise.allSettled(
    [0, 1].map((row) => readTextureChunk(damagedPack, row, 4)),
  );
  expect(outcome[0]).toEqual({ status: "fulfilled", value: raw });
  expect(outcome[1].status).toBe("rejected");
  expect(damaged.ranges).toEqual([[0, 8 + compressed.length]]);
});

test("terrain textures locate standalone and packed-tail BC1 mips in a shared stream", async () => {
  const bytes = new Uint8Array(512 + 12288),
    header = view(bytes),
    data = bytes.subarray(512),
    blocks = view(data);
  const encode = new TextEncoder();
  bytes.set(encode.encode("RDS5"));
  header.setUint32(4, 3, true);
  header.setBigUint64(24, 2n, true);
  header.setBigUint64(32, BigInt(bytes.length / 256) | (3n << 30n), true);
  bytes.set(encode.encode("ETPF"), 48);
  header.setUint32(52, 0x27a, true);
  header.setUint32(56, 1, true);
  header.setUint32(64, 127 | (95 << 14) | (3 << 28), true);
  header.setUint32(68, 1 | (72 << 3) | (1 << 21) | (4 << 23), true);
  header.setBigUint64(80, 1n, true);
  blocks.setUint16(4096 + blockOffset(0, 0, 32, 8), 0xf800, true);
  blocks.setUint16(blockOffset(16, 0, 16, 8), 0x07e0, true);
  const path = "data/ttdb/terrain/fixture.ttpf",
    archive = new Archive(path, new Blob([bytes]));
  const pack = await loadPack(archive),
    texture = pack.descriptors[0];
  expect(texture.surface).toEqual({ format: 72, dimension: 1, depth: 1, mipLevels: 4 });
  const textures = new StreetTextures(new Map(), new Map([[path, pack]]));
  const image = await textures.image(texture.id, true);
  expect([image?.width, image?.height]).toEqual([128, 96]);
  expect([...image!.rgba.slice(0, 4)]).toEqual([255, 0, 0, 255]);
  const tint = await textures.image(`terrain-layer:tint:${texture.id}`, false);
  expect([tint?.width, tint?.height]).toEqual([128, 96]);
  expect([...tint!.rgba.slice(0, 4)]).toEqual([255, 0, 0, 255]);
  expect(tint?.baseLevelOnly).toBeUndefined();
  const { readPoolBc1 } = await import("../src/textures/texture-pool-blocks");
  const tail = await readPoolBc1(pack, texture, 64, false);
  expect([tail?.width, tail?.height]).toEqual([64, 48]);
  expect([...tail!.rgba.slice(0, 4)]).toEqual([0, 255, 0, 255]);
  const linear = { ...texture, surface: { ...texture.surface!, format: 71 } };
  const normal = await readTerrainLayerInput(pack, linear, "normal");
  expect([normal?.width, normal?.height]).toEqual([128, 96]);
  expect([...normal!.rgba.slice(0, 4)]).toEqual([255, 0, 0, 255]);
  const masks = new StreetTextures(
    new Map(),
    new Map([[path, { ...pack, descriptors: [linear] }]]),
  );
  const mask = await masks.image(`terrain-layer:material-mask:${linear.id}`, false);
  expect(mask).toEqual(normal);
  expect(
    await readPoolBc1(pack, { ...texture, surface: { ...texture.surface!, depth: 2 } }, 64, false),
  ).toBeNull();
  expect(await readPoolBc1({ ...pack, eofAddress: 16384 }, texture, 64, false)).toBeNull();
});

test("single-mip BC1 material reads its first block rather than the packed tail", async () => {
  const path = "data/ttdb/maps/one-block.ttpf",
    id = "0x0000000000000001";
  const bytes = new Uint8Array(4096);
  view(bytes).setUint16(0, 0xffff, true);
  const texture: Texture = {
    id,
    pack: path,
    index: 0,
    descriptorOffset: 0,
    width: 4,
    height: 4,
    mode: 0x240,
    start: 0,
    end: 1,
    mipCount: 2,
    tileMode: 1,
    surface: { format: 72, dimension: 1, depth: 1, mipLevels: 1 },
  };
  const pack: Pack = {
    source: new Archive(path, new Blob([bytes])),
    descriptors: [texture],
    offsets: [0, bytes.length],
    addresses: [0],
    eofAddress: bytes.length,
    codecs: new Uint8Array(1),
    padding: new Uint16Array(1),
  };
  const loader = new StreetTextures(new Map(), new Map([[path, pack]]));
  const key = "terrain-layer:color:" + id;
  const image = await loader.image(key, false);
  if (!image) throw new Error("Missing terrain color layer");
  expect(image.rgba.every((value) => value === 255)).toBeTrue();
  const tint = await loader.image(`terrain-layer:tint:${id}`, false);
  expect(tint).toEqual({ ...image, baseLevelOnly: true });

  const alias = "0x0000000000000002";
  const aliasBytes = bytes.slice();
  view(aliasBytes).setUint16(0, 0xf800, true);
  const aliasTexture = { ...texture, id: alias };
  const aliasPack = {
    ...pack,
    source: new Archive(path, new Blob([aliasBytes])),
    descriptors: [aliasTexture],
  };
  const resolver = new StreetTextures(
    new Map([["textures.rpf", new Archive("textures.rpf", new Blob())]]),
    new Map(),
  );
  resolver["aliases"] = Promise.resolve(new Map([[id, alias]]));
  const directReady = Promise.withResolvers<void>();
  const aliasStarted = Promise.withResolvers<void>();
  let directPresent = true;
  resolver["findSource"] = async (key) => {
    if (key === alias) {
      aliasStarted.resolve();
      return { pack: aliasPack, texture: aliasTexture };
    }
    await directReady.promise;
    return directPresent ? { pack, texture } : undefined;
  };
  const pending = resolver.image(key, false);
  try {
    await aliasStarted.promise;
  } finally {
    directReady.resolve();
  }
  expect(await pending).toEqual(image);
  directPresent = false;
  const fallback = await resolver.image(key, false);
  expect([...fallback!.rgba.slice(0, 4)]).toEqual([255, 0, 0, 255]);
});

test("terrain tint uses the RGB and alpha components of an authored A8 view", async () => {
  const path = "data/ttdb/weapons/ttdb_weapons.ttpf",
    id = "0x3fb347dace547ef9";
  const bytes = new Uint8Array(4096);
  bytes[0] = 53;
  bytes[1] = 181;
  const source = new Archive(path, new Blob([bytes]));
  const texture: Texture = {
    id,
    pack: path,
    index: 0,
    descriptorOffset: 0,
    width: 4,
    height: 4,
    mode: 0x208,
    start: 0,
    end: 1,
    mipCount: 2,
    tileMode: 1,
    surface: { format: 65, dimension: 1, depth: 1, mipLevels: 1 },
  };
  const pack: Pack = {
    source,
    descriptors: [texture],
    offsets: [0, bytes.length],
    addresses: [0],
    eofAddress: bytes.length,
    codecs: new Uint8Array(1),
    padding: new Uint16Array(1),
  };
  const textures = new StreetTextures(new Map([[path, source]]), new Map());
  textures["sourcePacks"].set(source, Promise.resolve(pack));
  const tint = await textures.image(`terrain-layer:tint:${id}`, false);
  expect([tint?.width, tint?.height, tint?.baseLevelOnly]).toEqual([4, 4, true]);
  expect([...tint!.rgba.slice(0, 8)]).toEqual([0, 0, 0, 53, 0, 0, 0, 181]);
  const weights = await textures.image(`terrain-layer:weights:rgb:${id}`, false);
  expect(weights?.baseLevelOnly).toBe(true);
  expect([...weights!.rgba.slice(0, 8)]).toEqual([0, 0, 0, 53, 0, 0, 0, 181]);
  const scalarWeights = await textures.image(`terrain-layer:weights:${id}`, false);
  expect([...scalarWeights!.rgba.slice(0, 8)]).toEqual([53, 0, 0, 255, 181, 0, 0, 255]);
  const control = await textures.image(`terrain-layer:layer-control:${id}`, false);
  expect(control?.baseLevelOnly).toBeUndefined();
  expect([...control!.rgba.slice(0, 8)]).toEqual([0, 0, 0, 53, 0, 0, 0, 181]);
  const projection = await textures.image(`terrain-layer:diffuse-chain:${id}`, true);
  expect(projection?.baseLevelOnly).toBe(true);
  expect(projection?.rgba).toEqual(tint!.rgba);
});

test("paged A8 glass masks keep alpha, tile addressing and all five packed tail levels", async () => {
  const path = "data/ttdb/terrain/fixture.ttpf",
    id = "0x000000000000007b";
  const sizes = [12288, 32768, 131072, 524288];
  const offsets = [0];
  for (const bytes of sizes) offsets.push(offsets.at(-1)! + bytes);
  const bytes = new Uint8Array(offsets[4]);
  const first = [offsets[3], offsets[2], offsets[1], 4096, 2048, 1536, 1280, 1024];
  first.forEach((offset, i) => (bytes[offset] = i + 101));
  // Independently address the second 64x64 tile row, the next column,
  // then texel (17,34) inside that tile.
  bytes[offsets[3] + 9 * 4096 + 1024 + 512 + 32 + 1] = 243;
  bytes[1024 + 7 * 16 + 3] = 162;
  const source = new Archive(path, new Blob([bytes]));
  const texture: Texture = {
    id,
    pack: path,
    index: 0,
    descriptorOffset: 0,
    width: 512,
    height: 1024,
    mode: 0x20b,
    start: 0,
    end: 4,
    mipCount: 6,
    tileMode: 2,
    surface: { format: 65, dimension: 1, depth: 1, mipLevels: 8 },
  };
  const pack: Pack = {
    source,
    descriptors: [texture],
    offsets,
    addresses: offsets.slice(0, -1),
    eofAddress: bytes.length,
    codecs: new Uint8Array(4),
    padding: new Uint16Array(4),
  };
  const textures = new StreetTextures(new Map([[path, source]]), new Map());
  textures["sourcePacks"].set(source, Promise.resolve(pack));
  const img = await textures.image("terrain-layer:material-mask-chain:" + id, true);
  expect(img?.authoredMips).toHaveLength(7);
  const levels = [img!, ...img!.authoredMips!];
  for (const [i, mip] of levels.entries()) {
    expect([mip.width, mip.height]).toEqual([512 >> i, 1024 >> i]);
    expect(Array.from(mip.rgba.slice(0, 4))).toEqual([0, 0, 0, 101 + i]);
  }
  expect(img!.rgba[(98 * 512 + 81) * 4 + 3]).toBe(243);
  expect(levels.at(-1)!.rgba.at(-1)).toBe(162);
  expect(
    await readRectangularAlphaMask({ ...pack, eofAddress: bytes.length - 1 }, texture),
  ).toBeNull();
  expect(await readRectangularAlphaMask(pack, { ...texture, tileMode: 1 })).toBeNull();
});

test("single-mip rectangular BC1 terrain tint preserves both axes and authored mip count", async () => {
  const path = "data/ttdb/terrain/fixture.ttpf";
  const width = 512;
  const height = 1024;
  const bytes = new Uint8Array((width * height) / 2);
  const blocks = view(bytes);
  for (let at = 0; at < bytes.length; at += 8)
    blocks.setUint16(at, at < bytes.length / 2 ? 0xf800 : 0x07e0, true);

  const id = "0x0000000000000016";
  const source = new Archive(path, new Blob([bytes]));
  const texture: Texture = {
    id,
    pack: path,
    index: 0,
    descriptorOffset: 0,
    width,
    height,
    mode: 0x241,
    start: 0,
    end: 1,
    mipCount: 1,
    tileMode: 0,
    surface: { format: 72, dimension: 1, depth: 1, mipLevels: 1 },
  };
  const pack: Pack = {
    source,
    descriptors: [texture],
    offsets: [0, bytes.length],
    addresses: [0],
    eofAddress: bytes.length,
    codecs: new Uint8Array(1),
    padding: new Uint16Array(1),
  };
  const textures = new StreetTextures(new Map(), new Map([[path, pack]]));
  const image = await textures.image(`terrain-layer:tint:${id}`, false);
  expect([image?.width, image?.height, image?.baseLevelOnly]).toEqual([width, height, true]);
  expect([...image!.rgba.slice(0, 4)]).toEqual([255, 0, 0, 255]);
  expect([...image!.rgba.slice(-4)]).toEqual([0, 255, 0, 255]);
});

test("a BCPack top level can use a lower BC1 level in a readable chunk", async () => {
  const tail = new Uint8Array(12288),
    blocks = view(tail);
  for (let y = 0; y < 32; y++)
    for (let x = 0; x < 32; x++) blocks.setUint16(4096 + blockOffset(x, y, 32, 8), 0xf800, true);
  const compressed = zlibSync(tail);
  const topOffset = 512 + 256 * Math.ceil(compressed.length / 256);
  const bytes = new Uint8Array(topOffset + 256),
    header = view(bytes);
  bytes.set(new TextEncoder().encode("RDS5"));
  header.setUint32(4, 4, true);
  header.setBigUint64(
    24,
    2n | (0x20n << 24n) | (BigInt(topOffset - 512 - compressed.length) << 52n),
    true,
  );
  header.setBigUint64(32, BigInt(topOffset / 256) | (4n << 24n) | (3n << 30n), true);
  header.setBigUint64(40, BigInt(bytes.length / 256) | (11n << 30n), true);
  bytes.set(new TextEncoder().encode("ETPF"), 48);
  header.setUint32(52, 0x27a, true);
  header.setUint32(56, 1, true);
  header.setUint32(64, 255 | (255 << 14) | (6 << 28), true);
  header.setUint32(68, 0x02000241, true);
  header.setBigUint64(80, 0xdef0aabbccddeeffn, true);
  bytes.set(compressed, 512);
  const path = "data/ttdb/maps/synthetic.ttpf";
  const source = new StreetTextures(
    new Map([[path, new Archive(path, new Blob([bytes]))]]),
    new Map(),
  );
  const image = await source.image("0xdef0aabbccddeeff", false);
  expect([image?.width, image?.height]).toEqual([128, 128]);
  expect([...image!.rgba.slice(0, 4)]).toEqual([255, 0, 0, 255]);
  const match = new Archive("data/ttdb/maps/ttdb_maps_7_7.ttpf", new Blob([bytes]));
  const unrelated = new Archive("data/ttdb/maps/ttdb_maps_0_7.ttpf", new Blob([bytes]));
  const candidates = new Map([
    [unrelated.path, unrelated],
    [match.path, match],
  ]);
  const checked: string[] = [];
  const routed = new StreetTextures(
    candidates,
    new Map(),
    new Set(candidates.values()),
    async (archive) => {
      checked.push(archive.path);
    },
  );
  expect(await routed.image("0xdef0aabbccddeeff", false)).toEqual(image);
  expect(unrelated.bytesRead).toBe(0);
  expect(checked).toEqual([match.path]);
  const later = new Archive("data/ttdb/maps/lower_priority.ttpf", new Blob([bytes]));
  const gate = Promise.withResolvers<void>();
  const ordered = new StreetTextures(
    new Map([
      [match.path, match],
      [later.path, later],
    ]),
    new Map(),
    undefined,
    async (archive) => {
      if (archive === later) await gate.promise;
    },
  );
  try {
    expect(await ordered.image("0xdef0aabbccddeeff", false)).toEqual(image);
    expect(later.bytesRead).toBe(0);
  } finally {
    gate.resolve();
  }
  const rejected = new StreetTextures(
    candidates,
    new Map(),
    new Set(candidates.values()),
    async () => {
      throw new Error("Fixture mismatch");
    },
  );
  expect(await rejected.image("0xdef0aabbccddeeff", false)).toBeNull();
});

test("BCPack BC1 WASM decodes synthetic streams and rejects truncation", async () => {
  // Synthetic vector 11 from the pinned bcpack-rs release, with the default tables.
  const packed = Buffer.from(
    `
FRQbG98QExQ9PgkRAygUAwEB9RwBEAURcRe3rwAP/VRs0uqkdGjcdmwQK+0dZQH0GxiR48F0GxgcJwMc1QVJKCEj86aBBh1r
q2XbipPcqD2oBGb1GlQ93xqTSncbNjyTYCIxKsSjJZ+X4fyheWbQu6EYKMTHJ65j1twC7btyCgovrvQq5OwRp5HWwj0fX+np
9XE0x1Iay4DUCiL9CVv5ZO9UOqogkwY5hBUB/23HTLojXStdJV49skUZFUmL5l65CCpFDHTaGvDXFgG8zkfwefMaWOlq3wN3
JxFzhQ3kgwEAY2u/Z0OFzXUiPzsMTQvq3PcJAwEM9QujFog9kyAlFrfYLFnonwSHLn4EwWtC/BWXtRUTKxhgAXIHxFbgEqf0
x5yOe/v7oBGWB3w0fQXblwsymd/2LN7wXSFJZD1qfiBr+bF5IiC2lGRPo9INhB5EcAlRiz5nNgd6mrs1eZQDDySPdxGvzR0F
NN85hVeJhsWietQTmu12Um8sJT3gIx3zou5muE4zOvPKpEIsiCu0P9GRavEnUARdlrbEH+uVyvYDAQRIEZ9tI/YeUIF++5EY
DreoTlYJ9ug14fNSFwoBrks97/+FpVnaLmYGb/YwNi2ZsF+GJdWzRidi8tDSh/eWAJw10iuIFIVrIIiHYPDBDHdy09MgA+U9
lyBGMZTgpMCA9kw=
  `,
    "base64",
  );
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = ((input, init) => {
    if (input instanceof URL && input.pathname.endsWith("/bcpack-decode.wasm"))
      return Promise.resolve(
        new Response(Bun.file(new URL("../third-party/bcpack-decode.wasm", import.meta.url))),
      );
    return fetchOriginal(input, init);
  }) as typeof fetch;
  try {
    const blocks = await decodeBcpackBc1(packed, 512);
    expect(blocks?.length).toBe(512);
    expect(new Bun.CryptoHasher("sha256").update(blocks!).digest("hex")).toBe(
      "4132fc94d85d8eb4dbe94641d754efa04e523669defe495724a02d6956ebf271",
    );
    expect(await decodeBcpackBc1(packed.subarray(0, 64), 512)).toBeNull();

    // Eight synthetic blocks, in input order, encoded by OpenRage
    // 8e62c47aaa41c8b08213a516308038599b104599 with its built-in BC1 tables.
    const openRagePacked = Buffer.from(
      "mt7W1VPV1VEGAwMFBgQFBgEB9QNTAwbCewFCFP+z1i9FAL53B8YiEkwollXvGzZJpWl3yFCplpUHB5aV" +
        "mgcHB6mpmgcsIqmplJosIhjxlJoY8S8AGBiShobdr2lpOPl/+X+9bFpa",
      "base64",
    );
    const original = Buffer.from(
      [
        "e00700f800000000",
        "e1f7e207ffffffff",
        "c2f7e4071b1b1b1b",
        "e607a3f7e4e4e4e4",
        "84f7e807aa55aa55",
        "65f7ea0700000000",
        "ec0746f7ffffffff",
        "27f7ee071b1b1b1b",
      ].join(""),
      "hex",
    );
    expect(await decodeBcpackBc1(openRagePacked, original.length)).toEqual(
      new Uint8Array(original),
    );
  } finally {
    globalThis.fetch = fetchOriginal;
  }
});

test("strict BCPack BC3 and BC5 restore endpoints, history and index pairs", () => {
  // One-block uniform rANS fixtures. The BC5 stream uses confirmed history entry 255.
  const bc3 = Buffer.from(
    "EBAQEBAQEBAEBAMEBAQEAwEBARAQEBAEAAAABAgICAACAgIEAAAAUAEBAQAJCQkQAgIREREREBADAxAQEAQDAwAAAQEwMAEAEEAAAgMD",
    "base64",
  );
  const bc5 = Buffer.from(
    "EBAQEBAQEBADBAMEBAQEBAEBAQEQEBAQAAAAAQQICAgBAgIEBAAAABEBAQAACQkJAgIREREREBAEBBAQEBAEBAQIEBAIAAgIAAkAABERCQkREQ==",
    "base64",
  );
  expect(Buffer.from(decodeBcpackColor(bc3, 16, 3) ?? []).toString("hex")).toBe(
    "817f090000000000c3284408a5a50f0f",
  );
  expect(Buffer.from(decodeBcpackColor(bc5, 16, 5) ?? []).toString("hex")).toBe(
    "827e090000000000827e240000000000",
  );
  expect(decodeBcpackColor(bc5.subarray(0, -1), 16, 5)).toBeNull();
  expect(decodeBcpackColor(Buffer.concat([bc3, Buffer.from([1])]), 16, 3)).toBeNull();
});

test("BC1 GPU materials preserve authored mip coordinates and cutout alpha", async () => {
  const start = 512,
    top = start + 12288,
    end = top + 32768;
  const bytes = new Uint8Array(end),
    header = view(bytes);
  bytes.set(new TextEncoder().encode("RDS5"));
  header.setUint32(4, 4, true);
  header.setBigUint64(24, BigInt(start / 256), true);
  header.setBigUint64(32, BigInt(top / 256) | (3n << 30n), true);
  header.setBigUint64(40, BigInt(end / 256) | (11n << 30n), true);
  bytes.set(new TextEncoder().encode("ETPF"), 48);
  header.setUint32(52, 0x27a, true);
  header.setUint32(56, 1, true);
  header.setUint32(64, 255 | (255 << 14) | (4 << 28), true);
  header.setUint32(68, 0x02000243, true);
  header.setBigUint64(80, 0xdef0aabbccddeeffn, true);
  const secondTile = top + blockOffset(32, 0, 64, 8);
  header.setUint16(secondTile, 0x001f, true);
  header.setUint16(secondTile + 2, 0xf800, true);
  header.setUint32(secondTile + 4, 3, true);
  header.setUint16(start + 2048, 0x07e0, true);

  const path = "data/ttdb/maps/synthetic.ttpf";
  const source = new StreetTextures(
    new Map([[path, new Archive(path, new Blob([bytes]))]]),
    new Map(),
  );
  const id = "0xdef0aabbccddeeff";
  const blocks = await source.compressedBaseColor(id);
  expect(blocks?.levels.map(({ width, height, blocks }) => [width, height, blocks.length])).toEqual(
    [
      [256, 256, 32768],
      [128, 128, 8192],
      [64, 64, 2048],
      [32, 32, 512],
      [16, 16, 128],
    ],
  );
  expect(blocks && "alphaCutout" in blocks && blocks.alphaCutout).toBeTrue();
  expect(view(blocks!.levels[0].blocks).getUint16(32 * 8, true)).toBe(0x001f);
  expect(view(blocks!.levels[2].blocks).getUint16(0, true)).toBe(0x07e0);
  expect((await source.image(id, false))?.rgba[4 * 128 + 3]).toBe(0);
});

test("compact BC7 materials decode the authored top mip at its packed tile coordinates", async () => {
  const path = "data/ttdb/maps/compact.ttpf",
    id = "0x0000000000000001";
  const bytes = new Uint8Array(8192);
  const colorBlock = (r: number, g: number, b: number) => {
    // BC7 mode 6, identical endpoints and zero indices give a constant color.
    let bits = 64n,
      offset = 7n;
    for (const value of [r, r, g, g, b, b, 127, 127]) {
      bits |= BigInt(value) << offset;
      offset += 7n;
    }
    const block = new Uint8Array(16);
    for (let i = 0; i < 16; i++) block[i] = Number((bits >> BigInt(8 * i)) & 255n);
    return block;
  };
  const red = colorBlock(127, 0, 0),
    green = colorBlock(0, 127, 0),
    blue = colorBlock(0, 0, 127);
  bytes.set(red, 0);
  for (let y = 0; y < 2; y++)
    for (let x = 0; x < 16; x++) {
      const tileIndex = y | ((x & 3) << 2) | ((x & 4) << 3) | ((x & 8) << 4);
      bytes.set(x === 15 && y === 1 ? blue : green, 4096 + tileIndex * 16);
    }
  const source = new Archive(path, new Blob([bytes]));
  const texture: Texture = {
    id,
    pack: path,
    index: 0,
    descriptorOffset: 0,
    width: 64,
    height: 8,
    mode: 0x318,
    start: 0,
    end: 1,
    mipCount: 3,
    tileMode: 1,
    surface: { format: 99, dimension: 1, depth: 1, mipLevels: 2 },
  };
  const pack: Pack = {
    source,
    descriptors: [texture],
    offsets: [0, bytes.length],
    addresses: [0],
    eofAddress: bytes.length,
    codecs: new Uint8Array(1),
    padding: new Uint16Array(1),
  };
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = Object.assign(
    (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).endsWith("/night-decode.wasm")
        ? Promise.resolve(
            new Response(Bun.file(new URL("../third-party/night-decode.wasm", import.meta.url))),
          )
        : fetchOriginal(input, init),
    { preconnect: fetchOriginal.preconnect },
  );
  try {
    const textures = new StreetTextures(new Map(), new Map([[path, pack]]));
    const image = await textures.image(id, false);
    expect([image?.width, image?.height]).toEqual([64, 8]);
    expect([...image!.rgba.slice(0, 4)]).toEqual([0, 254, 0, 254]);
    expect([...image!.rgba.slice(-4)]).toEqual([0, 0, 254, 254]);
    const linear = { ...texture, surface: { ...texture.surface!, format: 98 } };
    const normal = await readTerrainLayerInput(pack, linear, "normal");
    expect([normal?.width, normal?.height]).toEqual([64, 8]);
    expect([...normal!.rgba.slice(0, 4)]).toEqual([0, 254, 0, 254]);
    for (const mode of [0x311, 0x313]) {
      const maskTexture = { ...linear, mode };
      const materials = new StreetTextures(
        new Map(),
        new Map([[path, { ...pack, descriptors: [maskTexture] }]]),
      );
      expect(await materials.image(`terrain-layer:material-mask:${id}`, false)).toEqual(normal);
    }
    const wide = new Uint8Array(2 * 65536);
    // The 128px mip starts in the packed tail; mip zero is a standalone page.
    wide.set(blue, 32768);
    wide.set(green, 65536);
    const glass = { ...texture, width: 256, height: 256, mode: 0x31b, tileMode: 0 };
    const glassPack = {
      ...pack,
      source: new Archive(path, new Blob([wide])),
      descriptors: [glass],
      offsets: [0, wide.length],
      eofAddress: wide.length,
    };
    const glassTextures = new StreetTextures(new Map(), new Map([[path, glassPack]]));
    // A transparent cutout has an explicitly authored blue lower mip.
    // Averaging the green base would lose the entire blue footprint.
    const leaves = await glassTextures.nativeBaseColor(id);
    if (!leaves || !("format" in leaves)) throw Error("Missing authored cutout");
    expect(leaves.format).toBe("bc7");
    expect(leaves.alphaCutout).toBeTrue();
    expect(leaves.levels.map(({ width }) => width)).toEqual([256, 128]);
    expect(leaves.levels[1].blocks.slice(0, 16)).toEqual(blue);
    const { readPoolBc7Chain } = await import("../src/textures/texture-pool-blocks");
    const scaled = await readPoolBc7Chain(glassPack, glass, 99, false, 128);
    expect(scaled).toEqual([leaves.levels[1]]);
    const opaque = await textures.nativeBaseColor(id);
    expect(opaque && "rgba" in opaque && !opaque.alphaCutout).toBeTrue();
    const glassId = `terrain-layer:room-glass:${id}`;
    const blocks = await glassTextures.compressedRoomGlass(glassId);
    expect(blocks?.format).toBe("bc7");
    expect(
      blocks?.levels.map(({ width, height, blocks }) => [width, height, blocks.length]),
    ).toEqual([
      [256, 256, 65536],
      [128, 128, 16384],
    ]);
    expect(blocks?.levels[0].blocks.slice(0, 16)).toEqual(green);
    expect(blocks?.levels[1].blocks.slice(0, 16)).toEqual(blue);
    // The same bytes must stay linear for terrain, including the authored
    // blue lower mip. An sRGB descriptor is not interchangeable here.
    const heightId = terrainHeightPrefix + id;
    const heightTexture = { ...glass, surface: { ...glass.surface!, format: 98 } };
    const heights = new StreetTextures(
      new Map(),
      new Map([[path, { ...glassPack, descriptors: [heightTexture] }]]),
    );
    const { bc1, bc7 } = compressedMaterialFormats;
    expect(await heights.terrainBlockChain(heightId, bc7)).toEqual(blocks);
    expect(await heights.terrainBlockChain(heightId, bc1)).toBeNull();
    expect(await glassTextures.terrainBlockChain(heightId, bc7)).toBeNull();
    const glassImage = await glassTextures.image(glassId, false);
    expect([...glassImage!.rgba.slice(0, 4)]).toEqual([0, 254, 0, 254]);
    expect([...glassImage!.authoredMips![0].rgba.slice(0, 4)]).toEqual([0, 0, 254, 254]);
  } finally {
    globalThis.fetch = fetchOriginal;
  }
});

test("street BC1 pages keep block coordinates across 4 KiB boundaries", async () => {
  const start = 512,
    top = start + 4096,
    end = top + 65536;
  const bytes = new Uint8Array(end),
    header = view(bytes);
  bytes.set(new TextEncoder().encode("RDS5"));
  header.setUint32(4, 4, true);
  header.setBigUint64(24, BigInt(start / 256), true);
  header.setBigUint64(32, BigInt(top / 256) | (1n << 30n), true);
  header.setBigUint64(40, BigInt(end / 256) | (17n << 30n), true);
  bytes.set(new TextEncoder().encode("ETPF"), 48);
  header.setUint32(52, 0x27a, true);
  header.setUint32(56, 1, true);
  header.setUint32(64, 511 | (255 << 14) | (5 << 28), true);
  header.setUint32(68, 0x243, true);
  header.setBigUint64(80, 0xdef0aabbccddeeffn, true);
  // Block x32 is at address bit 10, and block y16 is at bit 9.
  header.setUint16(top + (1 << 10) * 8, 0xf800, true);
  header.setUint16(top + (1 << 9) * 8, 0x07e0, true);
  const path = "data/ttdb/maps/synthetic.ttpf";
  const source = new StreetTextures(
    new Map([[path, new Archive(path, new Blob([bytes]))]]),
    new Map(),
  );
  const image = await source.image("0xdef0aabbccddeeff", false);
  expect([image?.width, image?.height]).toEqual([512, 256]);
  const pixel = (x: number, y: number) => [
    ...image!.rgba.slice((y * 512 + x) * 4, (y * 512 + x) * 4 + 4),
  ];
  expect(pixel(128, 0)).toEqual([255, 0, 0, 255]);
  expect(pixel(0, 64)).toEqual([0, 255, 0, 255]);
});

test("road displacement reads the BC4 red channel from the authored top mip", async () => {
  const path = "data/ttdb/maps/control.ttpf",
    id = "0x0000000000000010";
  const bytes = new Uint8Array(12288);
  // Mip 1 occupies the first page. Mip 0 reaches a second 4 KiB tile in X.
  bytes.set([22, 22], 0);
  bytes.set([140, 0, 2], 4096);
  bytes.set([200, 200], 8192);
  const texture: Texture = {
    id,
    pack: path,
    index: 0,
    descriptorOffset: 0,
    width: 256,
    height: 64,
    mode: 0x283,
    start: 0,
    end: 2,
    mipCount: 1,
    tileMode: 1,
    surface: { format: 80, dimension: 1, depth: 1, mipLevels: 2 },
  };
  const pack: Pack = {
    source: new Archive(path, new Blob([bytes])),
    descriptors: [texture],
    offsets: [0, 4096, bytes.length],
    addresses: [0, 4096],
    eofAddress: bytes.length,
    codecs: new Uint8Array(2),
    padding: new Uint16Array(2),
  };
  const load = (candidate: Pack) =>
    new StreetTextures(new Map(), new Map([[path, candidate]])).image("road-control:" + id, false);
  const image = await load(pack);
  expect([image?.width, image?.height, image?.baseLevelOnly]).toEqual([256, 64, true]);
  expect([...image!.rgba.slice(0, 4)]).toEqual([120, 0, 0, 255]);
  expect([...image!.rgba.slice(512, 516)]).toEqual([200, 0, 0, 255]);
  expect(await load({ ...pack, codecs: new Uint8Array([0, 1]) })).toBeNull();
});

test("interior cube reads each face after its lower mips and linearizes its blocks", async () => {
  const path = "data/ttdb/maps/sample.ttpf";
  for (const [format, mode, blockBytes] of [
    [72, 0x643, 8],
    [95, 0x6fb, 16],
  ] as const) {
    const tail = blockBytes * 512,
      faceBytes = blockBytes * 1024,
      stride = tail + faceBytes;
    const start = 6 * tail,
      size = 6 * stride;
    const bytes = new Uint8Array(start + size);
    for (let face = 0; face < 6; face++) {
      const origin = start + face * stride;
      bytes[origin] = 255;
      bytes[origin + tail + blockOffset(31, 31, 32, blockBytes)] = face + 1;
      const offset = blockBytes === 8 ? blockOffset(16, 0, 32, 8) : 4096;
      bytes[face * tail + offset] = face + 7;
    }
    const texture: Texture = {
      id: "0x0000000000000001",
      pack: path,
      index: 0,
      descriptorOffset: 0,
      width: 128,
      height: 128,
      mode,
      start: 0,
      end: 2,
      mipCount: 6,
      tileMode: 12,
      surface: { format, dimension: 2, depth: 6, mipLevels: 8 },
    };
    const pack: Pack = {
      source: new Archive(path, new Blob([bytes])),
      descriptors: [texture],
      offsets: [0, start, start + size],
      addresses: [0, start],
      eofAddress: start + size,
      codecs: new Uint8Array(2),
      padding: new Uint16Array(2),
    };
    const cube = await readStreetCube(pack, texture);
    expect(cube?.format).toBe(format === 72 ? "bc1-srgb" : "bc6h-unsigned");
    expect(cube?.levels.map((level) => level.side)).toEqual([128, 64, 32, 16, 8, 4, 2, 1]);
    const blocks = cube!.levels[0].blocks;
    expect(
      Array.from({ length: 6 }, (_, face) => blocks[(face + 1) * faceBytes - blockBytes]),
    ).toEqual([1, 2, 3, 4, 5, 6]);
    expect(blocks.includes(255)).toBeFalse();
    const small = cube!.levels[1].blocks;
    expect(Array.from({ length: 6 }, (_, face) => small[(face * small.length) / 6])).toEqual([
      7, 8, 9, 10, 11, 12,
    ]);
    const compact = { ...texture, tileMode: 10 };
    if (format === 72) {
      const alternate = await readStreetCube(pack, compact);
      expect(alternate?.levels.map((level) => level.side)).toEqual([128, 64, 32, 16, 8, 4, 2, 1]);
      expect(alternate?.levels[0].blocks).toEqual(blocks);
      expect(alternate?.levels[1].blocks).toEqual(small);
      expect(await readStreetCube(pack, { ...compact, tileMode: 11 })).toBeNull();
      expect(
        await readStreetCube(pack, { ...compact, surface: { ...texture.surface!, mipLevels: 7 } }),
      ).toBeNull();
    } else {
      expect(await readStreetCube(pack, compact)).toBeNull();
      const linear = await readStreetCube(pack, {
        ...texture,
        surface: { ...texture.surface!, format: 98 },
      });
      expect(linear?.format).toBe("bc7-unorm");
      expect(linear?.levels[0].blocks).toEqual(blocks);
      expect(linear?.levels[1].blocks).toEqual(small);
      const split = { ...texture, tileMode: 11, end: 3 };
      expect(await readStreetCube(pack, split)).toBeNull();
      const first = new Uint8Array(6 * 4096);
      for (let face = 0; face < 6; face++) first[face * 4096 + 2048] = face + 13;
      const rows = [0, first.length, first.length + start];
      const splitPack = {
        ...pack,
        source: new Archive(path, new Blob([first, bytes])),
        descriptors: [split],
        addresses: rows,
        offsets: [...rows, first.length + bytes.length],
        eofAddress: first.length + bytes.length,
        codecs: new Uint8Array(3),
        padding: new Uint16Array(3),
      };
      const hdr = await readStreetCube(splitPack, split);
      expect(hdr?.format).toBe("bc6h-unsigned");
      expect(hdr?.levels.map((level) => level.side)).toEqual([128, 64, 32, 16, 8, 4, 2, 1]);
      expect(hdr?.levels[0].blocks).toEqual(blocks);
      expect(hdr?.levels[1].blocks).toEqual(small);
      const tailBlocks = hdr!.levels[2].blocks;
      expect(Array.from({ length: 6 }, (_, i) => tailBlocks[i * 1024])).toEqual([
        13, 14, 15, 16, 17, 18,
      ]);
      expect(await readStreetCube(splitPack, { ...split, end: 2 })).toBeNull();
    }
    expect(
      await readStreetCube({ ...pack, eofAddress: pack.eofAddress - 4096 }, texture),
    ).toBeNull();
  }
});

test("two-page BC7 mip keeps swizzled tiles inside each page in either orientation", async () => {
  const { readColor } = await import("../src/explore/materials/street-texture-inputs.disk");
  const { readWitnessedBc7 } =
    await import("../src/explore/materials/street-texture-decode-memory");
  const { isBc7PagePair } = await import("../src/explore/materials/street-color-block-layout");
  const bytes = new Uint8Array(3 * 65536);
  // Solid BC7 mode 6 blocks. Red identifies the physical 4 KiB tile.
  // The second page is transparent so the witness must visit both pages.
  const data = view(bytes);
  for (let tile = 0; tile < 32; tile++) {
    const red = BigInt(tile + 1),
      alpha = tile < 16 ? 127n : 0n;
    const bits = 64n | (red << 7n) | (red << 14n) | (alpha << 49n) | (alpha << 56n);
    for (let i = 0; i < 4096; i += 16) data.setBigUint64(65536 + 4096 * tile + i, bits, true);
  }
  const pack: Pack = {
    source: new Archive("test.ttpf", new Blob([bytes])),
    descriptors: [],
    offsets: [0, 65536, bytes.length],
    addresses: [0, 65536],
    eofAddress: bytes.length,
    codecs: new Uint8Array(2),
    padding: new Uint16Array(2),
  };
  const original = globalThis.fetch;
  globalThis.fetch = Object.assign(
    (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).endsWith("/night-decode.wasm")
        ? Promise.resolve(
            new Response(Bun.file(new URL("../third-party/night-decode.wasm", import.meta.url))),
          )
        : original(input, init),
    { preconnect: original.preconnect },
  );
  try {
    for (const [width, height] of [
      [256, 512],
      [512, 256],
    ]) {
      const texture: Texture = {
        id: "test",
        pack: "test.ttpf",
        index: 0,
        descriptorOffset: 0,
        width: width * 4,
        height: height * 4,
        mode: 0x31b,
        tileMode: 0,
        start: 0,
        end: 2,
        mipCount: 7,
        surface: { format: 99, dimension: 1, depth: 1, mipLevels: 9 },
      };
      const result = await readColor(pack, texture, true);
      expect(result?.width).toBe(width);
      const pageOrder = [0, 2, 8, 10, 1, 3, 9, 11, 4, 6, 12, 14, 5, 7, 13, 15];
      for (let y = 0; y < height / 64; y++)
        for (let x = 0; x < width / 64; x++) {
          const page = x >= 4 || y >= 4 ? 1 : 0;
          const tile = pageOrder[(y % 4) * 4 + (x % 4)] + page * 16;
          expect(result!.rgba[(y * width + x) * 64 * 4]).toBe(2 * (tile + 1));
        }
      const gpu = await readColor(pack, texture, true, readWitnessedBc7);
      expect(gpu && "tileLayout" in gpu && gpu.tileLayout).toBe("bc7Page");
    }
    expect(isBc7PagePair(0x31b, 2, 256, 512, 131072)).toBe(false);
    expect(isBc7PagePair(0x31b, 0, 512, 128, 131072)).toBe(false);
    expect(isBc7PagePair(0x273, 0, 256, 512, 131072)).toBe(false);
  } finally {
    globalThis.fetch = original;
  }
});
