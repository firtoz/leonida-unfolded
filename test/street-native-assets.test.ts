import { test, expect } from "bun:test";
import { gzipSync, zlibSync } from "fflate";
import { Archive } from "../src/archives/archive.disk";
import { view } from "../src/archives/archive";
import type { Pack, Texture } from "../src/textures/texture";
import { placementLayout } from "../src/explore/inspection/street-placement-probe";
import { readTerrainLayerInput } from "../src/explore/materials/street-texture-inputs.disk";
import { streetImposterExtentLayout } from "../src/explore/foliage/street-imposter-constants";
import {
  readImposterExtentPayload,
  readImposterTreeRegistry,
  readImposterTreeTags,
  readPackedSlodModels,
} from "../src/explore/foliage/street-imposter-metadata";
import {
  packedImpostorBatchInRange,
  packedImpostorBasis,
  packedImpostorCoverage,
  packedImpostorView,
} from "../src/explore/foliage/street-packed-impostors";
import { streetFrustum } from "../src/explore/streaming/street-priority";
import { streetGeometryStreaming } from "../src/explore/streaming/street-streaming-constants";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import {
  defaultStreetFov,
  formatStreetDestination,
  parseStreetDestination,
} from "../src/explore/view/street-destination";
import {
  nativePackedPlantCandidates,
  retainDistantVegetation,
  retainTurningCanopies,
  nativePackedTintInstanceTag,
  nearbyVegetationSources,
  packedGrassPlacementBounds,
  placeVegetation,
  readVegetationBatch,
  readVegetationGraphics,
  readVegetationSource,
  scanVegetation,
  vegetationBatchId,
  vegetationCandidates,
  vegetationDrawId,
  vegetationFamily,
  vegetationInstanceLayout,
  visibleNativeCanopyCandidates,
  type VegetationBatch,
  type VegetationLocator,
  type VegetationSource,
} from "../src/explore/foliage/street-vegetation";
import { decodeVegetationLocators, encodeVegetationLocators } from "../scripts/vegetation-locator";
import {
  indexScanVersion,
  streetIndexBundleHeader,
} from "../src/explore/assets/street-cache-versions";
import { indexBundleMagic, type IndexManifest } from "../src/explore/index/street-index-bundle";
import { streetArchiveFingerprint } from "../src/explore/index/street-index-bundle.disk";
import { LocalStreetIndex } from "../src/explore/index/street-index";
import {
  decodeIndexedPlacements,
  indexStreetPropLod,
  streetAsset,
  type IndexedPlacement,
} from "../src/explore/index/street-index-placement";
import { joaat } from "../src/map/places";
import { pickWalkSurface, walkFloor } from "../src/map/walk-surface";
import type { Bounds } from "../src/map/native-spatial";

test("previous street indexes supply geometry while the updated model scan is pending", async () => {
  const archive = new Archive("levels.rpf", new Blob([new Uint8Array(4096)]));
  const fingerprint = await streetArchiveFingerprint(archive.file);
  const model = { name: "test_building", hash: 20, system: 100, streams: [[100, 20, 24]] };
  const signLabel = {
    text: "TEST",
    font: 1,
    scale: 1,
    width: 1,
    anchor: 0,
    lineScale: 1,
    rgba: 0xffffffff,
  };
  const file = (scanVersion: number, withSign = false) => {
    const encoder = new TextEncoder();
    const shard = gzipSync(
      encoder.encode(
        JSON.stringify({
          models: [model],
          vegetation: [],
          entities: [
            {
              hash: model.hash,
              at: 72,
              range: [100, 20, 24],
              placement: {
                position: [5, 5, 3],
                rotation: [0, 0, 0, 1],
                scale: [1, 1],
                signLabel: withSign ? signLabel : undefined,
              },
            },
          ],
        }),
      ),
    );
    const manifest: IndexManifest = {
      archive: { size: archive.file.size, fingerprint },
      scanVersion,
      terrain: true,
      terrainLinks: true,
      placementLods: true,
      authoredLods: true,
      stagedMaps: true,
      propLods: true,
      total: 1,
      maps: 1,
      vegetation: 0,
      models: 1,
      placements: 1,
      plants: [],
      shards: { "0,0": [0, shard.byteLength] },
    };
    const json = encoder.encode(JSON.stringify(manifest)),
      header = new Uint8Array(streetIndexBundleHeader.byteLength);
    header.set(encoder.encode(indexBundleMagic));
    view(header).setUint32(streetIndexBundleHeader.lengthOffset, json.byteLength, true);
    return new Blob([header, json, shard]);
  };
  const active = () => true,
    point = [5, 5] as const;
  const legacy = new LocalStreetIndex(archive, () => {}, new Blob(), file(8));
  const previous = new LocalStreetIndex(archive, () => {}, new Blob(), file(9, true));
  const rebuilt = new LocalStreetIndex(archive, () => {}, new Blob(), file(indexScanVersion, true));
  try {
    await legacy.prepare();
    expect(legacy.complete).toBe(false);
    expect((await legacy.buildings(point, 8, active)).map((asset) => asset.name)).toEqual([
      model.name,
    ]);
    expect((await legacy.foreground(point, 8, active)).map((asset) => asset.name)).toEqual([
      model.name,
    ]);

    await previous.prepare();
    expect(previous.complete).toBe(false);
    expect(
      (await previous.buildings(point, 8, active)).map((asset) => asset.placement?.signLabel),
    ).toEqual([signLabel]);
    await rebuilt.prepare();
    expect(rebuilt.complete).toBe(true);
    expect(
      (await rebuilt.buildings(point, 8, active)).map((asset) => asset.placement?.signLabel),
    ).toEqual([signLabel]);
  } finally {
    legacy.close();
    previous.close();
    rebuilt.close();
  }
});

test("a named prop batch LOD can supply the base placement's drawable", () => {
  const name = "prefab_am_rubble_demo_batchlod",
    hash = joaat("prefab_am_rubble_demo");
  const model = {
    name,
    hash: joaat(name),
    system: 1,
    streams: [[100, 20, 24]],
    bounds: [-1, -1, 0, 1, 1, 0.2] as Bounds,
  };
  const lods = new Map<number, typeof model>();
  expect(indexStreetPropLod(lods, model)).toBe(hash);
  const row: IndexedPlacement = {
    at: 20,
    hash,
    range: [100, 20, 24],
    placement: { position: [1, 2, 3], rotation: [0, 0, 0, 1], scale: [1, 1] },
  };
  expect(streetAsset(lods.get(hash), row)?.name).toBe(name);
  expect(streetAsset(lods.get(hash), row)?.kind).toBe("prop");
  expect(streetAsset(lods.get(hash), row)?.placement?.position).toEqual([1, 2, 3]);
  expect(
    indexStreetPropLod(lods, { ...model, name: "unrelated_structure_batchlod" }),
  ).toBeUndefined();
});

test("rectangular terrain weights use the original BC1 page layout", async () => {
  const pageSize = 65536,
    width = 512,
    height = 2048;
  const samples = [0xf800, 0x07e0, 0x001f, 0xffff, 0, 0x07ff, 0xf81f, 0xffe0];
  const raw = new Uint8Array(pageSize * samples.length);
  const words = view(raw);
  for (const [page, color] of samples.entries())
    for (let offset = page * pageSize; offset < (page + 1) * pageSize; offset += 8)
      words.setUint16(offset, color, true);
  const texture: Texture = {
    id: "weights",
    pack: "fixture",
    index: 0,
    descriptorOffset: 0,
    width,
    height,
    mode: 0x239,
    start: 0,
    end: 1,
    mipCount: 1,
    tileMode: 0,
  };
  const pack: Pack = {
    source: new Archive("fixture", new Blob([raw])),
    descriptors: [texture],
    offsets: [0, raw.byteLength],
    addresses: [0],
    eofAddress: raw.byteLength,
    codecs: new Uint8Array(1),
    padding: new Uint16Array(1),
  };
  const image = await readTerrainLayerInput(pack, texture, "weights");
  expect([image?.width, image?.height]).toEqual([width, height]);
  const sample = (page: number) =>
    Array.from(image!.rgba.subarray(page * 256 * width * 4, page * 256 * width * 4 + 4));
  expect(sample(0)).toEqual([255, 0, 0, 255]);
  expect(sample(1)).toEqual([0, 255, 0, 255]);
  expect(sample(7)).toEqual([255, 255, 0, 255]);
  expect(await readTerrainLayerInput(pack, { ...texture, tileMode: 2 }, "weights")).toBeNull();
});

test("1024-square RGBA terrain heights use the standalone 256-square mip", async () => {
  const offsets = [0, 131072, 393216, 1441792, 5636096];
  const raw = new Uint8Array(offsets.at(-1)!);
  for (let tile = 0; tile < 4; tile++)
    raw.fill(20 + tile, offsets[1] + tile * 65536, offsets[1] + (tile + 1) * 65536);
  const texture: Texture = {
    id: "height",
    pack: "fixture",
    index: 0,
    descriptorOffset: 0,
    width: 1024,
    height: 1024,
    mode: 0xe3,
    start: 0,
    end: 4,
    mipCount: 7,
    tileMode: 0,
  };
  const pack: Pack = {
    source: new Archive("fixture", new Blob([raw])),
    descriptors: [texture],
    offsets,
    addresses: offsets.slice(0, -1),
    eofAddress: raw.byteLength,
    codecs: new Uint8Array(4),
    padding: new Uint16Array(4),
  };
  const image = await readTerrainLayerInput(pack, texture, "height");
  expect([image?.width, image?.height]).toEqual([256, 256]);
  expect([0, 128, 128 * 256, 128 * 257].map((pixel) => image?.rgba[pixel * 4])).toEqual([
    20, 21, 22, 23,
  ]);
  expect(
    await readTerrainLayerInput({ ...pack, eofAddress: raw.byteLength - 4 }, texture, "height"),
  ).toBeNull();
});

test("RGBA height pages follow the 4×4 group along X and keep all authored levels", async () => {
  for (const side of [512, 1024]) {
    const offsets =
      side === 512 ? [0, 65536, 131072, 393216, 1441792] : [0, 131072, 393216, 1441792, 5636096];
    const raw = new Uint8Array(offsets[4]);
    // 4,0 and 0,4 are the 16th and 32nd texel in a tiled page.
    raw.set([41, 42, 43, 44], offsets[3] + 64);
    raw.set([81, 82, 83, 84], offsets[3] + 128);
    raw[offsets[3] + 65536] = 33;
    raw[65536] = 55;
    raw[32768] = 64;
    raw[16384] = 32;
    raw[8192] = 16;
    raw[4096] = 8;
    raw[2048] = 4;
    const texture: Texture = {
      id: "height",
      pack: "fixture",
      index: 0,
      descriptorOffset: 0,
      width: side,
      height: side,
      mode: 0xe3,
      tileMode: 0,
      start: 0,
      end: 4,
      mipCount: side === 512 ? 6 : 7,
      surface: { format: 28, dimension: 1, depth: 1, mipLevels: side === 512 ? 8 : 9 },
    };
    const pack: Pack = {
      source: new Archive("fixture", new Blob([raw])),
      descriptors: [texture],
      offsets,
      addresses: offsets.slice(0, -1),
      eofAddress: raw.byteLength,
      codecs: new Uint8Array(4),
      padding: new Uint16Array(4),
    };
    const base = await readTerrainLayerInput(pack, texture, "height", true);
    expect(base?.width).toBe(side);
    expect(base?.authoredMips).toBeUndefined();
    expect(Array.from(base!.rgba.slice(16, 20))).toEqual([41, 42, 43, 44]);
    expect(Array.from(base!.rgba.slice(side * 16, side * 16 + 4))).toEqual([81, 82, 83, 84]);
    expect(base!.rgba[128 * 4]).toBe(33);
    const image = await readTerrainLayerInput(pack, texture, "height");
    const chain = [image!, ...image!.authoredMips!];
    expect(chain.map(({ width }) => width)).toEqual(
      Array.from({ length: texture.surface!.mipLevels }, (_, i) => side >> i),
    );
    expect(chain.slice(-6).map(({ rgba }) => rgba[0])).toEqual([55, 64, 32, 16, 8, 4]);
    expect(
      await readTerrainLayerInput({ ...pack, eofAddress: raw.byteLength - 4 }, texture, "height"),
    ).toBeNull();
    expect(
      await readTerrainLayerInput(
        pack,
        { ...texture, surface: { ...texture.surface!, depth: 2 } },
        "height",
      ),
    ).toBeNull();
    expect(await readTerrainLayerInput(pack, { ...texture, tileMode: 2 }, "height")).toBeNull();
  }
});

test("first-person positions round-trip with heading, pitch, and optional vertical FOV", () => {
  const pose = {
    position: [-2053, 604.125, 2.2] as [number, number, number],
    heading: 58,
    pitch: -7.25,
  };
  expect(parseStreetDestination(formatStreetDestination(pose))).toEqual(pose);
  const down = { ...pose, pitch: -90 };
  expect(parseStreetDestination(formatStreetDestination(down))).toEqual(down);
  expect(
    parseStreetDestination(
      "X −2053.0 · Y 604.1 · Z 2.2 · 68 visible chunks\nHeading 058° NE\nPitch -7.25°",
    ),
  ).toEqual({ ...pose, position: [-2053, 604.1, 2.2] });
  expect(parseStreetDestination("-2053 604.1 2.2")?.heading).toBeUndefined();
  expect(parseStreetDestination("-2053, 604.1, 2.2, 58")?.pitch).toBeUndefined();
  expect(parseStreetDestination("-2053, 604.1, 2.2, 58, 91")).toBeNull();
  const zoomed = { ...pose, fov: 37.74 };
  expect(parseStreetDestination(formatStreetDestination(zoomed))).toEqual(zoomed);
  expect(
    parseStreetDestination(formatStreetDestination({ ...pose, fov: defaultStreetFov }))?.fov,
  ).toBeCloseTo(defaultStreetFov, 3);
  expect(parseStreetDestination("-2053, 604.1, 2.2, 58, -7.25, 10")).toBeNull();
});

test("walk placement picks the front surface and resolves the matching gameplay floor", () => {
  const triangle = (z: number) => [0, 0, z, 0, 4, 0, z, 0, 0, 4, z, 0];
  const vertices = new Float32Array([...triangle(0), ...triangle(2)]);
  const tags = new Uint8Array(vertices.buffer);
  for (let i = 0; i < 6; i++) tags[i * 16 + 15] = i < 3 ? 0 : 3;
  const bounds: Bounds = [0, 0, 0, 4, 4, 2];
  const chunk = { first: 0, count: 6, bounds };
  const scene = {
    parts: 2,
    vertices: vertices.buffer,
    indices: Uint32Array.of(0, 1, 2, 3, 4, 5),
    tiles: [{ ...chunk, chunks: [chunk] }],
  };
  expect(
    pickWalkSurface(scene, { origin: [0, 0, 4], direction: [0.5, 0.5, -1], minimum: 0 }),
  ).toEqual({ point: [1, 1, 2], walkable: true, water: false, structure: false });
  const lower = {
    ...scene,
    indices: Uint32Array.of(0, 1, 2),
    tiles: [{ ...chunk, count: 3, chunks: [{ ...chunk, count: 3 }] }],
  };
  expect(
    pickWalkSurface(lower, { origin: [1, 1, 4], direction: [0, 0, -1], minimum: 0 })?.water,
  ).toBe(true);
  const floor = (height: number): StreetChunk => ({
    kind: "terrain",
    id: String(height),
    origin: [10, 20, height],
    vertices: Float32Array.from(triangle(0)),
    indices: Uint32Array.of(0, 1, 2),
    bounds: [0, 0, 0, 4, 4, 0],
  });
  expect(walkFloor([floor(5), floor(12)], 11, 21, 5.4)).toBe(5);
  expect(walkFloor([floor(5), floor(12)], 11, 21)).toBe(12);
  expect(walkFloor([floor(5)], 8, 21)).toBeUndefined();
  expect(walkFloor([{ ...floor(12), visualOnly: true }, floor(5)], 11, 21)).toBe(5);
});

test("vegetation uses authored bounds and reads an instance crossing graphics pages", async () => {
  const system = new Uint8Array(0x340),
    data = view(system),
    at = 0x60,
    hash = 0x10203040;
  system.set([0x30, 0x44, 0x52, 0x50, 0x7a], 0x10);
  data.setBigUint64(0x38, 0x50000300n, true);
  data.setUint16(0x4c, 2, true);
  data.setUint32(0x300, 0x7c475b5d, true);
  data.setUint32(0x304, 416, true);
  data.setBigUint64(0x308, BigInt(0x50000000 + at), true);
  data.setUint32(0x310, 0xed86f522, true);
  data.setUint32(0x314, 16, true);
  data.setBigUint64(0x318, 0x60000002n, true);
  data.setUint32(at + 0x44, hash, true);
  data.setBigUint64(at + 0x178, 2n, true);
  data.setUint16(at + 0x180, 1, true);
  for (const [axis, lo, hi] of [
    [0, 64, 66],
    [1, 32, 34],
    [2, 2, 4],
  ]) {
    data.setFloat32(at + 0x80 + axis * 4, lo, true);
    data.setFloat32(at + 0x90 + axis * 4, hi, true);
  }
  data.setFloat32(at + 0xa0, 1, true);
  data.setFloat32(at + 0xa4, 1, true);
  data.setFloat32(at + 0xb8, 20, true);
  data.setFloat32(at + 0xbc, 40, true);
  const graphics = new Uint8Array(18);
  view(graphics).setUint16(2, 65535, true);
  graphics.set([128, 128], 8);
  graphics.set([92, 72, 48], 10);
  graphics[15] = 90; // Heading bin 18 after wrapping the packed byte.
  const compressed = zlibSync(system);
  const locator: VegetationLocator = {
    system: [0, compressed.length, system.length],
    graphics: [
      [compressed.length, 8, 8, 1],
      [compressed.length + 8, 10, 10, 1],
    ],
    grass: [64, 32, 66, 34],
  };
  const archive = new Archive("fixture", new Blob([compressed, graphics]));
  expect(nearbyVegetationSources([locator], [300, 300])).toEqual([]);
  const storage = await readVegetationSource(archive, locator);
  const source = {
    ...locator,
    batches: scanVegetation(storage.data, new Map([[hash, 0]])).batches,
  };
  expect(source.batches).toEqual([[0, at, 2, 1, 1, 20, 64, 32, 66, 34, 40, 20, undefined, [2, 4]]]);
  expect(scanVegetation(storage.data, new Map([[hash, 0]]), [at]).batches).toEqual([]);
  expect(vegetationCandidates([source], [300, 300])).toEqual([]);
  const [near] = vegetationCandidates([source], [62, 31]);
  expect(near.drawRadius).toBe(30);
  const mesh = await placeVegetation(
    {
      id: "fixture",
      kind: "foliage",
      packedVegetationTint: true,
      origin: [0, 0, 0],
      bounds: [0, 0, 0, 1, 1, 1],
      vertices: new Float32Array(),
      indices: new Uint32Array(),
    },
    { name: "fixture", hash, system: 1, streams: [] },
    near.batch,
    storage,
    "vegetation:test",
    near.drawRadius,
  );
  expect(mesh.origin).toEqual([64, 32, 0]);
  expect([...mesh.instances!.poses.slice(0, 3)]).toEqual([2, 0, 2]);
  const basis = mesh.instances!.poses.slice(3, 12);
  expect(basis[1]).toBeCloseTo(-1, 4);
  expect(basis[3]).toBeCloseTo(1, 4);
  expect(basis[2]).toBeCloseTo(1 / 255, 6);
  expect(basis[5]).toBeCloseTo(1 / 255, 6);
  expect(basis[6]).toBeCloseTo(-1 / 255, 6);
  expect(basis[7]).toBeCloseTo(1 / 255, 6);
  expect([...mesh.instances!.poses.slice(12)]).toEqual(
    [92 / 255, 72 / 255, 48 / 255, 2].map(Math.fround),
  );
  expect(mesh.instances!.tiles?.[0].count).toBe(1);
  expect(mesh.vegetationFadeStart).toBe(10);
  const layout = vegetationInstanceLayout(near.batch, storage.data, hash);
  const before = archive.bytesRead;
  const nativeStorage = readVegetationGraphics(archive, locator, new Map([[at, layout]]));
  const { data: instances, ...params } = await readVegetationBatch(near.batch, nativeStorage, hash);
  expect(params).toEqual(layout);
  expect(layout.packedRange).toBe(true);
  storage.data.setUint8(at + 0x150, 1);
  expect(vegetationInstanceLayout(near.batch, storage.data, hash).packedRange).toBeUndefined();
  expect(new Uint8Array(instances.buffer, instances.byteOffset, instances.byteLength)).toEqual(
    graphics.slice(2),
  );
  expect(archive.bytesRead - before).toBe(0);
  const missing = readVegetationGraphics(archive, locator, new Map());
  await expect(readVegetationBatch(near.batch, missing, hash)).rejects.toThrow(
    "Invalid vegetation batch",
  );
});

test("woody vegetation converts native basis columns to world rows before computing bounds", async () => {
  const at = 0x60,
    hash = 0x10203040;
  const record = new Uint8Array(64),
    data = view(record);
  const columns = [0, 2, 0, 4, -3, 0, 0, 8, 0, 0, 4, 12];
  columns.forEach((value, i) => data.setFloat32(i * 4, value, true));
  const source: VegetationLocator = { system: [0, 64, 64, 1], graphics: [[0, 64, 64, 1]] };
  const archive = new Archive("fixture", new Blob([record]));
  const batch: VegetationBatch = [0, at, 0, 1, 0, 30, 4, 8, 4, 8];
  const storage = readVegetationGraphics(
    archive,
    source,
    new Map([
      [
        at,
        {
          low: [4, 8, 12],
          high: [4, 8, 12],
          scaleMin: 1,
          scaleMax: 1,
          stride: 64,
        },
      ],
    ]),
  );
  const mesh = await placeVegetation(
    {
      id: "fixture",
      kind: "foliage",
      origin: [0, 0, 0],
      bounds: [0, 0, 0, 2, 1, 1],
      vertices: new Float32Array(),
      indices: new Uint32Array(),
    },
    { name: "fixture", hash, system: 1, streams: [] },
    batch,
    storage,
    "foliage",
    30,
  );
  expect([...mesh.instances!.poses.slice(0, 12)]).toEqual([4, 8, 12, 0, -3, 0, 2, 0, 0, 0, 0, 4]);
  expect(mesh.bounds).toEqual([1, 8, 12, 4, 12, 16]);
});

test("impostor extent extraction isolates the view data for transfer", () => {
  const { rowBytes, payloadOffsetBytes, views, viewBytes } = streetImposterExtentLayout;
  const archive = Uint8Array.from({ length: rowBytes * 2 }, (_, i) => (i * 73) & 255);
  const row = archive.subarray(rowBytes);
  const payload = readImposterExtentPayload(row)!;
  expect(payload).toEqual(row.subarray(payloadOffsetBytes));
  expect(payload.buffer.byteLength).toBe(views * viewBytes);
  expect(payload.buffer).not.toBe(archive.buffer);
  expect(readImposterExtentPayload(row.subarray(1))).toBeUndefined();
});

test("packed tree tags resolve authored keys and coverage matches only the same plant nearby", () => {
  const base = 0x40,
    stride = 0x68;
  const bytes = new Uint8Array(base + 4 * stride),
    data = view(bytes);
  data.setUint32(0, 0x5053494e);
  data.setUint32(8, 0xed26378b, true);
  data.setUint32(12, 16, true);
  data.setUint32(24, 0xe68c3ae7, true);
  data.setUint32(28, 4 * stride, true);
  data.setBigUint64(0x30, 2n, true);
  data.setUint16(0x38, 4, true);
  data.setUint16(0x3a, 4, true);
  for (const [i, tag, key] of [
    [0, 12, 1n],
    [1, 12, 1n],
    [2, 19, 2n],
    [3, 19, 3n],
  ] as const) {
    data.setUint32(base + i * stride + 0x38, tag, true);
    data.setBigUint64(base + i * stride + 0x10, key, true);
  }
  for (const offset of [base, base + stride]) {
    data.setFloat32(offset + 0x3c, 0.2, true);
    data.setFloat32(offset + 0x40, 0.75, true);
  }
  data.setUint32(base, 64, true);
  data.setUint8(base + 0x5d, 0x11);
  data.setUint32(base + stride, 68, true);
  data.setUint8(base + stride + 0x5d, 0x10);
  // The source model may have no atlas counterpart.
  const packedOnly = base + 2 * stride;
  data.setUint32(packedOnly, joaat("packed_only"), true);
  data.setUint8(packedOnly + 0x5d, 1);
  data.setBigUint64(packedOnly + 0x10, 0n, true);
  expect([...readImposterTreeRegistry(bytes).heightOnly]).toEqual([64, joaat("packed_only")]);
  data.setBigUint64(packedOnly + 0x10, 2n, true);
  expect([...readImposterTreeTags(bytes)]).toEqual([[12, 1n]]);
  expect([...readImposterTreeRegistry(bytes).coverage]).toEqual([[1n, [Math.fround(0.2), 0.75]]]);
  data.setFloat32(base + stride + 0x40, 0.5, true);
  expect(readImposterTreeRegistry(bytes).coverage.has(1n)).toBe(false);
  expect(() => readImposterTreeTags(bytes.subarray(0, -1))).toThrow();
  const cover = packedImpostorCoverage([
    { model: 1n, positions: new Float32Array([0.249, 20, 6, 130, 20, 6]), radius: 125 },
  ]);
  expect(cover(1n, 0.266, 20, 6, 0.035)).toBe(125);
  expect(cover(2n, 0.266, 20, 6, 0.035)).toBe(0);
  expect(cover(1n, 0.266, 20, 7, 0.035)).toBe(0);
  expect(cover(1n, 130, 20, 6, 0.035)).toBe(125);
});

test("packed canopy preserves the octahedral up axis and independent vertical scale", () => {
  const basis = packedImpostorBasis(118, 108, 9, 1.2490188935, 2);
  expect([basis[2], basis[5], basis[8]].map((value) => Number((value / 2).toFixed(5)))).toEqual([
    -0.09419, -0.19334, 0.9766,
  ]);
  expect(Math.hypot(basis[0], basis[3], basis[6])).toBeCloseTo(1.2490188935, 7);
  expect(Math.hypot(basis[2], basis[5], basis[8])).toBeCloseTo(2, 7);
  expect(packedImpostorBasis(118, 108, 81, 1.2490188935, 2)).toEqual(basis);
  expect(packedImpostorBasis(255, 255, 9, 1, 1)[8]).toBe(-1);
});

test("packed canopy rejects out-of-range placement pages before decoding them", () => {
  const batch: VegetationBatch = [
    0,
    0,
    0,
    1,
    1,
    500,
    164,
    -2,
    180,
    2,
    100,
    undefined,
    1n,
    [10, 14],
  ];
  expect(packedImpostorBatchInRange(batch, [0, 0, 10])).toBe(true);
  expect(packedImpostorBatchInRange(batch, [0, 0, 9])).toBe(false);
  expect(packedImpostorBatchInRange(batch, [-1, 0, 10])).toBe(false);
});

test("packed SLOD banks expose authored distance and projection by tag", () => {
  const header = 0x40,
    offset = 0x20,
    tag = 409,
    stride = 0x40,
    bankSize = 0x400 * stride;
  const bytes = new Uint8Array(header + offset + bankSize),
    data = view(bytes);
  data.setUint32(0, 0x5053494e);
  data.setUint32(8, 0x8b910459, true);
  data.setUint32(12, offset, true);
  data.setUint32(24, 0x488b4199, true);
  data.setUint32(28, bankSize, true);
  const row = header + offset + tag * stride;
  for (const [at, value] of [
    [0, -1],
    [4, 1.5],
    [8, 10],
    [0x10, 550],
    [0x14, 6099],
    [0x1c, 0.25],
    [0x20, 1],
  ])
    data.setFloat32(row + at, value, true);
  expect([...readPackedSlodModels(bytes)]).toEqual([
    [
      tag,
      {
        center: [-1, 1.5, 10],
        minimum: 550,
        maximum: 6099,
        projection: [0.25, 1],
      },
    ],
  ]);
  data.setFloat32(row + 0x1c, 0, true);
  expect(readPackedSlodModels(bytes).get(tag)).toEqual({
    center: [-1, 1.5, 10],
    minimum: 550,
    maximum: 6099,
  });
  expect(() => readPackedSlodModels(bytes.subarray(0, -1))).toThrow();
});

test("packed drawable fallback keeps the instance band and fits the replacement mesh", async () => {
  const at = 0x60,
    table = new DataView(new ArrayBuffer(0x210)),
    key = 1n,
    tag = 42;
  table.setBigUint64(at + 0x20, key, true);
  table.setBigUint64(0x38, 0x50000200n, true);
  table.setUint16(0x4c, 1, true);
  table.setUint32(0x200, 0xed86f522, true);
  table.setUint32(0x204, 16, true);
  table.setBigUint64(0x208, 0x60000000n, true);
  table.setBigUint64(at + 0x178, 1n, true);
  table.setUint16(at + 0x180, 1, true);
  for (const field of [0x80, 0x90]) table.setFloat32(at + field, 150, true);
  table.setFloat32(at + 0xa0, 1, true);
  table.setFloat32(at + 0xa4, 1, true);
  const pose = new DataView(new ArrayBuffer(16));
  pose.setUint8(6, 128);
  pose.setUint8(7, 128);
  pose.setUint16(14, tag, true);
  const packedView = (farPlane?: number) =>
    packedImpostorView(
      { eye: [0, 0, 0], yaw: 0, pitch: 0, aspect: 16 / 9, fov: 70, farPlane },
      new Map([[tag, key]]),
      new Map([[key, { textures: [1n, 2n, 3n], center: [0, 0, 0], radius: 1, axis: 0 }]]),
      new Map([
        [
          tag,
          {
            center: [0, 0, 0],
            minimum: 100,
            maximum: 11500,
            projection: [0.25, 1],
          },
        ],
      ]),
      () => 0,
    );
  const packed = packedView(),
    narrow = packedView(7000);
  const initial: VegetationBatch = [0, at, 0, 1, 1, 500, 150, 0, 150, 0, 500, undefined, key];
  packed.append(
    initial,
    await readVegetationBatch(
      initial,
      { data: table, pages: new Map(), instances: async () => pose },
      0,
    ),
  );
  const mesh = packed.mesh(
    tag,
    {
      id: "fixture",
      kind: "foliage",
      origin: [0, 0, 0],
      bounds: [-1, -2, 0, 5, 3, 8],
      vertices: new Float32Array(),
      indices: new Uint16Array(),
    },
    "fallback",
    true,
  );
  expect(mesh.instances?.poses.slice(12)).toEqual(new Float32Array([500, 0, 75, 11500]));
  expect(mesh.bounds[5]).toBeGreaterThan(7.9);
  expect(mesh.packedSlodProjection).toBeUndefined();
  expect(mesh.instances?.tiles?.[0].bounds).toEqual(mesh.bounds);
  for (const x of [7400, 10500, -7400, 12000]) {
    for (const field of [0x80, 0x90]) {
      table.setFloat32(at + field, x, true);
      table.setFloat32(at + field + 4, 1500, true);
    }
    const batch: VegetationBatch = [0, at, 0, 1, 1, 12000, x, 1500, x, 1500, 12000, undefined, key];
    const storage = { data: table, pages: new Map(), instances: async () => pose };
    const decoded = await readVegetationBatch(batch, storage, 0);
    packed.append(batch, decoded);
    narrow.append(batch, decoded);
  }
  const wide = packed.mesh(tag, mesh, "wide");
  expect(wide.instances?.poses).toHaveLength(4 * 16);
  expect(wide.instances?.ids).toBeUndefined();
  expect(wide.packedSlodProjection).toEqual([0.25, 1]);
  expect(wide.instances?.poses.slice(16, 18)).toEqual(new Float32Array([7400, 1500]));
  expect(wide.instances?.poses[28]).toBe(12000);
  const reserve = narrow.mesh(tag, mesh, "reserve");
  expect(reserve.instances?.poses).toEqual(wide.instances?.poses.slice(16));
  const camera = { eye: [0, 0, 0] as const, yaw: 0, pitch: 0, aspect: 16 / 9, fov: 70 };
  const tiles = reserve.instances?.tiles ?? [];
  expect(tiles.filter((tile) => streetFrustum(camera, 1, 7000)(tile.bounds, 12000))).toHaveLength(
    0,
  );
  expect(
    tiles.filter((tile) =>
      streetFrustum({ ...camera, yaw: Math.PI }, 1, 10000)(tile.bounds, 12000),
    ),
  ).toHaveLength(1);
  // Read-ahead begins at the padded lower limit on the CPU as well.
  for (const field of [0x80, 0x90]) {
    table.setFloat32(at + field, 20, true);
    table.setFloat32(at + field + 4, 0, true);
  }
  const reserved = packedView();
  const beforeBand: VegetationBatch = [0, at, 0, 1, 1, 500, 20, 0, 20, 0, 500, undefined, key];
  reserved.append(
    beforeBand,
    await readVegetationBatch(
      beforeBand,
      { data: table, pages: new Map(), instances: async () => pose },
      0,
    ),
  );
  expect(reserved.models()).toEqual([{ tag, key }]);
});

test("a packed plant batch stays installed while the next cell resolves its distant selection", () => {
  const source: VegetationLocator = { system: [0, 1, 1], graphics: [] };
  const grass: VegetationBatch = [0, 32, 0, 100, 1, 170, 100, 0, 110, 10, 200, 170, 1n];
  const tree: VegetationBatch = [0, 64, 0, 100, 0, 170, 100, 0, 110, 10, 200, 170, 2n];
  const local: VegetationBatch = [0, 96, 0, 100, 1, 170, 100, 0, 110, 10, 200];
  const near = (batch: VegetationBatch) => vegetationDrawId(source, batch, false, false);
  const far = (batch: VegetationBatch) => vegetationDrawId(source, batch, true, false);

  const initial: string[] = [];
  retainDistantVegetation(initial, [near(grass), near(tree), near(local)]);
  expect(initial).toEqual([far(grass)]);
  expect(near(grass)).toBe(far(grass));
  expect(vegetationFamily(near(grass))).toBe(vegetationBatchId(source, grass));

  const returning = [near(grass), near(tree)];
  retainDistantVegetation(returning, [
    far(grass),
    far(tree),
    vegetationDrawId(source, tree, true, true),
  ]);
  expect(returning).toEqual([near(grass), near(tree)]);
  expect(near(tree)).not.toBe(far(tree));
  expect(near(local)).not.toBe(far(local));
});

test("turns keep resident canopies in view without drawing their replacements twice", () => {
  const eye = [100, 80, 2] as const;
  const resident = (x: number, radius = 500) => ({
    radius,
    canopyBounds: [x, 78, 0, x + 10, 84, 30] as Bounds,
  });
  const coverage = new Map<string, { canopyBounds?: Bounds; radius: number }>([
    ["oak:atlas:far", resident(195)],
    ["ash:atlas:far", resident(160)],
    ["pine:atlas:far", resident(180)],
    ["west:atlas:far", resident(10)],
    ["expired:atlas:far", resident(150, 49)],
    ["remote:atlas:far", resident(500)],
    ["unloaded:atlas:far", resident(155)],
    ["grass:far", { radius: 300 }],
  ]);
  const known = [...coverage.keys()].filter((id) => !id.startsWith("unloaded"));
  const wanted = ["ash", "pine:far"];
  const view = streetFrustum({ eye, yaw: 0, pitch: 0, aspect: 1.5 });
  retainTurningCanopies(wanted, [...known, "missing:atlas:far"], coverage, eye, view);
  expect(wanted).toEqual(["ash", "pine:far", "oak:atlas:far"]);
  retainTurningCanopies(wanted, known, coverage, eye, view);
  expect(wanted).toHaveLength(3);
});

test("the turn reserve favors nearby canopy bounds regardless of the last view's order", () => {
  const limit = streetGeometryStreaming.turnCanopyBatches;
  const keys = Array.from({ length: limit + 4 }, (_, i) => `tree${i}:atlas:far`);
  const coverage = new Map(
    keys.map((id, i) => [id, { radius: 250, canopyBounds: [i, 0, 0, i + 1, 1, 10] as Bounds }]),
  );
  const wanted: string[] = [];
  retainTurningCanopies(wanted, [keys[0], ...[...keys].reverse()], coverage, [0, 0, 0], () => true);
  expect(wanted).toEqual(keys.slice(0, limit));
});

test("nearby canopy requests respect visibility, existing placements and the turn budget", () => {
  const limit = streetGeometryStreaming.turnCanopyRequests;
  const tree = {
    name: "tree",
    hash: 1,
    system: 1,
    streams: [],
    bounds: [-1, -1, 0, 1, 1, 6] as Bounds,
  };
  const stand = (x: number, count = 1, radius = 600): VegetationBatch => [
    0,
    x,
    0,
    count,
    0,
    radius,
    x,
    0,
    x + 1,
    1,
    radius,
    radius,
    1n,
    [2, 4],
  ];
  const onscreen = [stand(400), stand(410)];
  const nearby = Array.from({ length: limit + 3 }, (_, i) => stand(40 + i, 16));
  const source: VegetationSource = {
    system: [0, 1, 1],
    graphics: [],
    batches: [stand(310, 10000), stand(35, 200, 5), ...nearby, ...onscreen],
  };
  const occupied = new Set([vegetationBatchId(source, nearby[0])]);
  const select = (approaching?: (s: VegetationSource, b: Bounds) => boolean) =>
    visibleNativeCanopyCandidates(
      [source],
      [0, 0],
      [tree],
      (b) => b[0] > 350,
      occupied,
      approaching,
    ).map((row) => row.batch);
  expect(select()).toEqual(onscreen);
  expect(select(() => false)).toEqual(onscreen);
  expect(select((s, b) => s === source && b[0] >= 0)).toEqual([
    ...onscreen,
    ...nearby.slice(1, limit + 1),
  ]);
});

test("native packed grass and shrubs use authored bounds and bypass the near grass budget", () => {
  const source: VegetationSource = {
    system: [0, 1, 1],
    graphics: [],
    batches: [
      [0, 32, 0, 100, 1, 170, 100, 0, 110, 10, 200, 170, 1n, [68, 71]],
      [1, 64, 0, 100, 1, 170, 100, 0, 110, 10, 200, 170, 2n, [68, 71]],
      [0, 96, 0, 100, 1, 70, 100, 0, 110, 10, 80, 70, 1n, [68, 71]],
      [1, 128, 0, 100, 1, 170, 100, 0, 110, 10, 200, 170, undefined, [68, 71]],
    ],
  };
  const shrub = {
    name: "veg_bush_example",
    hash: 1,
    system: 1,
    streams: [],
    bounds: [-1, -1, 0, 1, 1, 2] as const,
  };
  const models = [
    { ...shrub, bounds: [...shrub.bounds] as Bounds },
    { ...shrub, name: "veg_grass_example", bounds: [...shrub.bounds] as Bounds },
  ];
  const select = (occupied = new Set<string>()) =>
    nativePackedPlantCandidates([source], [0, 0], models, (bounds) => bounds[2] >= 66, occupied);
  expect(select().map((row) => [row.batch[1], row.drawRadius])).toEqual([
    [32, 200],
    [64, 200],
  ]);
  expect(
    select(new Set([vegetationBatchId(source, source.batches[0])])).map((row) => row.batch[1]),
  ).toEqual([64]);
  const stand: VegetationSource = {
    ...source,
    batches: Array.from({ length: 24 }, (_, i) => [
      1,
      32 * i,
      0,
      512,
      1,
      170,
      100,
      0,
      110,
      10,
      200,
      170,
      2n,
      [68, 71],
    ]),
  };
  expect(vegetationCandidates([stand], [0, 0])).toHaveLength(24);
});

test("keyed woody batches use the truncated authored start and 20 m outer fade", () => {
  const source: VegetationSource = {
    system: [0, 1, 1],
    graphics: [],
    batches: [
      [0, 32, 0, 8, 0, 520, 390, 0, 405, 10, 500.75, undefined, 1n, [0, 10]],
      [0, 64, 0, 8, 0, 520, 390, 0, 405, 10, 500, undefined, undefined, [0, 10]],
    ],
  };
  expect(
    vegetationCandidates([source], [0, 0]).map((row) => [row.batch[1], row.drawRadius]),
  ).toEqual([[32, 520]]);
  const stand: VegetationSource = {
    ...source,
    batches: Array.from({ length: 36 }, (_, index) => {
      const batch: VegetationBatch = [...source.batches[0]];
      batch[1] = 32 * (index + 1);
      return batch;
    }),
  };
  expect(vegetationCandidates([stand], [0, 0])).toHaveLength(36);
});

test("packed height-only models preserve the rotated footprint and scale their own range", async () => {
  const layout = { low: [0, 0, 3], high: [8, 8, 7], scaleMin: 1, scaleMax: 1.5, stride: 16 };
  const pose = new DataView(new ArrayBuffer(layout.stride));
  pose.setUint8(6, 176);
  pose.setUint8(7, 105);
  pose.setUint8(11, 255);
  pose.setUint8(13, 33);
  const place = (heightOnly: boolean, packedRange?: true, radius = 175) =>
    placeVegetation(
      {
        id: "example",
        kind: "foliage",
        origin: [0, 0, 0],
        bounds: [-1, -1, 0, 1, 1, 1],
        vertices: new Float32Array(),
        indices: new Uint32Array(),
        plantLevels: [
          { firstSpan: 0, endMeters: 10 },
          { firstSpan: 1, endMeters: 62 },
        ],
      },
      { name: "example", hash: 0, system: 1, streams: [] },
      [0, 0, 0, 1, 1, 165, 0, 0, 8, 8, 175, 165, 1n],
      {
        instanceLayouts: new Map([[0, { ...layout, packedRange }]]),
        pages: new Map(),
        instances: async () => pose,
      },
      "example",
      radius,
      undefined,
      true,
      heightOnly,
    );
  const widths = (p: Float32Array) => [3, 4, 5].map((i) => Math.hypot(p[i], p[i + 3], p[i + 6]));
  const fixed = await place(true, true);
  const uniform = await place(false);
  widths(fixed.instances!.poses).forEach((v, i) => expect(v).toBeCloseTo(i === 2 ? 1.5 : 1, 6));
  widths(uniform.instances!.poses).forEach((v) => expect(v).toBeCloseTo(1.5, 6));
  expect([fixed.vegetationFadeStart, fixed.vegetation]).toEqual([132, 140]);
  expect([uniform.vegetationFadeStart, uniform.vegetation]).toEqual([165, 175]);
  const capped = await place(true, true, 90);
  expect([capped.vegetationFadeStart, capped.vegetation]).toEqual([82, 90]);
});

test("packed fade uses the source ordinal and world pivot before sorting into tiles", async () => {
  const layout = { low: [100, -3, 0], high: [160, 4, 1], scaleMin: 1, scaleMax: 1, stride: 16 };
  const data = new DataView(new ArrayBuffer(layout.stride * 3));
  data.setUint16(layout.stride, 0xffff, true);
  for (let i = 0; i < 3; i++) {
    const at = i * layout.stride;
    data.setUint8(at + 6, 128);
    data.setUint8(at + 7, 128);
    data.setUint8(at + 8, 51 + i);
  }
  const place = (tiered: boolean) =>
    placeVegetation(
      {
        id: "grass",
        kind: "foliage",
        origin: [0, 0, 0],
        bounds: [-1, -1, 0, 1, 1, 1],
        vertices: new Float32Array(),
        indices: new Uint32Array(),
        packedVegetationTint: true,
        plantLevels: tiered
          ? [
              { firstSpan: 0, endMeters: 10 },
              { firstSpan: 1, endMeters: 20 },
            ]
          : undefined,
      },
      { name: "grass", hash: 0, system: 1, streams: [] },
      [0, 0, 0, 3, 1, 60, 100, -3, 160, 4, 80, 60, 1n],
      { instanceLayouts: new Map([[0, layout]]), pages: new Map(), instances: async () => data },
      "grass",
      80,
    );
  const tiered = await place(true);
  expect(tiered.packedPlantFade).toBe(true);
  const { ids, poses } = tiered.instances!;
  expect(ids).toEqual(["grass:0", "grass:2", "grass:1"]);
  expect(poses[15]).toBeCloseTo(0.597388, 6);
  expect(poses[31]).toBeCloseTo(1.1131, 6);
  expect(poses[47]).toBeCloseTo(0.955909, 6);
  const single = await place(false);
  expect(single.packedPlantFade).toBeUndefined();
  for (const i of [0, 16, 32]) {
    expect(poses.subarray(i, i + 15)).toEqual(single.instances!.poses.subarray(i, i + 15));
    expect(single.instances!.poses[i + 15]).toBe(nativePackedTintInstanceTag);
  }
});

test("the pre-read grass envelope contains the placed model at maximum scale and tilt", async () => {
  const local: Parameters<typeof packedGrassPlacementBounds>[1] = [-2, -0.5, -1, 1, 2, 4];
  const layout = { low: [80, -32, 3], high: [90, -20, 7], scaleMin: 1, scaleMax: 5, stride: 16 };
  const poses = new DataView(new ArrayBuffer(4 * layout.stride));
  for (const [i, heading] of [0, 18, 36, 54].entries()) {
    const at = i * layout.stride;
    for (const axis of [0, 2, 4]) poses.setUint16(at + axis, i % 2 ? 0xffff : 0, true);
    poses.setUint8(at + 6, i % 2 ? 255 : 0);
    poses.setUint8(at + 7, i < 2 ? 255 : 0);
    poses.setUint8(at + 11, 255);
    poses.setUint8(at + 13, heading);
  }
  const mesh = await placeVegetation(
    {
      id: "fixture",
      kind: "foliage",
      origin: [0, 0, 0],
      bounds: local,
      vertices: new Float32Array(),
      indices: new Uint32Array(),
    },
    { name: "fixture", hash: 0, system: 1, streams: [] },
    [0, 0, 0, 4, 1, 30, 80, -32, 90, -20],
    { instanceLayouts: new Map([[0, layout]]), pages: new Map(), instances: async () => poses },
    "vegetation:test",
    30,
  );
  const envelope = packedGrassPlacementBounds(layout, local)!;
  expect(mesh.instances?.ids).toHaveLength(4);
  for (let axis = 0; axis < 3; axis++) {
    expect(envelope[axis]).toBeLessThanOrEqual(mesh.bounds[axis] + mesh.origin[axis]);
    expect(envelope[axis + 3]).toBeGreaterThanOrEqual(mesh.bounds[axis + 3] + mesh.origin[axis]);
  }
  expect(packedGrassPlacementBounds(layout, [0, 0, 0, Infinity, 1, 1])).toBeUndefined();
});

test("keyed woody batches preserve valid pivots outside the geometry box", async () => {
  const data = new DataView(new ArrayBuffer(0x210)),
    at = 0x50,
    key = 0x1234n;
  data.setBigUint64(0x38, 0x50000200n, true);
  data.setUint16(0x4c, 1, true);
  data.setUint32(0x200, 0xea6b3a96, true);
  data.setUint32(0x204, 128, true);
  data.setBigUint64(0x208, 0x60000000n, true);
  data.setBigUint64(at + 0x20, key, true);
  data.setBigUint64(at + 0x90, 1n, true);
  data.setUint16(at + 0x98, 2, true);
  data.setFloat32(at + 0xa8, 1, true);
  for (const axis of [0, 4, 8]) data.setFloat32(at + 0xb0 + axis, 2, true);
  const transforms = new DataView(new ArrayBuffer(128));
  for (const offset of [0, 64]) {
    for (const axis of [0, 20, 40]) transforms.setFloat32(offset + axis, 1, true);
    transforms.setFloat32(offset + 44, offset ? Infinity : 0.95, true);
  }
  const mesh = await placeVegetation(
    {
      id: "fixture",
      kind: "foliage",
      origin: [0, 0, 0],
      bounds: [0, 0, 0.05, 1, 1, 1],
      vertices: new Float32Array(),
      indices: new Uint32Array(),
    },
    { name: "fixture", hash: 0, system: 1, streams: [] },
    [0, at, 0, 2, 0, 300, 0, 0, 2, 2, 300, undefined, key, [1, 2]],
    { data, pages: new Map(), instances: async () => transforms },
    "vegetation:test",
    300,
    2,
  );
  expect(mesh.instances?.ids).toEqual(["vegetation:test:0"]);
  expect(mesh.instances?.poses[2]).toBeCloseTo(0.95);
  expect(mesh.vegetationFadeStart).toBe(280);
  expect(mesh.vegetationLinearFade).toBe(true);
});

test("placement LOD links preserve authored slots across mixed reference classes", () => {
  const data = new DataView(new ArrayBuffer(0x600)),
    word = (at: number, n: number) => data.setUint32(at, n, true);
  const half = (at: number, n: number) => data.setUint16(at, n, true),
    ref = (at: number, n: bigint) => data.setBigUint64(at, n, true);
  const ptr = (at: number, n: number) => word(at, 0x50000000 + n);
  word(0x10, 0x50524430);
  data.setUint8(0x14, 0x7a);
  word(0x20, 1);
  ptr(0x28, 0x50);
  ptr(0x38, 0x90);
  half(0x48, 2);
  half(0x4c, 4);
  const mapType = 0xd3593fa6,
    entityType = 0xce501483;
  const schema = (at: number, type: number, size: number, start: number, members: number[][]) => {
    word(at, type);
    ptr(at + 0x10, start);
    word(at + 0x18, size);
    half(at + 0x1e, members.length);
    for (const [i, [hash, offset, kind]] of members.entries()) {
      word(start + 16 * i, hash);
      word(start + 16 * i + 4, offset);
      data.setUint8(start + 16 * i + 8, kind);
    }
  };
  schema(0x50, mapType, 0xc0, 0x500, [
    [0xe6e17f14, 8, 0x4a],
    [0xccab9307, 0x40, 0x52],
    [0x75d16adf, 0x58, 0x52],
    [0xdd22821f, 0x90, 0x33],
    [0xa22ea335, 0xa0, 0x33],
  ]);
  schema(0x70, entityType, 0x90, 0x400, [
    [0xa023a02c, 0x44, 0x4a],
    [0x01166164, 0x38, 0x49],
    [0x77dd4010, 0x10, 0x49],
    [0x9ca32637, 0x54, 0x21],
    [0x10fb7c42, 0x58, 0x21],
    [0xd89231bd, 0x5c, 0x12],
    [0xe74c3c23, 0x5e, 0x12],
    [0x84799847, 0x7f, 0x10],
    [0x6c8f1715, 0x7e, 0x60],
    [0xa687ac89, 0x68, 0x15],
    [0x3c852527, 0x70, 0x15],
    [0x0dc5f270, 0x80, 0x11],
    [0x540ca436, 0x81, 0x11],
  ]);
  for (const [i, [type, size, at]] of [
    [mapType, 0xc0, 0x180],
    [entityType, 0x120, 0x260],
    [7, 32, 0x380],
    [0x4a, 8, 0x3c0],
  ].entries()) {
    word(0x90 + 16 * i, type);
    word(0x94 + 16 * i, size);
    ptr(0x98 + 16 * i, at);
  }
  word(0x188, 11);
  ref(0x1c0, 3n);
  half(0x1c8, 3);
  half(0x1ca, 4);
  ref(0x1d8, 4n);
  half(0x1e0, 2);
  half(0x1e2, 2);
  for (let axis = 0; axis < 3; axis++) {
    data.setFloat32(0x210 + 4 * axis, -12 + axis, true);
    data.setFloat32(0x220 + 4 * axis, 4 + axis, true);
  }
  expect(placementLayout(data, undefined, false).streamingBounds).toEqual([-12, -11, -10, 4, 5, 6]);
  data.setFloat32(0x220, -20, true);
  expect(placementLayout(data, undefined, false).streamingBounds).toBeUndefined();
  ref(0x380, 2n);
  ref(0x388, 1n);
  ref(0x390, (0x90n << 20n) | 2n);
  word(0x3c0, 22);
  word(0x3c4, 33);
  half(0x260 + 0x5c, 5);
  half(0x260 + 0x5e, 65535);
  data.setInt8(0x260 + 0x7f, 1);
  half(0x2f0 + 0x5c, 6);
  half(0x2f0 + 0x5e, 65535);
  data.setInt8(0x2f0 + 0x7f, 0);
  data.setFloat32(0x260 + 0x60, -1, true);
  data.setFloat32(0x2f0 + 0x60, 339, true);
  data.setUint8(0x2f0 + 0x7e, 1);
  word(0x2f0 + 0x68, 2);
  for (const row of [0x260, 0x2f0]) {
    data.setFloat32(row + 0x1c, 1, true);
    data.setFloat32(row + 0x54, 1, true);
    data.setFloat32(row + 0x58, 1, true);
  }
  word(0x2f0 + 0x70, 0xfeed0090);
  data.setUint8(0x2f0 + 0x80, 129);
  data.setUint8(0x2f0 + 0x81, 255);
  expect(
    decodeIndexedPlacements(data, [[0, 0x600, 0x600]]).map(({ placement }) => [
      placement.tintSelector,
      placement.propLayerControl,
      placement.propDirtControl,
    ]),
  ).toEqual([
    [0, 0, 0],
    [16, 129, 255],
  ]);
  expect([...placementLayout(data).links.values()]).toEqual([
    { map: 11, ordinal: 0, parent: [33, 5] },
    { map: 11, ordinal: 2, parent: [22, 6] },
  ]);
  expect([...placementLayout(data).lodLinks.values()]).toEqual([
    { map: 11, ordinal: 0, parent: [33, 5], level: 0, children: 0 },
    { map: 11, ordinal: 2, parent: [22, 6], level: 1, children: 2, distance: 339 },
  ]);
  half(0x260 + 0x5e, 1);
  expect([...placementLayout(data).lodLinks.keys()]).toEqual([0x2f0 + 0x44]);
  half(0x260 + 0x5e, 65535);
  ref(0x398, 2n);
  half(0x1c8, 4);
  expect([...placementLayout(data).links.values()]).toEqual([
    { map: 11, ordinal: 2, parent: [22, 6] },
  ]);
});

test("vegetation locators preserve large offsets and signed footprints without a batch catalog", () => {
  const start = 0x18000b010;
  const locator: VegetationLocator = {
    system: [start, 500, 1920],
    graphics: [[start + 512, 64, 64, 1]],
    grass: [-2321, 761, -2290, 780],
    excluded: [96],
  };
  expect(decodeVegetationLocators(encodeVegetationLocators([locator]))).toEqual([locator]);
});
