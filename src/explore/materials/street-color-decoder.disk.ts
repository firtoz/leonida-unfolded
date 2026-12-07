type ColorDecoder = {
  memory: WebAssembly.Memory;
  input: () => number;
  output: () => number;
  decode_bc3: (width: number, height: number) => void;
  decode_bc7: (width: number, height: number) => void;
};

let decoder: Promise<ColorDecoder> | undefined;
async function colorDecoder() {
  const response = await fetch(new URL("./night-decode.wasm", import.meta.url));
  if (!response.ok) throw new Error("Material decoder could not load");
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
  return instance.exports as unknown as ColorDecoder;
}

export function getColorDecoder() {
  return (decoder ??= colorDecoder());
}
