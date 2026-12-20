import { test, expect } from "bun:test";
import { gzipSync, zlibSync } from "fflate";
import { Archive, identify } from "../src/archives/archive.disk";
import { inflate, view } from "../src/archives/archive";
import { blockOffset, type Texture } from "../src/textures/texture";
import { StreetMaterialLoader } from "../src/explore/materials/street-material-loader";
import type { StreetAssetCache } from "../src/explore/assets/street-asset-cache.idb";
import type { StreetBlockTexture } from "../src/explore/terrain/street-terrain-material";
import { accept } from "../src/viewer/inputs";
import {
  packCanopyShadowMips,
  reconstructNativeCanopy,
} from "../src/explore/foliage/street-canopy-atlas";
import { readDrawables, type Atlas } from "../src/map/recover";
import { parseEdits, serialize } from "../src/map/edits";
import { describe, score } from "../src/map/matching";
import { StreetWorld } from "../src/explore/world/street-world";
import {
  closeMaterialPrefix,
  compressedMaterialFormats,
} from "../src/explore/streaming/street-capacity";
import {
  keepStreetStructureAcrossPartialRegion,
  residentStreetStructure,
} from "../src/explore/streaming/street-scene.worker";
import { skylineRadius } from "../src/explore/world/street-grid";
import { loadStreetRegion, type StreetChunk } from "../src/explore/assets/street-mesh";
import {
  broadleafCanopyCandidates,
  distantCanopyAtlasCandidates,
  distantCanopyCandidates,
  matchPlacedCanopyOrdinals,
  sameVegetationAffinesByOrdinal,
  uncoveredVegetationRanges,
  vegetationBatchId,
  type VegetationSource,
} from "../src/explore/foliage/street-vegetation";
import { indexBundleMagic, type IndexManifest } from "../src/explore/index/street-index-bundle";
import {
  StreetIndexBundle,
  streetArchiveFingerprint,
} from "../src/explore/index/street-index-bundle.disk";
import { streetAsset, type IndexedPlacement } from "../src/explore/index/street-index-placement";
import {
  authoredLodParent,
  bridgeDeckProxy,
  streetLodInRange,
  clonedPrefabName,
  roadBridgeDrawable,
  sameStreetLodPlacement,
  singleStreetLodReplacement,
  sameStreetPropBatch,
  streetLodVariant,
  streetPropLodVariant,
} from "../src/explore/world/street-lod";
import { readStreetEnvironment } from "../src/explore/environment/street-environment";
import {
  loadStreetWaterOptics,
  readWaterOpticsGrid,
} from "../src/explore/water/street-water-optics";
import { inferWaterTileOrder } from "../src/explore/water/street-water-tiles";
import { streetLighting, streetProjectionFarPlane } from "../src/explore/lighting/street-lighting";
import { StreetShadows, streetShadowCenter } from "../src/explore/lighting/street-shadows";
import type { Bounds } from "../src/map/native-spatial";

test("canopy shadow mips retain only the right-half depth and coverage bytes", () => {
  const rgba = new Uint8ClampedArray([
    201, 202, 203, 204, 211, 212, 213, 214, 1, 2, 3, 4, 5, 6, 7, 8, 221, 222, 223, 224, 231, 232,
    233, 234, 9, 10, 11, 12, 13, 14, 15, 16,
  ]);
  const image = {
    width: 4,
    height: 2,
    rgba,
    authoredMips: [
      { width: 2, height: 1, rgba: new Uint8ClampedArray([250, 251, 252, 253, 17, 18, 19, 20]) },
    ],
  };
  expect(packCanopyShadowMips(image)).toEqual([
    { width: 2, height: 2, channels: new Uint8Array([1, 2, 5, 6, 9, 10, 13, 14]) },
    { width: 1, height: 1, channels: new Uint8Array([17, 18]) },
  ]);
  expect(packCanopyShadowMips({ ...image, authoredMips: [] })).toHaveLength(1);
  expect(packCanopyShadowMips({ ...image, width: 3 })).toBeUndefined();
});
test("native canopy coverage and chroma use their own atlas resolutions", () => {
  const base = { width: 16, height: 16, rgba: new Uint8ClampedArray(16 * 16 * 4) };
  const chroma = { width: 8, height: 8, rgba: new Uint8ClampedArray(8 * 8 * 4).fill(255) };
  base.rgba.set([123, 243, 41, 255], 0);
  base.rgba.set([123, 255, 41, 255], 4);
  chroma.rgba.set([123, 132, 32, 13], 0);
  const atlas = reconstructNativeCanopy(base, chroma);
  expect(atlas?.width).toBe(32);
  expect(atlas?.alphaCutout).toBe(true);
  expect(Array.from(atlas?.rgba.subarray(0, 12) ?? [])).toEqual([
    44, 38, 31, 243, 47, 40, 32, 255, 0, 0, 0, 0,
  ]);
  expect(Array.from(atlas?.rgba.subarray(64, 72) ?? [])).toEqual([123, 243, 0, 0, 123, 255, 0, 0]);
});

test("native canopy depth packets preserve color and mask normal data by authored coverage", () => {
  const base = { width: 16, height: 16, rgba: new Uint8ClampedArray(16 * 16 * 4) };
  const chroma = { width: 8, height: 8, rgba: new Uint8ClampedArray(8 * 8 * 4).fill(128) };
  const normal = { width: 8, height: 8, rgba: new Uint8ClampedArray(8 * 8 * 4) };
  base.rgba.set([120, 255, 70, 255, 80, 128, 60, 255, 40, 0, 30, 255]);
  normal.rgba.set([255, 127, 127, 255, 128, 128, 255, 255]);
  const unlit = reconstructNativeCanopy(base, chroma)!;
  const lit = reconstructNativeCanopy(base, chroma, normal)!;
  expect(lit.rgba.slice(0, 64)).toEqual(unlit.rgba.slice(0, 64));
  expect(Array.from(lit.rgba.slice(64, 76))).toEqual([
    120, 255, 240, 127, 80, 128, 120, 64, 40, 0, 0, 0,
  ]);
});

test("a superseded native terrain lookup does not fetch packaged terrain", async () => {
  let active = true,
    profileRequests = 0;
  const fetch = globalThis.fetch;
  globalThis.fetch = Object.assign(
    async () => {
      profileRequests++;
      return new Response(null, { status: 404 });
    },
    { preconnect: fetch.preconnect },
  );
  try {
    const result = await loadStreetRegion(
      new Archive("levels.rpf", new Blob()),
      [0, 0],
      [],
      false,
      undefined,
      () => active,
      undefined,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      async () => {
        await Promise.resolve();
        active = false;
        return [];
      },
    );
    expect(result.wanted).toEqual([]);
    expect(profileRequests).toBe(0);
  } finally {
    globalThis.fetch = fetch;
  }
});

test("a superseded region does not publish a structure returned by an in-flight cache read", async () => {
  let active = true;
  let cacheReads = 0;
  const delivered: StreetChunk[] = [];
  const cached: StreetChunk = {
    id: "test-structure",
    kind: "structure",
    origin: [0, 0, 0],
    bounds: [10, 0, 0, 11, 1, 1],
    vertices: new Float32Array(),
    indices: new Uint16Array(),
  };
  const cache = {
    async get(_kind: string, key: string) {
      if (!key.startsWith("object-")) return;
      cacheReads++;
      await Promise.resolve();
      active = false;
      return cached;
    },
  } as Pick<StreetAssetCache, "get"> as StreetAssetCache;
  const result = await loadStreetRegion(
    new Archive("levels.rpf", new Blob()),
    [0, 0],
    [],
    false,
    (meshes) => delivered.push(...meshes),
    () => active,
    async () => [
      {
        name: cached.id,
        center: [10, 0],
        instance: [0],
        streams: [[0, 1]],
        system: 1,
        at: 0,
        hash: 0,
        indexed: true,
      },
    ],
    false,
    undefined,
    undefined,
    undefined,
    cache,
    undefined,
    undefined,
    async () => [],
  );
  expect(cacheReads).toBe(1);
  expect(delivered).toEqual([]);
  expect(result.meshes).toEqual([]);
});

test("a ready scene batch publishes while the next cache lookup is still blocked", async () => {
  const assets = Array.from({ length: 7 }, (_, index) => {
    const id = `ready-structure-${index}`;
    return {
      id,
      name: id,
      center: [index + 10, 0] as [number, number],
      instance: [index],
      streams: [[index, 1]],
      system: 1,
      at: 0,
      hash: index,
      indexed: true as const,
    };
  });
  const chunks = assets.map(({ id }, index): StreetChunk => ({
    id,
    kind: "structure",
    origin: [0, 0, 0],
    bounds: [index + 10, 0, 0, index + 11, 1, 1],
    vertices: new Float32Array(),
    indices: new Uint16Array(),
  }));
  const blocked = Promise.withResolvers<StreetChunk>();
  const published = Promise.withResolvers<void>();
  const delivered: string[] = [];
  const cache = {
    async get(_kind: string, key: string) {
      const index = assets.findIndex(({ id }) => key.includes(`:${id}:`));
      return index === 6 ? blocked.promise : chunks[index];
    },
  } as Pick<StreetAssetCache, "get"> as StreetAssetCache;
  const result = loadStreetRegion(
    new Archive("levels.rpf", new Blob()),
    [0, 0],
    [],
    false,
    (batch) => {
      delivered.push(...batch.map(({ id }) => id));
      if (delivered.includes(chunks[5].id)) published.resolve();
    },
    () => true,
    async () => assets,
    false,
    undefined,
    undefined,
    undefined,
    cache,
    undefined,
    undefined,
    async () => [],
  );
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      published.promise,
      new Promise<never>((_, reject) => {
        watchdog = setTimeout(() => reject(new Error("Ready geometry did not publish")), 1000);
      }),
    ]);
    expect(delivered).toEqual(chunks.slice(0, 6).map(({ id }) => id));
  } finally {
    clearTimeout(watchdog);
    blocked.resolve(chunks[6]);
    await result;
  }
  const settled = await result;
  expect([...delivered, ...settled.meshes.map(({ id }) => id)]).toEqual(chunks.map(({ id }) => id));
});

test("folder import retains the optional native impostor texture pack", () => {
  const atlas = new File(["RDS5"], "Octa_Imposters.ttpf");
  const files: Record<string, File> = {};
  accept([atlas, new File([], "unrelated.ttpf")], files);
  expect(files).toEqual({ "data/ttdb/props/octa_imposters.ttpf": atlas });
});

test("folder import retains vehicle material packs referenced by placed wrecks", () => {
  const main = new File(["RDS5"], "ttdb_vehicles.ttpf");
  const loose = new File(["RDS5"], "ttdb_vehicles_loose_0_1.ttpf");
  const files: Record<string, File> = {};
  accept([main, loose], files);
  expect(files["data/ttdb/vehicles/ttdb_vehicles.ttpf"]).toBe(main);
  expect(files["data/ttdb/vehicles/ttdb_vehicles_loose_0_1.ttpf"]).toBe(loose);
});

test("water optics uses the authored grid center and pairs independently named BC6H resources", async () => {
  const origin = '<origin x="-5120.0" y="7680.0" z="0.0"/>';
  const xml = (
    system: string,
    name: string,
  ) => `<GridAtlasInfo><clientSystemName>${system}</clientSystemName>
    <useGlobalFallback value="true"/><globalFallbackTextureName>${name}</globalFallbackTextureName>
    ${origin}<width value="512"/><height value="512"/></GridAtlasInfo>`;
  const scattering = readWaterOpticsGrid(xml("waterfogatlas", "scatter_example"))!;
  const extinction = readWaterOpticsGrid(xml("waterfogatlas2", "extinction_example"))!;
  expect(scattering.bounds).toEqual([-5376, 7936, 512, 512]);
  expect(readWaterOpticsGrid(xml("shorewaves", "scatter_example"))).toBeUndefined();
  const texture = (name: string, format: number) => {
    const bytes = new Uint8Array(256),
      data = view(bytes),
      at = 0x40;
    data.setUint32(0x30, 0x500000c0, true);
    data.setUint16(0x38, 1, true);
    data.setUint32(0xc0, 0x50000000 + at, true);
    data.setUint32(at + 8, 256, true);
    data.setUint32(at + 0x18, 0x60000000, true);
    data.setUint32(at + 0x30, 0x50000098, true);
    data.setUint16(at + 0x38, 64, true);
    data.setUint16(at + 0x3a, 64, true);
    data.setUint16(at + 0x3c, 1, true);
    data.setUint8(at + 0x3e, 1);
    data.setUint8(at + 0x3f, format);
    data.setUint8(at + 0x40, 5);
    bytes.set(new TextEncoder().encode(name), 0xa0);
    return bytes;
  };
  const graphics = Uint8Array.from({ length: 4096 }, (_, i) => Math.floor(i / 16));
  const read = async (name: string) => ({ metadata: texture(name, 95), graphics });
  const optics = await loadStreetWaterOptics(read, [extinction, scattering]);
  expect(optics?.bounds).toEqual(scattering.bounds);
  expect(optics?.extinction.bytes[(7 * 16 + 13) * 16]).toEqual(blockOffset(13, 7, 16, 16) / 16);
  expect(optics?.scattering.bytes.length).toBe(4096);
  const wrongFormat = async (name: string) => ({
    metadata: texture(name, name === scattering.name ? 71 : 95),
    graphics,
  });
  expect(await loadStreetWaterOptics(wrongFormat, [scattering, extinction])).toBeUndefined();
});

test("prop LOD batches must cover the same transforms before replacing one another", () => {
  const first = [101, 98, 8, 0, 0, 0, 1, 1, 1],
    second = [151, 128, 8, 0, 0, 0.6, 0.8, 1, 1];
  const coarse = new Float32Array([...first, ...second]);
  expect(streetPropLodVariant("prefab_ferry_hd")).toEqual({ name: "prefab_ferry", rank: 0 });
  expect(streetPropLodVariant("prefab_ferry_lod")).toEqual({ name: "prefab_ferry", rank: 1 });
  expect(sameStreetPropBatch(coarse, new Float32Array([...second, ...first]))).toBe(true);
  expect(sameStreetPropBatch(coarse, new Float32Array([...first, ...first]))).toBe(false);
  expect(
    sameStreetPropBatch(coarse, new Float32Array([...first, ...second.slice(0, -1), 1.1])),
  ).toBe(false);
});

test("water tiles need corroborated spatial anchors before filling consecutive archive runs", () => {
  const resources = Array.from({ length: 20 }, (_, i) => ({
    metadata: 4096 * (i + 1),
    offset: 4096 * (i + 1) + 128,
  }));
  const primary = [0, 2, 4, 6, 8, 10, 13].map((ordinal) => ({ ordinal, cell: ordinal + 12 }));
  const secondary = [15, 16, 18].map((ordinal) => ({ ordinal, cell: ordinal - 12 }));
  const offsets = inferWaterTileOrder(resources, 27, [...primary, ...secondary]);
  expect(offsets?.[11]).toBe(0);
  expect(offsets?.[12]).toBe(resources[0].offset);
  expect(offsets?.[26]).toBe(resources[14].offset);
  expect(offsets?.[3]).toBe(resources[15].offset);
  expect(offsets?.[7]).toBe(resources[19].offset);
  expect(
    inferWaterTileOrder(resources, 27, [...primary.slice(0, 5), ...secondary]),
  ).toBeUndefined();
  expect(inferWaterTileOrder(resources, 27, primary)?.[3]).toBe(0);
  expect(
    inferWaterTileOrder(
      [...resources.slice(0, -1), { metadata: 1e6, offset: 1e6 + 128 }],
      27,
      primary,
    ),
  ).toBeUndefined();
});

test("shadow cascades snap to the same world cells from different scene origins", () => {
  const eye = [2325.139, 1077, 59.132] as const;
  const yaw = ((90 - 250.501) * Math.PI) / 180;
  for (const origin of [
    [-2340.174, -710.957, 12],
    [2368.125, 1088.75, 3.4],
  ] as const) {
    const local = [eye[0] - origin[0], eye[1] - origin[1], eye[2] - origin[2]] as const;
    const center = streetShadowCenter(local, origin, yaw, 44.1, 57.512);
    for (const [axis, value] of [2280, 1064, 24].entries())
      expect(center[axis] + origin[axis]).toBeCloseTo(value, 8);
  }
});

test("overhead shadows keep fixed surfaces on the same texel grid across camera moves", () => {
  const shadows = new StreetShadows(null, false, undefined, "overhead");
  const project = (origin: [number, number, number], shift: number) => {
    const pixels: number[] = [];
    shadows.update(
      [shift - origin[0], -shift - origin[1], 2],
      origin,
      [0, 0, 1],
      1,
      shift,
      shift * 1000,
      true,
      0,
      0,
      () => null,
      (_, __, axes, target) => {
        for (const row of axes.slice(0, 2))
          pixels.push(((row[3] - row[0] * origin[0] - row[1] * origin[1]) * target.size) / 2);
      },
    );
    expect(pixels).toHaveLength(2);
    return pixels;
  };
  const start = project([7.85, -3.15, 0], 0);
  for (const shift of [2, 4, 6]) {
    const next = project([-1802.167, 2657.98, 0], shift);
    for (let i = 0; i < 2; i++) {
      const delta = next[i] - start[i];
      expect(Math.abs(delta)).toBeGreaterThan(1);
      expect(delta).toBeCloseTo(Math.round(delta), 7);
    }
  }
});

test("distant shadows follow flight beyond the cached projection", () => {
  const shadows = new StreetShadows(null, true);
  const centers: number[] = [];
  const update = (x: number, now: number, recenterInFlight: boolean) => {
    shadows.update(
      [x, 0, 250],
      [0, 0, 0],
      [0.6, 0, 0.8],
      1,
      0,
      now,
      false,
      0,
      250,
      () => null,
      (center) => centers.push(center[0]),
      recenterInFlight,
    );
  };

  update(0, 0, false);
  expect(shadows.sample).toBeUndefined();
  update(0, 1, true);
  const start = shadows.sample?.axes;
  expect(start).toBeDefined();
  update(32, 2000, true);
  update(256, 3000, false);
  expect(shadows.sample?.axes).toBe(start);
  update(256, 3001, true);
  expect(shadows.sample?.axes).not.toBe(start);
  expect(centers).toHaveLength(2);
  expect(centers[1] - centers[0]).toBe(256);
});

test("lighting follows the authored solar phase knots and roll", () => {
  const settings = `
misc.Sun.Roll 122
misc.SunRise.StartHour 6
misc.SunRise.StartAngle 0.505 // first morning segment
misc.SunRise.EndHour 8
misc.SunRise.EndAngle 0.605
misc.SunSet.StartHour 18
misc.SunSet.StartAngle 1.4
misc.SunSet.EndHour 20
misc.SunSet.EndAngle 1.5
`;
  const environment = readStreetEnvironment([settings]);
  const afternoon = streetLighting(870, 0.35, environment).sunDirection;
  for (const [i, value] of [-0.373231, -0.491627, 0.786767].entries())
    expect(afternoon[i]).toBeCloseTo(value, 6);
  expect(streetLighting(360, 0.35, environment).sunDirection[0]).toBeCloseTo(0.999877, 6);
  expect(streetLighting(1200, 0.35, environment).sunDirection[0]).toBeCloseTo(-1, 6);
  expect(streetLighting(0, 0.35, environment).sunDirection).toEqual(
    streetLighting(1440, 0.35, environment).sunDirection,
  );
  expect(readStreetEnvironment([settings.replace("EndHour 8", "EndHour 5")])).toBeUndefined();
});

test("weather uses the authored global cloud layer and skips unplaced time keys", () => {
  const scattering = Object.entries({
    karman_line: 100,
    ray_density_scale: 8,
    mie_density_scale: 1.1973,
    mie_phase_eccentricity: 0.7798,
    ray_scattering_intensity: 1,
    ray_scattering_col_r: 0.1598,
    ray_scattering_col_g: 0.3738,
    ray_scattering_col_b: 0.9131,
    mie_scattering_intensity: 1,
    mie_scattering_col_r: 0.5767,
    mie_scattering_col_g: 0.5767,
    mie_scattering_col_b: 0.5767,
    mie_absorption_intensity: 1,
    mie_absorption_col_r: 0.5767,
    mie_absorption_col_g: 0.5767,
    mie_absorption_col_b: 0.5767,
  })
    .map(([key, value]) => `<sky_new_${key}>${value} ${value}</sky_new_${key}>`)
    .join("");
  const cycle = (name: string, cover: number, base: string) => `<?xml version="1.0"?>
    <timecycle_keyframe_data><High_Level_Vars><cloud_cover>${cover}</cloud_cover>
    <cloud_Density>1</cloud_Density></High_Level_Vars><cycle name="${name}">
    <region name="GLOBAL"><sky_new_planet_radius>6360 6360</sky_new_planet_radius>${scattering}
    <local_atmosphere_cloud_height>${base}</local_atmosphere_cloud_height>
    <local_atmosphere_fog_density>.0001 .0005</local_atmosphere_fog_density>
    <local_atmosphere_fog_height>100 300</local_atmosphere_fog_height>
    <local_atmosphere_fog_falloff>400 600</local_atmosphere_fog_falloff>
    <ambient_sky_intensity>${cover === 0.2 ? ".2 .6" : ".8 1.2"}</ambient_sky_intensity>
    <ambient_sky_color_mult_r>${cover === 0.2 ? ".6 1" : ".4 .8"}</ambient_sky_color_mult_r>
    <ambient_sky_color_mult_g>.8 1</ambient_sky_color_mult_g>
    <ambient_sky_color_mult_b>1 1</ambient_sky_color_mult_b>
    <far_clip>${cover === 0.2 ? "7000 9000" : "9000 10000"}</far_clip>
    <water_ocean_beaufort_scale>3 6</water_ocean_beaufort_scale>
    <water_ripple_speed_scale>1 2</water_ripple_speed_scale>
    <local_atmosphere_cloud_shadow_alpha>.2 .6</local_atmosphere_cloud_shadow_alpha>
    <enable_screen_space_shadow>1 1</enable_screen_space_shadow>
    <screen_space_shadow_raylength>1 1</screen_space_shadow_raylength>
    <screen_space_shadow_bias>.003 .003</screen_space_shadow_bias>
    <local_atmosphere_cloud_height_top>1500 1500</local_atmosphere_cloud_height_top></region>
    <region name="URBAN"><local_atmosphere_cloud_height>240 250</local_atmosphere_cloud_height>
    </region></cycle></timecycle_keyframe_data>`;
  const sparse = cycle("CLOUDSCAPE_SCATTERED_CLOUDS", 0.2, "200 200");
  const other = cycle("CLOUDSCAPE_THICKLAYER", 0.8, "400 400");
  const variable = cycle("CLOUDSCAPE_MIXED", 0.5, "100 200");
  const documents = [variable, sparse, other];
  const environment = readStreetEnvironment(documents);
  expect(environment?.clouds.map((layer) => layer.cover)).toEqual([0.2, 0.8]);
  expect(streetLighting(840, 0.5, environment).cloudLayer).toEqual([0.3, 1.5, 1, 6360]);
  expect(streetLighting(840, 0.5, environment).contactShadow).toEqual([1, 0.003]);
  expect(streetLighting(840, 0.5, environment).ambientSkyGain).toEqual([1, 1, 1]);
  expect(streetLighting(840, 0.95, environment).cloudLayer).toEqual([0.4, 1.5, 1, 6360]);
  const clock = `<?xml version="1.0"?>
    <time_data><sample hour="0" interpolation_type="EASE_QUARTIC_INOUT"/><sample hour="12"/></time_data>`;
  const ramp =
    "misc.Multiplier.heightStart 100\nmisc.Multiplier.heightEnd\t250.00\nmisc.Multiplier.farClipMultiplier\t2";
  const tint = `imposter.trees.gbuffDiffuseScaleRed 0.6
    imposter.trees.gbuffDiffuseScaleGreen 0.8
    imposter.trees.gbuffDiffuseScaleBlue 0.8
    imposter.trees.gbuffScaleStart 100
    imposter.trees.gbuffScaleRange 1000`;
  const weights = `imposter.trees.weightScaleStart 300
    imposter.trees.weightScaleEnd 2000
    imposter.trees.weightScaleMin 1
    imposter.trees.weightScaleMax 10`;
  const timed = readStreetEnvironment([clock, ramp, tint, weights, ...documents]);
  expect(timed?.clouds.map((layer) => layer.cover)).toEqual([0.2, 0.5, 0.8]);
  expect(streetLighting(180, 0.5, timed).cloudLayer[0]).toBeCloseTo(0.103125, 6);
  expect(streetLighting(1080, 0.5, timed).cloudLayer[0]).toBeCloseTo(0.15, 6);
  const fog = streetLighting(180, 0.5, timed).fogProfile;
  expect(fog[0]).toBeCloseTo(0.0001125, 8);
  expect(fog.slice(1)).toEqual([106.25, 406.25]);
  const atmosphere = streetLighting(180, 0.5, timed).atmosphere;
  const withSun = readStreetEnvironment(
    [clock, ...documents].map((doc) =>
      doc.replace(
        '<region name="GLOBAL">',
        `<region name="GLOBAL">
          <light_dir_col_r>1 1</light_dir_col_r>
          <light_dir_col_g>.8 .8</light_dir_col_g>
          <light_dir_col_b>.6 .6</light_dir_col_b>
          <light_dir_mult>2 2</light_dir_mult>`,
      ),
    ),
  );
  const morning = streetLighting(480, 0.5, withSun);
  const incident = morning.incidentSun!;
  expect(incident[0]).toBeGreaterThan(0);
  expect(incident[0]).toBeCloseTo(morning.sunlight[0]);
  expect(incident[1] / incident[0]).toBeCloseTo(0.8);
  expect(incident[2] / incident[0]).toBeCloseTo(0.6);
  expect(incident[2]).toBeGreaterThan(morning.sunlight[2]);
  expect(morning.solarTransmittance[2]).toBeLessThan(morning.solarTransmittance[0]!);
  expect(streetLighting(480, 0.5, timed).incidentSun).toBeUndefined();
  expect(atmosphere?.height).toBe(100);
  expect(atmosphere?.rayleigh[2]).toBeCloseTo(0.0331, 4);
  expect(atmosphere?.absorption[3]).toBe(0.7798);
  const afternoon = streetLighting(1080, 0.5, timed);
  expect(afternoon.waveStrength).toBeCloseTo(0.3 + 0.7 * Math.sqrt(4.5 / 3), 6);
  expect(afternoon.rippleSpeed).toBe(1.5);
  expect(afternoon.cloudShadowAlpha).toBeCloseTo(0.4, 6);
  const ambient = streetLighting(1080, 0.35, timed).ambientSkyGain;
  expect(ambient[0]).toBeCloseTo(0.49, 6);
  expect(ambient[1]).toBeCloseTo(0.63, 6);
  expect(ambient[2]).toBeCloseTo(0.7, 6);
  const { farClip } = streetLighting(1080, 0.35, timed);
  expect(farClip).toBeCloseTo(8750, 6);
  expect(streetProjectionFarPlane(farClip, 50, timed?.farClipRamp)).toBeCloseTo(8750, 6);
  expect(streetProjectionFarPlane(farClip, 175, timed?.farClipRamp)).toBeCloseTo(13125, 6);
  expect(streetProjectionFarPlane(farClip, 350, timed?.farClipRamp)).toBeCloseTo(17500, 6);
  expect(streetProjectionFarPlane(undefined, 175, timed?.farClipRamp)).toBe(10000);
  expect(timed?.octaDiffuseTint).toEqual({ rgb: [0.6, 0.8, 0.8], start: 100, range: 1000 });
  expect(timed?.octaViewWeights).toEqual([0.0005882352706976235, -0.1764705777168274, 1, 10]);
  expect(readStreetEnvironment([weights.replace("2000", "300")])).toBeUndefined();
  expect(
    readStreetEnvironment([clock, tint.replace("1000", "0"), ...documents])?.octaDiffuseTint,
  ).toBeUndefined();
  const weather = `<?xml version="1.0"?>
    <WeatherTypes>
      <Item><Name>AM_Fog</Name><DataName>CLOUDSCAPE_SCATTERED_CLOUDS</DataName><ModWind>W_MOD_wind_other</ModWind></Item>
      <Item><Name>AM_Scattered_Clouds</Name><DataName>CLOUDSCAPE_SCATTERED_CLOUDS</DataName><ModWind>W_MOD_wind_mid</ModWind></Item>
    </WeatherTypes>
    <WeatherTypeDatas><Item><Name>CLOUDSCAPE_SCATTERED_CLOUDS</Name><WindAngle value="90.0" />
    <CloudMapA>cloudmap_test_a</CloudMapA><CloudMapB>cloudmap_test_b</CloudMapB></Item></WeatherTypeDatas>`;
  const wind = `<?xml version="1.0"?>
    <modifier
      name="W_MOD_wind_other">
      <wind_prevailing_speed_min_at_bottom_falloff_kmh>0</wind_prevailing_speed_min_at_bottom_falloff_kmh>
      <wind_prevailing_speed_max_at_bottom_falloff_kmh>0</wind_prevailing_speed_max_at_bottom_falloff_kmh>
      <wind_prevailing_speed_min_at_top_falloff_kmh>0</wind_prevailing_speed_min_at_top_falloff_kmh>
      <wind_prevailing_speed_max_at_top_falloff_kmh>0</wind_prevailing_speed_max_at_top_falloff_kmh>
      <wind_prevailing_speed_falloff_height_kmh>500</wind_prevailing_speed_falloff_height_kmh>
    </modifier>
    <modifier
      name="W_MOD_wind_mid">
      <wind_prevailing_speed_min_at_bottom_falloff_kmh>30</wind_prevailing_speed_min_at_bottom_falloff_kmh>
      <wind_prevailing_speed_max_at_bottom_falloff_kmh>42</wind_prevailing_speed_max_at_bottom_falloff_kmh>
      <wind_prevailing_speed_min_at_top_falloff_kmh>60</wind_prevailing_speed_min_at_top_falloff_kmh>
      <wind_prevailing_speed_max_at_top_falloff_kmh>84</wind_prevailing_speed_max_at_top_falloff_kmh>
      <wind_prevailing_speed_falloff_height_kmh>500</wind_prevailing_speed_falloff_height_kmh>
    </modifier>`;
  const shearCycle = sparse.replace(
    "</region>",
    `<local_atmosphere_cloud_wind_shear>500 500</local_atmosphere_cloud_wind_shear></region>`,
  );
  const sheared = streetLighting(
    840,
    0.2,
    readStreetEnvironment([weather, shearCycle, wind]),
  ).cloudBlend;
  expect(sheared?.shear[0]).toBeCloseTo(0.21875, 6);
  expect(sheared?.shear[1]).toBeCloseTo(0, 6);
});

test("the higher canopy ring can fill omitted nearby batches without redrawing them", () => {
  const source: VegetationSource = {
    system: [0x1100, 0x100, 0x1000],
    graphics: [],
    batches: [
      [0, 75, 0, 10, 0, 250, 120, 0, 140, 15],
      [0, 205, 0, 13, 0, 250, 135, 0, 155, 20],
      [0, 405, 0, 3, 1, 250, 145, 0, 155, 15],
    ],
  };
  const model = {
    name: "veg_tree_seagrape",
    hash: 10,
    system: 1,
    streams: [],
    bounds: [-3, -3, 0, 3, 3, 8] as Bounds,
  };
  const retained = new Set([vegetationBatchId(source, source.batches[0])]);
  const candidates = distantCanopyCandidates([source], [0, 0], [model], () => true, retained);
  expect(candidates.map((candidate) => candidate.batch)).toEqual([source.batches[1]]);
});

test("visible canopy takes priority over a stronger off-screen batch", () => {
  const source: VegetationSource = {
    system: [0x1100, 0x100, 0x1000],
    graphics: [],
    batches: [
      [0, 0, 0, 96, 0, 500, 250, 0, 260, 10],
      [0, 1, 0, 1, 0, 500, 260, 30, 270, 40],
    ],
  };
  const model = {
    name: "veg_tree_seagrape",
    hash: 10,
    system: 1,
    streams: [],
    bounds: [-3, -3, 0, 3, 3, 8] as Bounds,
  };
  const onScreen = (bounds: Bounds) => bounds[1] >= 30;
  const coarse = distantCanopyCandidates([source], [0, 0], [model], onScreen, new Set());
  const atlas = distantCanopyAtlasCandidates([source], [0, 0], [model], onScreen, new Set());
  expect(coarse.map(({ batch }) => batch[1])).toEqual([1, 0]);
  expect(atlas.map(({ batch }) => batch[1])).toEqual([1]);
});

test("a linked canopy fallback remains eligible inside the ordinary distant cutoff", () => {
  const source: VegetationSource = {
    system: [0x1100, 0x100, 0x1000],
    graphics: [],
    batches: [
      [0, 1, 0, 6, 0, 500, 64, 0, 80, 10],
      [0, 2, 0, 6, 0, 500, 70, 0, 84, 10],
    ],
  };
  const model = {
    name: "veg_tree_palm",
    hash: 10,
    system: 1,
    streams: [],
    bounds: [-3, -3, 0, 3, 3, 8] as Bounds,
  };
  const select = (retained: Set<string>) =>
    distantCanopyCandidates(
      [source],
      [0, 0],
      [model],
      () => true,
      retained,
      (_, batch) => batch[1] === 1,
    ).map(({ batch }) => batch[1]);
  expect(select(new Set())).toEqual([1]);
  expect(select(new Set([vegetationBatchId(source, source.batches[0])]))).toEqual([]);
});

test("narrow aerial canopy views keep separate visible stands inside a wide-view cell", () => {
  const source: VegetationSource = {
    system: [0x1100, 0x100, 0x1000],
    graphics: [],
    batches: [
      [0, 1, 0, 30, 0, 500, 275, 10, 285, 20],
      [0, 2, 0, 6, 0, 500, 323, 10, 333, 20],
    ],
  };
  const model = {
    name: "veg_tree_palm",
    hash: 1,
    system: 1,
    streams: [],
    bounds: [-3, -3, 0, 3, 3, 8] as Bounds,
  };
  const visible = () => true;
  const select = (fov: number) =>
    distantCanopyAtlasCandidates([source], [0, 0], [model], visible, new Set(), {
      fov,
      aspect: 16 / 9,
      onScreen: visible,
    }).map(({ batch }) => batch[1]);
  expect(select(70)).toEqual([1]);
  expect(select(32.5)).toEqual([1, 2]);
});

test("extra native canopy batches fill visible broadleaf coverage without duplicating palms or selected batches", () => {
  const source: VegetationSource = {
    system: [0x1100, 0x100, 0x1000],
    graphics: [],
    batches: [
      [0, 1, 0, 24, 0, 500, 130, 0, 150, 10],
      [1, 2, 0, 4, 0, 500, 140, 0, 145, 10],
      [1, 3, 0, 6, 0, 500, 150, -40, 152, -30],
      [1, 4, 0, 2, 0, 500, 170, 0, 175, 10],
    ],
  };
  const model = {
    name: "veg_tree_seagrape",
    hash: 10,
    system: 1,
    streams: [],
    bounds: [-5, -5, 0, 5, 5, 8] as Bounds,
  };
  const occupied = new Set([vegetationBatchId(source, source.batches[3])]);
  const selected = broadleafCanopyCandidates(
    [source],
    [0, 0],
    [{ ...model, name: "veg_tree_palm_royal" }, model],
    (bounds) => bounds[1] >= 0,
    occupied,
  );
  expect(selected.map(({ batch }) => batch[1])).toEqual([2]);
});

test("indexed canopy coverage preserves authored ordinals after sampling and tile sorting", () => {
  const ordinals = Uint16Array.of(140, 2, 139, 200, 9, 290, 393);
  const ranges = [
    { first: 0, count: 4 },
    { first: 5, count: 2 },
  ];
  expect(uncoveredVegetationRanges(ranges, ordinals, new Set([139, 140, 9, 312]))).toEqual([
    { first: 1, count: 1 },
    { first: 3, count: 1 },
    { first: 5, count: 2 },
  ]);
  expect(uncoveredVegetationRanges(ranges, ordinals, new Set())).toEqual(ranges);
});

test("whole-batch canopy handoff requires identical affine transforms by ordinal", () => {
  const first = [10, 20, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1, 1];
  const second = [30, 40, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1, 1];
  const a = {
    affine: true as const,
    ids: ["a", "b"],
    ordinals: Uint16Array.of(0, 1),
    poses: Float32Array.of(...first, ...second),
  };
  const b = {
    affine: true as const,
    ids: ["b", "a"],
    ordinals: Uint16Array.of(1, 0),
    poses: Float32Array.of(...second, ...first),
  };
  expect(sameVegetationAffinesByOrdinal(a, b, 2)).toBe(true);
  expect(sameVegetationAffinesByOrdinal(a, { ...b, ordinals: Uint16Array.of(1, 1) }, 2)).toBe(
    false,
  );
  b.poses[3] = 2;
  expect(sameVegetationAffinesByOrdinal(a, b, 2)).toBe(false);
});

test("placed foliage replaces only matching impostor pivots in the selected range", () => {
  const affine = [1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1, 1];
  const rigid = [0, 0, 0, 1, 1, 1];
  const parent = {
    affine: true as const,
    ids: ["far", "same", "near"],
    ordinals: Uint16Array.of(8, 3, 10),
    poses: Float32Array.of(10, 0, 1, ...affine, 5, 0, 1, ...affine, 5.1, 0, 1, ...affine),
  };
  const detail = {
    ids: ["same", "far"],
    poses: Float32Array.of(5, 0, 1, ...rigid, 10, 0, 1, ...rigid),
  };
  expect(matchPlacedCanopyOrdinals(parent, detail.poses, [{ first: 1, count: 2 }])).toEqual([
    { ordinal: 3, instance: 0 },
  ]);
  expect(matchPlacedCanopyOrdinals(parent, [5, 0, 1], [{ first: 1, count: 2 }])).toEqual([
    { ordinal: 3, instance: 0 },
  ]);
});

test("distant broadleaf slots prefer denser authored stands within the same projected size", () => {
  const source: VegetationSource = {
    system: [0x1100, 0x100, 0x1000],
    graphics: [],
    batches: [
      [0, 1, 0, 96, 0, 500, 250, 0, 270, 50],
      [0, 2, 0, 190, 0, 500, 250, 0, 270, 50],
    ],
  };
  const model = {
    name: "veg_tree_mangrove",
    hash: 10,
    system: 1,
    streams: [],
    bounds: [-4, -4, 0, 4, 4, 8] as Bounds,
  };
  const selected = broadleafCanopyCandidates([source], [0, 0], [model], () => true, new Set(), 1);
  expect(selected.map(({ batch }) => batch[1])).toEqual([2]);
});

test("the canopy streams at ground level and refreshes on ascent without reloading terrain", () => {
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const updates: { canopy?: boolean; terrain?: boolean }[] = [];
  let regions = 0,
    vegetation = 0;
  const world = new StreetWorld(
    gl,
    [0, 0, 0],
    () => regions++,
    () => {},
    undefined,
    false,
    () => vegetation++,
    (view) => updates.push({ canopy: view.distantCanopy, terrain: view.flightTerrain }),
  );
  for (const z of [26, 35, 30, 26, 55])
    world.update(1, 1, false, { eye: [1, 1, z], yaw: 0, pitch: 0, aspect: 16 / 9 });
  expect(regions).toBe(2);
  expect(vegetation).toBe(4);
  expect(updates[0]).toEqual({ canopy: true, terrain: false });
  expect(updates.at(-1)).toEqual({ canopy: true, terrain: true });
});

test("stationary turns refresh the canopy at ground and flight altitudes", () => {
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  let regions = 0,
    vegetation = 0;
  const world = new StreetWorld(
    gl,
    [0, 0, 0],
    () => regions++,
    () => {},
    undefined,
    false,
    () => vegetation++,
  );
  const look = (degrees: number, z: number) =>
    world.update(1, 1, false, {
      eye: [1, 1, z],
      yaw: (degrees * Math.PI) / 180,
      pitch: 0,
      aspect: 16 / 9,
    });
  for (const degrees of [350, 0, 10]) look(degrees, 55);
  expect(vegetation).toBe(1);
  for (const degrees of [25, 28, 29]) look(degrees, 55);
  expect(vegetation).toBe(2);
  expect(regions).toBe(1);
  for (const degrees of [25, 145, 270]) look(degrees, 10);
  expect(vegetation).toBe(5);
  expect(regions).toBe(2);
});

test("sector LODs stay out of the opaque street object pass", () => {
  const row: IndexedPlacement = {
    at: 72,
    hash: 20,
    range: [100, 20, 24],
    placement: { position: [0, 0, 3], rotation: [0, 0, 0, 1], scale: [1, 1] },
  };
  const model = (name: string) =>
    streetAsset({ name, hash: row.hash, system: 1, streams: [[100, 20, 24]] }, row);
  expect(model("n01_w09_waterveg_slod2")).toBeUndefined();
  expect(model("n01_w09_n02_w10_waterveg_slod3")).toBeUndefined();
  expect(model("s01_e04_s02_e05_slod3")?.kind).toBe("skyline");
  expect(model("n01_w09_slod2")?.kind).toBe("skyline");
  expect(model("ma_cnw_02_slod")?.kind).toBe("skyline");
  expect(model("ma_cnw_06_structure_slod")?.kind).toBe("skyline");
  expect(model("ma_sqr_03_slod1b")?.kind).toBe("skyline");
  expect(model("bk_01_slod_b")?.kind).toBe("skyline");
  expect(model("ma_cnw_lod_01_02_03_05_06_slod3")?.kind).toBe("skyline");
  expect(model("ap_lod_02_02e_02f_slod2")?.kind).toBe("skyline");
  expect(model("ap_lod_slod3_1")?.kind).toBe("skyline");
  expect(model("tr_sby_bridge_n_02b_02")?.kind).toBe("road");
  expect(roadBridgeDrawable("ds_road_2_bridge_a")).toBeTrue();
  expect(bridgeDeckProxy("ds_road_2_bridge_a")).toBeFalse();
  expect(bridgeDeckProxy("ds_road_2_bridge_a_decal2_lod")).toBeFalse();
  expect(model("ma_cnw_lod_slod4")?.kind).toBe("skyline");
  const broad = {
    hash: row.hash,
    system: 1,
    streams: [[100, 20, 24]],
    bounds: [-160, -172, -70, 160, 173, 72] as Bounds,
  };
  expect(streetAsset({ ...broad, name: "dn_lod_s3" }, row)?.kind).toBe("skyline");
  expect(streetAsset({ ...broad, name: "dn_lod_01_s3" }, row)?.kind).toBe("skyline");
  expect(
    streetAsset({ ...broad, name: "dn_fw_03_block_f1_slod" }, { ...row, aggregate: true })
      ?.aggregate,
  ).toBeTrue();
  expect(streetAsset({ ...broad, name: "dn_fw_03_block_f1_slod" }, row)?.kind).toBeUndefined();
  expect(
    streetAsset({ ...broad, name: "n04_w08_slod2" }, { ...row, aggregate: true })?.aggregate,
  ).toBeUndefined();
  expect(
    streetAsset(
      { ...broad, name: "ma_cnw_06_quarry_lake_scum_03_slod" },
      { ...row, aggregate: true },
    )?.kind,
  ).toBeUndefined();
  expect(
    streetAsset(
      {
        name: "ds_lod_s2_15c_18_bridgea",
        hash: row.hash,
        system: 1,
        streams: [[100, 20, 24]],
        bounds: [-160, -172, -70, 160, 173, 72],
      },
      row,
    )?.kind,
  ).toBe("skyline");
  expect(
    streetAsset(
      {
        name: "lo_int1_lod_s2_01_ec_monument",
        hash: row.hash,
        system: 1,
        streams: [[100, 20, 24]],
        bounds: [-2, -2, -1, 2, 2, 5],
      },
      row,
    )?.kind,
  ).toBeUndefined();
  expect(model("ma_cnw_02_services1_fire_lod")?.id).toBe("native:64-48");
  expect(model("gi_proxy_fire_large")).toBeUndefined();
  expect(
    streetAsset(
      { name: "gi_proxy_fire_large", hash: row.hash, system: 1, streams: [[100, 20, 24]] },
      row,
      true,
      true,
    ),
  ).toBeDefined();
  expect(model("canal_water_1")?.kind).toBe("water");
  expect(model("prop_am_crate_water_01a")?.kind).toBe("prop");
});

test("prefab bridge skyline keeps the authored placement range", () => {
  const row: IndexedPlacement = {
    at: 72,
    hash: 20,
    range: [100, 20, 24],
    placement: { position: [0, 0, 3], rotation: [0, 0, 0, 1], scale: [1, 1] },
    placementLod: { map: 1, ordinal: 0, level: 2, children: 1, distance: 6500 },
  };
  const mesh = { hash: row.hash, system: 1, streams: [[100, 20, 24]] };
  const bridge = streetAsset({ ...mesh, name: "prefab_am_bridge_06_slod" }, row);
  expect(bridge?.kind).toBe("skyline");
  expect(bridge?.placementLod?.distance).toBe(6500);
  expect(streetAsset({ ...mesh, name: "prop_am_barrel_01" }, row)?.placementLod).toBeUndefined();
});

test("matching drawable variants share a name and prefer the finest level", () => {
  expect(authoredLodParent("district_landmark_slod_children_detail_a")).toBe(
    "district_landmark_slod",
  );
  expect(authoredLodParent("district_children_detail_a")).toBeUndefined();
  expect(clonedPrefabName("district_slod_children_am_e_arch_01_lod_cln")).toBe("prefab_am_arch_01");
  expect(clonedPrefabName("district_slod_d_children_am_arch_01_lod_cln")).toBe("prefab_am_arch_01");
  expect(clonedPrefabName("district_slod_children_am_arch_01_lod")).toBeUndefined();
  expect(bridgeDeckProxy("district_road_2_bridgewest_01_lod")).toBeTrue();
  expect(bridgeDeckProxy("tr_wky_road_oldbridge_02d_slod")).toBeTrue();
  expect(bridgeDeckProxy("tr_wky_road_oldbridge_02d_bolts_slod")).toBeFalse();
  expect(bridgeDeckProxy("district_road_cs_bridge_01_lod")).toBeTrue();
  expect(bridgeDeckProxy("district_road_2_bridgewest_01_decal_lod")).toBeFalse();
  expect(bridgeDeckProxy("district_road_cs_bridge_01_dtl_lod")).toBeFalse();
  expect(streetLodVariant("ground_metb")).toEqual({ name: "ground_metb", rank: 0 });
  expect(streetLodVariant("ground_metb_lod").name).toBe("ground_metb");
  expect(streetLodVariant("ground_metb_lod").rank).toBeLessThan(
    streetLodVariant("ground_metb_slod2").rank,
  );
  expect(streetLodVariant("ground_metb_dtl").name).toBe("ground_metb_dtl");
  expect(
    sameStreetLodPlacement(
      [0, 0, 0],
      [13, 5, 2],
      [-35, -39, -13, 35, 39, 13],
      [-34.8, -39, -13, 35, 39.1, 13],
    ),
  ).toBeTrue();
  expect(
    sameStreetLodPlacement(
      [0, 0, 0],
      [13, 5, 2],
      [-35, -39, -13, 35, 39, 13],
      [-23, -39, -13, 48, 39, 13],
    ),
  ).toBeFalse();
});

test("an authored placement replaces only its linked single-child LOD", () => {
  const parent = { map: 7, ordinal: 12, level: 3, children: 1 };
  const child = { map: 8, ordinal: 4, level: 1, children: 0, parent: [7, 12] as [number, number] };
  expect(singleStreetLodReplacement(parent, child)).toBeTrue();
  expect(singleStreetLodReplacement({ ...parent, children: 2 }, child)).toBeFalse();
  expect(singleStreetLodReplacement({ ...parent, ordinal: 13 }, child)).toBeFalse();
  expect(singleStreetLodReplacement(parent, { ...child, level: 3 })).toBeFalse();
  expect(singleStreetLodReplacement({ ...parent, level: 6 }, { ...child, level: 5 })).toBeFalse();
});

test("bridge LOD distance uses the three-dimensional bounds center and readiness margin", () => {
  const bounds: [number, number, number, number, number, number] = [-20, -10, -2, 20, 10, 2];
  expect(streetLodInRange(bounds, [359, 0, 0], 339)).toBeTrue();
  expect(streetLodInRange(bounds, [360, 0, 0], 339)).toBeFalse();
  expect(streetLodInRange(bounds, [350, 0, 90], 339)).toBeFalse();
});

test("portable world index validates the archive and reads only the requested spatial cells", async () => {
  const archive = new Blob([new Uint8Array(16384)]);
  const model = { name: "test_building", hash: 20, system: 100, streams: [[100, 20, 24]] };
  const terrain = { ...model, name: "s02_w03_017a_hd", hash: 21 };
  const container = { ...model, name: "prop_am_container_02a", hash: 22 };
  const bridge = {
    ...model,
    name: "test_road_cs_bridge_01_lod",
    hash: 23,
    bounds: [-20, -20, -2, 20, 20, 5],
  };
  const cell = ([x, y]: [number, number]) =>
    gzipSync(
      new TextEncoder().encode(
        JSON.stringify({
          models: [model, terrain, container, bridge],
          vegetation: [],
          entities: [model, terrain, container, bridge].map(({ hash }, index) => ({
            hash: index === 3 ? 24 : hash,
            model: index === 3 ? 3 : undefined,
            at: 72 + index * 144,
            range: [100, 20, 24],
            staged: index === 2 ? true : undefined,
            placement: { position: [x, y, 3], rotation: [0, 0, 0, 1], scale: [1, 1] },
          })),
        }),
      ),
    );
  const near = cell([-5, 5]),
    far = cell([1024, 1024]);
  const manifest: IndexManifest = {
    archive: { size: archive.size, fingerprint: await streetArchiveFingerprint(archive) },
    terrain: true,
    stagedMaps: true,
    total: 1,
    maps: 1,
    vegetation: 0,
    models: 4,
    placements: 8,
    plants: [],
    shards: { "-1,0": [0, near.byteLength], "4,4": [near.byteLength, far.byteLength] },
  };
  const json = new TextEncoder().encode(JSON.stringify(manifest)),
    header = new Uint8Array(12);
  header.set(new TextEncoder().encode(indexBundleMagic));
  view(header).setUint32(8, json.byteLength, true);
  const reads: [number | undefined, number | undefined][] = [];
  class TrackedFile extends Blob {
    slice(start?: number, end?: number) {
      reads.push([start, end]);
      return super.slice(start, end);
    }
  }
  const file = new TrackedFile([header, json, near, far]);
  const bundle = await StreetIndexBundle.open(file, archive);
  const offset = header.byteLength + json.byteLength;
  expect(reads).toEqual([
    [0, 12],
    [12, offset],
  ]);
  const rows = await bundle.buildings([-5, 5], 8, () => true);
  expect(rows.map((row) => [row.name, row.hash])).toEqual([
    [model.name, model.hash],
    [bridge.name, 24],
  ]);
  expect(rows.every((row) => row.placement?.position.join() === "-5,5,3")).toBeTrue();
  const withTerrain = await bundle.buildings([-5, 5], 8, () => true, undefined, true);
  expect(withTerrain.map((row) => row.name)).toEqual([model.name, terrain.name, bridge.name]);
  expect(withTerrain.filter((row) => row.kind === "terrain").map((row) => row.name)).toEqual([
    terrain.name,
  ]);
  expect(reads.at(-1)).toEqual([offset, offset + near.byteLength]);
  await bundle.buildings([-6, 5], 8, () => true);
  expect((await bundle.proxies("bridge", [-5, 5], 8, () => true)).map((row) => row.name)).toEqual([
    bridge.name,
  ]);
  expect(await bundle.proxies("skyline", [-5, 5], 8, () => true)).toEqual([]);
  expect(await bundle.proxies("bridge", [1024, 1024], 8, () => false)).toEqual([]);
  expect(reads).toHaveLength(3);
  await expect(
    StreetIndexBundle.open(file, new Blob([new Uint8Array(archive.size).fill(1)])),
  ).rejects.toThrow("different archive");
});

test("file validation checks size and raw fingerprint", async () => {
  const file = new Blob([new Uint8Array(4096)]),
    source = new Archive("synthetic.rpf", file);
  const actual = Buffer.from(
    await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
  ).toString("hex");
  const spec = { path: source.path, size: 4096, required: true, probes: [[0, actual]] };
  await expect(identify(source, spec)).resolves.toBeUndefined();
  await expect(identify(source, { ...spec, size: 4097 })).rejects.toThrow("expected");
  await expect(identify(source, { ...spec, probes: [[0, "bad"]] })).rejects.toThrow(
    "fingerprint failed at 0x0",
  );
  expect(source.bytesRead).toBe(8192);
  await expect(source.read(2 ** 32, 1)).rejects.toThrow("outside the file");
});

test("inflation tolerates alignment and rejects oversized output", () => {
  const raw = new Uint8Array(128).fill(21),
    z = zlibSync(raw);
  const bytes = new Uint8Array(z.length + 16);
  bytes.set(z);
  expect(inflate(bytes, 128)).toEqual(raw);
  expect(() => inflate(bytes, 63)).toThrow();
  bytes[0] = 0;
  expect(() => inflate(bytes, 128)).toThrow("zlib header");
});

test("a drawable must have a self-referencing shader binding", () => {
  const payload = new Uint8Array(1024),
    raw = view(payload);
  const system = 0x50000000,
    x = 0x80,
    footer = 0x1c0,
    nameAt = 0x200,
    id = 0x9911223344556677n;
  payload.set(new TextEncoder().encode("n01_w01_001_lod.#dr\0"), nameAt);
  raw.setBigUint64(x, BigInt(system + nameAt), true);
  raw.setFloat32(x - 0x68, 64, true);
  raw.setFloat32(x - 0x64, 64, true);
  raw.setBigUint64(x - 0x58, BigInt(system + footer), true);
  raw.setBigUint64(footer - 32, 6n, true);
  raw.setBigUint64(footer - 16, BigInt(system + footer - 32 + 5), true);
  raw.setBigUint64(footer - 8, id, true);
  const map = new Map([
    [id, { id: "0x9911223344556677", width: 1024, height: 1024, mode: 0x243 } as Texture],
  ]);
  const valid = readDrawables(payload, 2 ** 35, "lod", map);
  expect(valid[0].meshes.get("0x9911223344556677")?.offset).toBe(2 ** 35);
  raw.setBigUint64(footer - 16, 0n, true);
  expect(readDrawables(payload, 2 ** 35, "lod", map)).toHaveLength(0);
});

test("manual edits round-trip and cannot overwrite recovered tiles", () => {
  const id = "0x9911223344556677";
  const atlas: Atlas = {
    build: "synthetic",
    world: [-5, -5, 10, 10],
    sectors: [],
    catalog: [id],
    cells: [{ x: 0, y: 0, id, meshes: [] }],
    optional: [],
    textures: { [id]: {} as Texture },
  };
  const fills = new Map([["2,-1", id]]);
  expect(parseEdits(serialize(atlas.build, fills), atlas)).toEqual(fills);
  expect(() => parseEdits({ version: 1, build: atlas.build, fills: [[0, 0, id]] }, atlas)).toThrow(
    "Invalid fill",
  );
  expect(() =>
    parseEdits(
      {
        version: 1,
        build: atlas.build,
        fills: [
          [2, -1, id],
          [2, -1, id],
        ],
      },
      atlas,
    ),
  ).toThrow();
  atlas.cells.push({ x: 2, y: -1, id, meshes: [], recovery: "seams" });
  expect(parseEdits(serialize(atlas.build, fills), atlas)).toEqual(fills);
});

test("color sketches and edge match both prefer the consistent tile", () => {
  const make = (r: number, g: number, b: number) =>
    describe({
      width: 32,
      height: 32,
      rgba: Uint8ClampedArray.from({ length: 32 * 32 * 4 }, (_, i) => [r, g, b, 255][i % 4]),
    });
  const red = make(255, 0, 0),
    green = make(0, 255, 0);
  const points = [{ x: 0.5, y: 0.5, color: [255, 0, 0] as [number, number, number] }];
  expect(score(red, [], points)).toBeLessThan(score(green, [], points));
  expect(score(red, [{ direction: 1, features: red }], [])).toBe(0);
  expect(score(green, [{ direction: 1, features: red }], [])).toBeGreaterThan(0);
});
test("close material refinements reuse compressed blocks on a new loader", async () => {
  const blocks = new Map<string, StreetBlockTexture>();
  const cache = {
    get: async (kind: string, key: string) => (kind === "blocks" ? blocks.get(key) : undefined),
    put: (kind: string, key: string, value: StreetBlockTexture) => {
      if (kind === "blocks") blocks.set(key, structuredClone(value));
    },
  } as Pick<StreetAssetCache, "get" | "put"> as StreetAssetCache;
  let decodes = 0;
  const makeLoader = () => {
    const loader = new StreetMaterialLoader({}, cache);
    Object.assign(loader, {
      openTextures: () => ({
        compressedCloseColor: async (
          _: string,
          compression: number,
        ): Promise<StreetBlockTexture> => {
          decodes++;
          const bc1 = compression === compressedMaterialFormats.bc1;
          return {
            format: bc1 ? "bc1" : "bc7",
            levels: [{ width: 4, height: 4, blocks: new Uint8Array(bc1 ? 8 : 16) }],
          };
        },
      }),
    });
    return loader;
  };
  const request = {
    kind: "streetTexture",
    epoch: 0,
    id: closeMaterialPrefix + "0x0000000000000001",
    ground: false,
    compression: compressedMaterialFormats.bc1,
  } as const;
  const first = await makeLoader().read(request),
    second = await makeLoader().read({ ...request, epoch: 1 });
  expect(second.event.compressed).toEqual(first.event.compressed);
  expect(second.event.cached).toBe(true);
  expect(decodes).toBe(1);
  const changed = await makeLoader().read({
    ...request,
    compression: compressedMaterialFormats.bc7,
  });
  expect(changed.event.compressed?.format).toBe("bc7");
  expect(decodes).toBe(2);
});

test("native block reload prefers its GPU payload when decoded color is cached", async () => {
  const image = { width: 4, height: 4, rgba: new Uint8ClampedArray(64), alphaCutout: true };
  const blocks: StreetBlockTexture = {
    format: "bc7",
    expandRgbaMips: true,
    levels: [{ width: 4, height: 4, blocks: new Uint8Array(16) }],
  };
  let savedBlocks: StreetBlockTexture | undefined = blocks,
    reads = 0;
  const cache = {
    get: async (kind: string) => (kind === "texture" ? image : savedBlocks),
    put: () => {},
  } as Pick<StreetAssetCache, "get" | "put"> as StreetAssetCache;
  const loader = new StreetMaterialLoader({}, cache);
  Object.assign(loader, {
    openTextures: () => ({
      compressedBaseColor: async () => null,
      nativeBaseColor: async () => {
        reads++;
        return blocks;
      },
    }),
  });
  const request = {
    kind: "streetTexture",
    epoch: 0,
    id: "0x0000000000000001",
    ground: false,
    compression: compressedMaterialFormats.bc7 | compressedMaterialFormats.tiled,
  } as const;
  expect((await loader.read(request)).event.image).toBe(image);
  const reload = { ...request, nativeReload: 1 };
  expect((await loader.read(reload)).event.compressed).toBe(blocks);
  expect(reads).toBe(0);
  savedBlocks = {
    format: "bc7",
    alphaCutout: true,
    levels: [
      { width: 8, height: 8, blocks: new Uint8Array(64) },
      { width: 4, height: 4, blocks: new Uint8Array(16) },
    ],
  };
  expect((await loader.read(reload)).event.compressed).toBe(savedBlocks);
  expect(reads).toBe(0);
  savedBlocks = undefined;
  expect((await loader.read(reload)).event.compressed).toBe(blocks);
  expect(reads).toBe(1);
});

test("a partial region keeps a nearby structure whose placement was outside the query", () => {
  const point = [0, 0] as const;
  expect(
    keepStreetStructureAcrossPartialRegion(
      point,
      { bounds: [75, 0, -3, 240, 20, 6], placement: [175, 10, 0] },
      110,
      450,
    ),
  ).toBe(true);
  expect(
    keepStreetStructureAcrossPartialRegion(
      point,
      { bounds: [112, 0, -3, 240, 20, 6], placement: [110, 0, 0] },
      110,
      450,
    ),
  ).toBe(false);
  expect(
    keepStreetStructureAcrossPartialRegion(
      point,
      { bounds: [451, 0, -3, 540, 20, 6], placement: [500, 10, 0] },
      110,
      450,
    ),
  ).toBe(false);
  expect(
    keepStreetStructureAcrossPartialRegion(point, { bounds: [75, 0, -3, 240, 20, 6] }, 110, 450),
  ).toBe(false);
  expect(
    keepStreetStructureAcrossPartialRegion(point, { bounds: [112, 0, -3, 240, 20, 6] }, 110, 450),
  ).toBe(true);
});

test("a partial region preserves authored water until its placement is covered", () => {
  const water: StreetChunk = {
    id: "reservoir",
    kind: "water",
    origin: [200, 0, 12],
    bounds: [-120, -60, 0, 120, 60, 0],
    vertices: new Float32Array(),
    indices: new Uint16Array(),
    inlandWater: { parts: [] },
  };
  const tile = residentStreetStructure(water)!;
  const keep = (x: number) => keepStreetStructureAcrossPartialRegion([x, 0], tile, 110, 450);
  // Even if the surface overlaps, the near catalog checks its anchor.
  expect(keep(0)).toBe(true);
  expect(keep(90)).toBe(false);
  expect(keep(-370)).toBe(true);
  expect(keep(-371)).toBe(false);
  // Ocean and preview surfaces have their own coverage and lifecycle.
  expect(residentStreetStructure({ ...water, inlandWater: undefined })).toBeUndefined();
  expect(residentStreetStructure({ ...water, foregroundPreview: true })).toBeUndefined();
});

test("a partial region preserves district skylines up to their own horizon", () => {
  const mesh: StreetChunk = {
    id: "district",
    kind: "skyline",
    origin: [800, 200, 0],
    bounds: [-900, -300, 0, 200, 100, 300],
    vertices: new Float32Array(),
    indices: new Uint16Array(),
  };
  const district = residentStreetStructure(mesh)!;
  const keep = (x: number, entry = district) =>
    keepStreetStructureAcrossPartialRegion([x, 0], entry, 110, 450);
  expect(keep(0)).toBe(true);
  expect(keep(1000 + skylineRadius)).toBe(true);
  expect(keep(1001 + skylineRadius)).toBe(false);
  const low = residentStreetStructure({ ...mesh, drawDistance: 600 })!;
  expect(keep(1600, low)).toBe(true);
  expect(keep(1601, low)).toBe(false);
  expect(residentStreetStructure({ ...mesh, foregroundPreview: true })).toBeUndefined();
  expect(residentStreetStructure({ ...mesh, vegetation: 100 })).toBeUndefined();
  expect(residentStreetStructure({ ...mesh, kind: "terrain" })).toBeUndefined();
});

test("in-flight detail shadows cover the visible foreground on elevated terrain", () => {
  const textureLimit = 1024;
  const shadows = new StreetShadows(null, false, textureLimit, "detail");
  const centers: number[][] = [];
  function update(pitchDown: number) {
    shadows.update(
      [0, 0, 0],
      [0, 0, 418],
      [0.6, 0, 0.8],
      1,
      0,
      1000,
      true,
      0,
      24,
      () => null,
      (center, _inside, _axes, target) => {
        expect(target.size).toBe(textureLimit);
        expect(target.detail).toBe(true);
        centers.push([...center]);
      },
      false,
      pitchDown,
    );
  }
  update(Math.PI / 4);
  update(Math.PI / 2);
  expect(centers).toEqual([
    [24, 0, -24],
    [0, 0, -24],
  ]);
});
