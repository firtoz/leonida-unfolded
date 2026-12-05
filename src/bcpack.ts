type Decoder = {
  memory: WebAssembly.Memory;
  prepare_input: (size: number) => number;
  decode_bc1: (size: number) => number;
  decode_bc7: (size: number) => number;
};

export const bcpackBc7MaximumBytes = 2048 * 2048;

let decoder: Promise<Decoder | null> | undefined;

async function loadDecoder() {
  const response = await fetch(new URL("./bcpack-decode.wasm", import.meta.url));
  if (!response.ok) return null;
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
  return instance.exports as unknown as Decoder;
}

async function decodeBcpack(
  bytes: Uint8Array,
  expected: number,
  codec: "decode_bc1" | "decode_bc7",
) {
  const wasm = await (decoder ??= loadDecoder().catch(() => null));
  if (!wasm) return null;
  try {
    const input = wasm.prepare_input(bytes.length);
    if (!input) return null;
    new Uint8Array(wasm.memory.buffer, input, bytes.length).set(bytes);
    const output = wasm[codec](expected);
    return output ? new Uint8Array(wasm.memory.buffer, output, expected).slice() : null;
  } catch {
    return null;
  }
}

export function decodeBcpackBc1(bytes: Uint8Array, expected: number) {
  return decodeBcpack(bytes, expected, "decode_bc1");
}

export function decodeBcpackBc7(bytes: Uint8Array, expected: number) {
  return decodeBcpack(bytes, expected, "decode_bc7");
}
