import { streetWorkerActivityTrace } from "../explore/inspection/street-pipeline-trace";
import { streetTerrainBcpack } from "../explore/streaming/street-capacity-constants";

type Decoder = {
  memory: WebAssembly.Memory;
  prepare_input: (size: number) => number;
  decode_bc1: (size: number) => number;
  decode_bc7?: (size: number) => number;
};

export const bcpackBc7MaximumBytes = 2048 * 2048;

let decoder: Promise<Decoder | null> | undefined;

export type BcpackCodec = "BC1" | "BC7";
export type BcpackExecutor = (
  bytes: Uint8Array,
  expected: number,
  codec: BcpackCodec,
) => Promise<Uint8Array<ArrayBuffer> | null | undefined>;
let terrainBcpackExecutor: BcpackExecutor | undefined;

export function setTerrainBcpackExecutor(executor: BcpackExecutor) {
  terrainBcpackExecutor = executor;
}

async function loadDecoder() {
  const trace = streetWorkerActivityTrace;
  const end = trace?.enabled ? trace("Initialize BCPack decoder", "WASM module") : undefined;
  try {
    const response = await fetch(new URL("./bcpack-decode.wasm", import.meta.url));
    if (!response.ok) return null;
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
    return instance.exports as unknown as Decoder;
  } finally {
    end?.();
  }
}

export async function decodeBcpackLocally(bytes: Uint8Array, expected: number, codec: BcpackCodec) {
  const wasm = await (decoder ??= loadDecoder().catch(() => null));
  if (!wasm) return undefined;
  const trace = streetWorkerActivityTrace;
  const end = trace?.enabled ? trace("Expand BCPack page", `${codec} · ${expected} B`) : undefined;
  try {
    const input = wasm.prepare_input(bytes.length);
    if (!input) return null;
    new Uint8Array(wasm.memory.buffer, input, bytes.length).set(bytes);
    const output = codec === "BC1" ? wasm.decode_bc1(expected) : wasm.decode_bc7?.(expected);
    return output ? new Uint8Array(wasm.memory.buffer, output, expected).slice() : null;
  } catch {
    return null;
  } finally {
    end?.();
  }
}

async function decodeBcpack(bytes: Uint8Array, expected: number, codec: BcpackCodec) {
  if (terrainBcpackExecutor && expected >= streetTerrainBcpack.minimumOutputBytes) {
    const decoded = await terrainBcpackExecutor(bytes, expected, codec);
    if (decoded !== undefined) return decoded;
  }
  return (await decodeBcpackLocally(bytes, expected, codec)) ?? null;
}

export function decodeBcpackBc1(bytes: Uint8Array, expected: number) {
  return decodeBcpack(bytes, expected, "BC1");
}

export function decodeBcpackBc7(bytes: Uint8Array, expected: number) {
  return decodeBcpack(bytes, expected, "BC7");
}
