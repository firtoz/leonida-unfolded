import { expect, test } from "bun:test";
import { zlibSync } from "fflate";
import { view } from "../src/archives/archive";
import { Archive } from "../src/archives/archive.disk";
import { bc1, mipRecords } from "../src/textures/texture";
import { loadPack, readMip } from "../src/textures/texture-pack.disk";
import { readPoolBc1 } from "../src/textures/texture-pool-blocks";

function solid(bytes: number, color: number) {
  const data = new Uint8Array(bytes);
  const blocks = view(data);
  for (let at = 0; at < bytes; at += 8) blocks.setUint16(at, color, true);
  return data;
}

// Two BC1 textures. The first has a packed 64px tail, a compressed 128px
// level and a raw 256px level. The second ends at the file sentinel.
async function fixture(fault?: "short tail" | "empty compressed" | "short raw") {
  const middle = zlibSync(solid(8192, 0x07e0));
  const tail = 512,
    green = tail + 4096,
    red = green + 256,
    blue = red + 32768;
  const bytes = new Uint8Array(blue + 8192);
  const header = view(bytes);
  bytes.set(new TextEncoder().encode("RDS5"));
  header.setUint32(4, 6, true);
  function row(index: number, offset: number, page: number, codec = 0, padding = 0) {
    header.setBigUint64(
      24 + 8 * index,
      BigInt(offset / 256) |
        (BigInt(codec) << 24n) |
        (BigInt(page) << 30n) |
        (BigInt(padding) << 52n),
      true,
    );
  }
  row(0, tail, 0, 0, fault === "short tail" ? 1 : 0);
  row(1, green, 1, 0x20, fault === "empty compressed" ? 256 : 256 - middle.length);
  row(2, red, 3, 0, fault === "short raw" ? 1 : 0);
  row(3, blue, 11);
  row(4, bytes.length, 13);
  bytes.set(new TextEncoder().encode("ETPF"), 256);
  header.setUint32(260, 0x27a, true);
  header.setUint32(264, 2, true);
  for (const [i, side, levels, page] of [
    [0, 256, 3, 0],
    [1, 128, 1, 11],
  ]) {
    const at = 272 + i * 16;
    header.setUint32(at, (side - 1) | ((side - 1) << 14) | ((levels - 1) << 28), true);
    header.setUint32(at + 4, 1 | (72 << 3) | (1 << 21) | (2 << 24), true);
    header.setUint32(at + 8, page, true);
    header.setBigUint64(304 + i * 8, BigInt(i + 1), true);
  }
  bytes.set(solid(2048, 0xffff), tail + 2048);
  bytes.fill(0xa5, green, red);
  bytes.set(middle, green);
  bytes.set(solid(32768, 0xf800), red);
  bytes.set(solid(8192, 0x001f), blue);
  return loadPack(new Archive("synthetic.ttpf", new Blob([bytes])));
}

test("standalone BC1 mips match the pool ranges across padding and at EOF", async () => {
  const pack = await fixture();
  for (const [index, side, offset, rgb] of [
    [0, 128, 4608, [0, 255, 0]],
    [0, 256, 4864, [255, 0, 0]],
    [1, 128, 37632, [0, 0, 255]],
  ] as const) {
    const texture = pack.descriptors[index];
    const mip = await readMip(pack, texture, side);
    expect([mip?.side, mip?.offset]).toEqual([side, offset]);
    const image = bc1(mip!.data, side, side);
    expect([...image.rgba.slice(0, 4)]).toEqual([...rgb, 255]);
    expect(await readPoolBc1(pack, texture, side, false)).toEqual(image);
  }
});

test("the packed tail stays separate from the standalone BC1 rows", async () => {
  const pack = await fixture();
  const texture = pack.descriptors[0];
  expect(mipRecords(pack, texture).map((row) => row.side)).toEqual([128, 256]);
  const tail = await readPoolBc1(pack, texture, 64, false);
  expect([tail?.width, tail?.height]).toEqual([64, 64]);
  expect([...tail!.rgba.slice(-4)]).toEqual([255, 255, 255, 255]);
  expect(await readPoolBc1(pack, texture, 32, false)).toBeNull();
});

test("a short tail cannot borrow bytes from the next level", async () => {
  const pack = await fixture("short tail");
  const texture = pack.descriptors[0];
  expect(await readPoolBc1(pack, texture, 64, false)).toBeNull();
  expect((await readMip(pack, texture, 128))?.side).toBe(128);
});

test("a short raw row falls back within its descriptor without reading the short range", async () => {
  const pack = await fixture("short raw");
  const texture = pack.descriptors[0];
  expect(mipRecords(pack, texture).map((row) => row.side)).toEqual([128]);
  const before = pack.source.bytesRead;
  const mip = await readMip(pack, texture, 256);
  expect([mip?.side, mip?.stream]).toEqual([128, 1]);
  expect(pack.source.bytesRead - before).toBe(256 - pack.padding[1]);
});

test("padding cannot consume the entire compressed mip", async () => {
  const pack = await fixture("empty compressed");
  const texture = pack.descriptors[0];
  expect(mipRecords(pack, texture).map((row) => row.side)).toEqual([256]);
  expect((await readMip(pack, texture, 128))?.side).toBe(256);
});
