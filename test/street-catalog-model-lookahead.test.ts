import { expect, test } from "bun:test";
import { zlibSync } from "fflate";
import { Archive } from "../src/archives/archive.disk";
import { view } from "../src/archives/archive";
import { scanStreetSegment } from "../src/explore/index/street-index-scan";

test("lookahead reads ahead while preserving every ordered model and range", async () => {
  const bytes = new Uint8Array(9 * 1024 * 1024);
  const members = Array.from({ length: 5 }, (_, index) => {
    const metadata = new Uint8Array(96);
    view(metadata).setBigUint64(8, 0x50000040n, true);
    metadata.set(new TextEncoder().encode(`veg_window_${index}.#dr\0`), 0x40);
    const encoded = zlibSync(metadata);
    const offset = index * 2 * 1024 * 1024 + 4096 + 16;
    const end = Math.ceil((offset + encoded.length) / 16) * 16;
    bytes.set(encoded, offset);
    return { offset, end, chunks: [end - offset] };
  });
  const read = (archive: Archive, ahead = false) =>
    scanStreetSegment(archive, 0, () => true, "full", members, undefined, { readAhead: ahead });
  const file = new Blob([bytes]);
  const expected = await read(new Archive("sequential", file));
  expect(expected.models.map(({ name }) => name)).toEqual(
    members.map((_, index) => `veg_window_${index}`),
  );

  const archive = new Archive("read ahead", file);
  const readBytes = archive.read.bind(archive);
  const started: number[] = [];
  const first = Promise.withResolvers<void>();
  const third = Promise.withResolvers<void>();
  archive.read = async (offset, length) => {
    started.push(offset);
    if (started.length === 1) await first.promise;
    if (started.length === 3) third.resolve();
    return readBytes(offset, length);
  };
  const result = read(archive, true);
  await third.promise;
  expect(started).toEqual(members.slice(0, 3).map(({ offset }) => offset - 16));
  first.resolve();
  expect(await result).toEqual(expected);
});
