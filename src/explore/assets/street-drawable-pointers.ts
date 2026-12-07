export const system = 0x50000000,
  graphics = 0x60000000;
export function pointer(
  source: DataView,
  at: number,
  base: number,
  size: number,
  limit = source.byteLength,
) {
  const address = source.getBigUint64(at, true) - BigInt(base);
  if (address < 0n || address + BigInt(size) > BigInt(limit))
    throw new Error("Invalid tunnel drawable reference.");
  return Number(address);
}

export function systemReference(data: DataView, at: number, size: number) {
  if (at < 0 || at + 8 > data.byteLength) return -1;
  const offset = data.getUint32(at, true) - system;
  return offset >= 0 && offset + size <= data.byteLength && !data.getUint32(at + 4, true)
    ? offset
    : -1;
}
