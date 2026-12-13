import { blockOffset } from "../../textures/texture";

export const streetColorBlockLayouts = {
  bc1Tile: { width: 32, height: 16, blockBytes: 8 },
  bc7Tile: { width: 16, height: 16, blockBytes: 16, mapped: false },
  bc7MappedTile: { width: 16, height: 16, blockBytes: 16, mapped: true },
  bc7LinearTile: { width: 16, height: 16, blockBytes: 16, mapped: false },
  bc7Page: { width: 64, height: 64, blockBytes: 16 },
} as const;
export type StreetColorBlockLayout = keyof typeof streetColorBlockLayouts;

export const bc7Order = Uint8Array.from({ length: 256 }, (_, i) => {
  const x = i % 16,
    y = i >> 4;
  return (
    (x & 1) |
    ((y & 1) << 1) |
    ((x & 2) << 1) |
    ((y & 6) << 2) |
    ((x & 4) << 3) |
    ((y & 8) << 3) |
    ((x & 8) << 4)
  );
});
export const bc7LinearOrder = Uint8Array.from({ length: 256 }, (_, i) => {
  const x = i % 16,
    y = i >> 4;
  return (
    (y & 3) | ((x & 3) << 2) | ((y & 4) << 2) | ((x & 4) << 3) | ((y & 8) << 3) | ((x & 8) << 4)
  );
});
export const bc7Tile64KOffsets = Uint16Array.from({ length: 4096 }, (_, block) => {
  const order = [0, 6, 1, 7, 8, 2, 9, 3, 10, 4, 11, 5];
  let address = 0;
  for (let i = 0; i < order.length; i++) address |= ((block >> order[i]) & 1) << i;
  return address * 16;
});

export function streetColorBlockOrder(layout: StreetColorBlockLayout) {
  const { width, height, blockBytes } = streetColorBlockLayouts[layout];
  return Uint32Array.from({ length: width * height }, (_, i) => {
    if (layout === "bc1Tile")
      return blockOffset(i % width, Math.floor(i / width), width, 8) / blockBytes;
    if (layout === "bc7LinearTile") return bc7LinearOrder[i];
    if (layout === "bc7Page") return bc7Tile64KOffsets[i] / blockBytes;
    return bc7Order[i];
  });
}

// Complete 64 KiB pages are row-major. Their internal 4 KiB tiles are swizzled.
// Only select the two-page mip here. Partial pages can have padded rows.
const tiledBc7Mode = 0x31b;
const pageTileMode = 0;
export function isBc7PagePair(
  mode: number,
  tileMode: number,
  width: number,
  height: number,
  bytes: number,
) {
  const page = streetColorBlockLayouts.bc7Page;
  const side = page.width * 4;
  return (
    mode === tiledBc7Mode &&
    tileMode === pageTileMode &&
    Math.min(width, height) === side &&
    Math.max(width, height) === 2 * side &&
    bytes === 2 * page.width * page.height * page.blockBytes
  );
}
