export type ElevationGrid = {
  samples: Uint16Array;
  width: number;
  height: number;
  west: number;
  north: number;
  stepX: number;
  stepY: number;
  datum: number;
  metersPerUnit: number;
};

export function oceanConnectedSamples(
  heights: Uint16Array,
  width: number,
  height: number,
  threshold: number,
): Uint8Array {
  const connected = new Uint8Array(heights.length);
  const queue = new Uint32Array(heights.length);
  let read = 0;
  let write = 0;
  function mark(index: number) {
    if (connected[index] || heights[index] >= threshold) return;
    connected[index] = 1;
    queue[write++] = index;
  }
  for (let x = 0; x < width; x++) {
    mark(x);
    mark((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    mark(y * width);
    mark(y * width + width - 1);
  }
  while (read < write) {
    const index = queue[read++];
    const x = index % width;
    if (x > 0) mark(index - 1);
    if (x + 1 < width) mark(index + 1);
    if (index >= width) mark(index - width);
    if (index + width < heights.length) mark(index + width);
  }
  return connected;
}

export function refineCoastalElevation(
  overview: ElevationGrid,
  waterHeight: ElevationGrid,
  minimumDepth: number,
): Uint16Array {
  const { width, height, samples, west, north, stepX, stepY, datum, metersPerUnit } = overview;
  const native = waterHeight;
  const overviewCutoff = datum - minimumDepth / metersPerUnit;
  const nativeCutoff = native.datum - minimumDepth / native.metersPerUnit;
  const currentOcean = oceanConnectedSamples(samples, width, height, overviewCutoff);
  const nativeOcean = oceanConnectedSamples(
    native.samples,
    native.width,
    native.height,
    nativeCutoff,
  );
  const elevations = samples.slice();
  for (let y = 0; y < height; y++) {
    const sourceY = (native.north - (north - (y + 0.5) * stepY)) / native.stepY - 0.5;
    const row = Math.floor(sourceY);
    if (row < 0 || row + 1 >= native.height) continue;
    const down = sourceY - row;
    const first = row * native.width;
    for (let x = 0; x < width; x++) {
      const sourceX = (west + (x + 0.5) * stepX - native.west) / native.stepX - 0.5;
      const column = Math.floor(sourceX);
      if (column < 0 || column + 1 >= native.width) continue;
      const east = sourceX - column;
      const i = y * width + x;
      const nw = first + column;
      const ne = nw + 1;
      const sw = nw + native.width;
      const se = sw + 1;
      // Work on connected water and its edge cells. The height atlas can encode
      // the envelopes of raised bodies inland, so its hills are not a land replacement.
      if (
        !(
          currentOcean[i] ||
          (x > 0 && currentOcean[i - 1]) ||
          (x + 1 < width && currentOcean[i + 1]) ||
          (y > 0 && currentOcean[i - width]) ||
          (y + 1 < height && currentOcean[i + width]) ||
          nativeOcean[nw] ||
          nativeOcean[ne] ||
          nativeOcean[sw] ||
          nativeOcean[se]
        )
      )
        continue;
      const upper = native.samples[nw] * (1 - east) + native.samples[ne] * east;
      const lower = native.samples[sw] * (1 - east) + native.samples[se] * east;
      const source = upper * (1 - down) + lower * down;
      const meters = (source - native.datum) * native.metersPerUnit;
      const encoded = Math.min(65535, Math.max(0, Math.round(datum + meters / metersPerUnit)));
      if (encoded >= overviewCutoff) {
        // The atlas also stores tall envelopes above dry ground. Preserve the
        // overview terrain, and bring newly exposed banks up to sea level at most.
        if (samples[i] >= overviewCutoff) continue;
        elevations[i] = Math.min(datum, encoded);
      } else {
        elevations[i] = encoded;
      }
    }
  }
  return elevations;
}
