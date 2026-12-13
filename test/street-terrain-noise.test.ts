import { expect, test } from "bun:test";
import { view } from "../src/archives/archive";
import { blockOffset } from "../src/textures/texture";
import { terrainVegetationNoise as field } from "../src/explore/materials/street-material-constants";
import { readTerrainNoise } from "../src/explore/materials/street-terrain-noise.disk";
import { streetTerrainNoise } from "../src/explore/webgpu/street-webgpu-constants";

function dictionary() {
  const metadata = new Uint8Array(256);
  const header = view(metadata);
  const descriptor = 0x50;
  header.setUint32(0x30, 0x50000040, true);
  header.setUint16(0x38, 1, true);
  header.setUint32(0x40, 0x50000000 + descriptor, true);
  header.setUint32(descriptor + 8, 4096, true);
  header.setUint32(descriptor + 0x18, 0x60001000, true);
  header.setUint32(descriptor + 0x30, 0x500000a0, true);
  header.setUint16(descriptor + 0x38, 256, true);
  header.setUint16(descriptor + 0x3a, 256, true);
  header.setUint16(descriptor + 0x3c, 1, true);
  metadata.set([1, 98, 5], descriptor + 0x3e);
  metadata.set(new TextEncoder().encode(field.name), 0xa8);
  return { metadata, descriptor };
}

test("the terrain weather field uploads linear RGBA bytes from the requested tile", async () => {
  const { metadata } = dictionary();
  const page = new Uint8Array(65536);
  // Constant BC7 mode 6 with unequal channels and no sRGB conversion.
  page.set([192, 223, 79, 34, 73, 36, 254, 127], blockOffset(29, 15, 64, 16));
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
    const data = await readTerrainNoise({
      metadata,
      async readSlice(start, end) {
        expect([start, end]).toEqual([4096, 4096 + page.byteLength]);
        return page;
      },
    });
    expect(data?.byteLength).toBe(streetTerrainNoise.bytes);
    const offset = (60 * 256 + 116) * 4;
    expect([...data!.slice(offset, offset + 4)]).toEqual([126, 36, 18, 254]);
    expect(data![offset - 4]).toBe(0);
  } finally {
    globalThis.fetch = original;
  }
});

test("a short page or incompatible weather texture is never uploaded", async () => {
  const { metadata, descriptor } = dictionary();
  let reads = 0;
  const readSlice = async () => {
    reads++;
    return new Uint8Array(65535);
  };
  expect(await readTerrainNoise({ metadata, readSlice })).toBeUndefined();
  metadata[descriptor + 0x3f] = 99;
  expect(await readTerrainNoise({ metadata, readSlice })).toBeUndefined();
  metadata[descriptor + 0x3f] = 98;
  view(metadata).setUint16(descriptor + 0x38, 512, true);
  expect(await readTerrainNoise({ metadata, readSlice })).toBeUndefined();
  expect(reads).toBe(1);
});
