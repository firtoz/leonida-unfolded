export const streetWaveFieldSide = 128;
const size = streetWaveFieldSide;

// A periodic height field with independent phases. Keep longer waves
// directionally aligned and allow short ripples to mingle across them.
export function waveSlopes() {
  const tau = Math.PI * 2;
  const east = new Float32Array(size * size),
    north = new Float32Array(size * size);
  let seed = 0x5f8276a3;
  const random = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  const used = new Set<string>();
  const slopeX = new Float64Array(size),
    slopeY = new Float64Array(size);
  for (let i = 0; i < 36; i++) {
    const short = i >= 12;
    const angle = 0.34 + (random() - 0.5) * (short ? 2.9 : 1.2);
    const frequency = (short ? 6 : 1.9) + random() * (short ? 18 : 6.5);
    const x = Math.round(Math.cos(angle) * frequency),
      y = Math.round(Math.sin(angle) * frequency);
    const key = x + "," + y;
    if (used.has(key)) continue;
    used.add(key);
    const length = Math.hypot(x, y),
      phase = random() * tau;
    const noise = (0.5 + 0.5 * random()) / Math.sqrt(length);
    const dx = (x / length) * noise,
      dy = (y / length) * noise;
    // Integer frequencies only sample phases on the grid of a single period.
    // A power-of-two mask wraps negative frequencies as well as positive ones.
    for (let step = 0; step < size; step++) {
      const gradient = Math.cos(phase + (tau * step) / size);
      slopeX[step] = gradient * dx;
      slopeY[step] = gradient * dy;
    }
    accumulateWaveSlopes(east, north, slopeX, slopeY, x, y);
  }
  let energy = 0;
  for (let at = 0; at < east.length; at++) energy += east[at] ** 2 + north[at] ** 2;
  const gain = 44 / Math.sqrt(energy / east.length);
  const output = new Uint8Array(east.length * 2);
  for (let at = 0; at < east.length; at++) {
    output[at * 2] = Math.max(0, Math.min(255, Math.round(128 + east[at] * gain)));
    output[at * 2 + 1] = Math.max(0, Math.min(255, Math.round(128 + north[at] * gain)));
  }
  return output;
}

function accumulateWaveSlopes(
  east: Float32Array,
  north: Float32Array,
  slopeX: Float64Array,
  slopeY: Float64Array,
  x: number,
  y: number,
) {
  for (let row = 0; row < size; row++) {
    let phase = (row * y) & (size - 1);
    const end = (row + 1) * size;
    for (let at = row * size; at < end; at++) {
      east[at] += slopeX[phase];
      north[at] += slopeY[phase];
      phase = (phase + x) & (size - 1);
    }
  }
}

export function createStreetWaveTexture(gl: WebGL2RenderingContext) {
  const texture = gl.createTexture();
  if (!texture) return;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, size, size, 0, gl.RG, gl.UNSIGNED_BYTE, waveSlopes());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.generateMipmap(gl.TEXTURE_2D);
  return texture;
}
