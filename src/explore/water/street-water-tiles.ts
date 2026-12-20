import { makeProgram } from "../../map/view-gl";
import type { OpticsSurface, StreetWaterOptics } from "./street-water-optics";
import type { WaterTileDictionary } from "./street-water-resource";
import { waterFingerprintChannels } from "./street-water-constants";

export const tileSide = 128;
export const mapBytes = tileSide * tileSide;
export type Resource = { metadata: number; offset: number };
export type WaterTileSource = (current: () => boolean) => AsyncIterable<WaterTileDictionary>;
export type StreetWaterTileIndex = {
  bounds: StreetWaterOptics["bounds"];
  tileSize: number;
  offsets: Float64Array;
};
export type Match = { ordinal: number; cell: number };
export type WaterFingerprintInput = { source: OpticsSurface; columns: number; rows: number };

export function inferWaterTileOrder(
  resources: readonly Resource[],
  cells: number,
  matches: readonly Match[],
) {
  // Local tiles form consecutive archive runs whose order is independently
  // checked against spatial fingerprints from both global textures.
  if (
    resources.some(
      (resource, i) =>
        i > 0 &&
        (resource.metadata <= resources[i - 1].metadata ||
          resource.metadata - resources[i - 1].metadata > 64 * 1024),
    )
  )
    return;
  const runs = new Map<number, number[]>();
  for (const { ordinal, cell } of matches) {
    const delta = cell - ordinal,
      previous = runs.get(delta) ?? [];
    previous.push(ordinal);
    runs.set(delta, previous);
  }
  const ranked = [...runs]
    .filter(([, hits]) => hits.length >= 3)
    .sort((a, b) => b[1].length - a[1].length);
  const primary = ranked[0];
  if (
    !primary ||
    primary[0] < 0 ||
    primary[1].length < 6 ||
    Math.max(...primary[1]) - Math.min(...primary[1]) < resources.length * 0.35
  )
    return;
  const offsets = new Float64Array(cells);
  const last = Math.min(resources.length, cells - primary[0]);
  for (let i = 0; i < last; i++) offsets[i + primary[0]] = resources[i].offset;
  if (last < resources.length) {
    const secondary = ranked.find(
      ([delta, hits]) =>
        delta !== primary[0] &&
        hits.every((i) => i >= last) &&
        last + delta >= 0 &&
        last + delta < primary[0],
    );
    if (secondary) {
      for (let i = last; i < resources.length && i + secondary[0] < primary[0]; i++)
        offsets[i + secondary[0]] = resources[i].offset;
    }
  }
  return offsets;
}

export function channelsDistance(a: Float32Array, ia: number, b: Float32Array, ib: number) {
  let sum = 0;
  for (let c = 0; c < waterFingerprintChannels; c++) sum += (a[ia + c] - b[ib + c]) ** 2;
  return Math.sqrt(sum / waterFingerprintChannels);
}

function features(pixels: Float32Array, columns: number, rows: number) {
  const output = new Float32Array(columns * rows * waterFingerprintChannels);
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < columns; col++)
      for (let y = 0; y < 4; y++)
        for (let x = 0; x < 4; x++) {
          const source = ((row * 4 + y) * columns * 4 + col * 4 + x) * 4;
          const target = (row * columns + col) * waterFingerprintChannels + (y * 4 + x) * 3;
          output.set(pixels.subarray(source, source + 3), target);
        }
  return output;
}

const vertex = `#version 300 es
void main(){
  vec2 uv=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
  gl_Position=vec4(2.0*uv-1.0,0.0,1.0);
}`;
const fragment = `#version 300 es
precision highp float;
uniform highp sampler2D source;
uniform int stepSize;
out vec4 color;
void main(){
  ivec2 start=ivec2(gl_FragCoord.xy)*stepSize*4;
  vec3 sum=vec3(0.0);
  for(int y=0;y<4;y++)for(int x=0;x<4;x++){
    vec3 value=texelFetch(source,start+ivec2(x,y)*stepSize+stepSize/2,0).rgb;
    sum+=log(1.0+300.0*clamp(value,0.0,1.5));
  }
  color=vec4(sum/16.0,1.0);
}`;

export function fingerprints(inputs: WaterFingerprintInput[]) {
  if (typeof OffscreenCanvas === "undefined") return;
  const gl = new OffscreenCanvas(1, 1).getContext("webgl2", { antialias: false, depth: false });
  if (!gl) return;
  try {
    const bc = gl.getExtension("EXT_texture_compression_bptc");
    if (!bc || !gl.getExtension("EXT_color_buffer_float")) return;
    const program = makeProgram(gl, vertex, fragment),
      framebuffer = gl.createFramebuffer();
    const source = gl.createTexture(),
      target = gl.createTexture();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.useProgram(program);
    const step = gl.getUniformLocation(program, "stepSize");
    const results = [];
    for (const { source: surface, columns, rows } of inputs) {
      const width = columns * 4,
        height = rows * 4;
      const scale = surface.width / width;
      if (scale !== surface.height / height || scale % 4 !== 0) return;
      gl.bindTexture(gl.TEXTURE_2D, target);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return;
      gl.bindTexture(gl.TEXTURE_2D, source);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.compressedTexImage2D(
        gl.TEXTURE_2D,
        0,
        bc.COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT,
        surface.width,
        surface.height,
        0,
        surface.bytes,
      );
      gl.uniform1i(step, scale / 4);
      gl.viewport(0, 0, width, height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const pixels = new Float32Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, pixels);
      if (gl.getError() !== gl.NO_ERROR) return;
      results.push(features(pixels, columns, rows));
    }
    return results;
  } finally {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

export function placeTile(
  bytes: Uint8Array,
  atlas: Uint8Array,
  pitch: number,
  col: number,
  row: number,
) {
  const blockRows = tileSide / 4,
    slice = blockRows * 16;
  for (let y = 0; y < blockRows; y++)
    atlas.set(
      bytes.subarray(y * slice, (y + 1) * slice),
      ((row * blockRows + y) * pitch + col) * slice,
    );
}
