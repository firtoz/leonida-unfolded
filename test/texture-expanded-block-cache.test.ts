import { expect, test } from "bun:test";
import { TextureExpandedBlockCache } from "../src/textures/texture-expanded-block-cache";

test("duplicate expansions share work and return separately transferable buffers", async () => {
  const cache = new TextureExpandedBlockCache(64);
  const file = new File([], "textures");
  const pending = Promise.withResolvers<Uint8Array<ArrayBuffer>>();
  let expansions = 0;
  const read = () =>
    cache.read(file, 0, 2, 4, 4, "BC1", () => {
      expansions++;
      return pending.promise;
    });
  const a = read();
  const b = read();
  const pixels = Uint8Array.of(13, 11, 7, 5);
  pending.resolve(pixels);
  const [left, right] = await Promise.all([a, b]);
  expect(expansions).toBe(1);
  expect(left).toEqual(pixels);
  expect(right).toEqual(pixels);
  expect(left?.buffer).not.toBe(right?.buffer);
  expect(left?.buffer).not.toBe(pixels.buffer);
  structuredClone(left, { transfer: [left!.buffer as ArrayBuffer] });
  right![1] = 0;
  expect(await read()).toEqual(pixels);
  expect(expansions).toBe(1);
});

test("file and codec select expansions independently and eviction is least recently used", async () => {
  const cache = new TextureExpandedBlockCache(10);
  const file = new File([], "textures");
  const other = new File([], "textures");
  let expansions = 0;
  const read = (source: File, codec: 4 | 28, offset = 0) =>
    cache.read(source, offset, 2, 4, codec, codec === 4 ? "BC1" : "BC7", async () =>
      Uint8Array.of(++expansions, 0, 0, 0),
    );
  expect((await read(file, 4))?.[0]).toBe(1);
  expect((await read(file, 28))?.[0]).toBe(2);
  expect((await read(file, 4))?.[0]).toBe(1);
  expect((await read(other, 4))?.[0]).toBe(3);
  expect((await read(file, 4))?.[0]).toBe(1);
  expect((await read(file, 28))?.[0]).toBe(4);
  expect((await read(file, 28, 4))?.[0]).toBe(5);
});

test("active reservations bound admission and failed results can be retried", async () => {
  const cache = new TextureExpandedBlockCache(10);
  const file = new File([], "textures");
  const pending = Promise.withResolvers<Uint8Array<ArrayBuffer>>();
  const first = cache.read(file, 0, 3, 5, 4, "BC1", () => pending.promise);
  let secondExpansions = 0;
  const readSecond = () =>
    cache.read(file, 1, 2, 3, 4, "BC1", async () => {
      secondExpansions++;
      return new Uint8Array(3);
    });
  await Promise.all([readSecond(), readSecond()]);
  expect(secondExpansions).toBe(2);
  pending.reject(new Error("Archive read failed"));
  await expect(first).rejects.toThrow("Archive read failed");
  await Promise.all([readSecond(), readSecond()]);
  expect(secondExpansions).toBe(3);
  expect(await cache.read(file, 0, 3, 5, 4, "BC1", async () => null)).toBeNull();
  expect(await cache.read(file, 0, 3, 5, 4, "BC1", async () => new Uint8Array(5))).toHaveLength(5);
});
