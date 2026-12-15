import { streetOceanSpectrum } from "./street-water-constants";

const {
  side: N,
  slopeChannels,
  phaseStepMs,
  coefficientWords,
  phaseFractionBits,
} = streetOceanSpectrum;
const count = N * N;

export type StreetOceanBand = {
  h0r: Float64Array;
  h0i: Float64Array;
  frequencies: Float64Array;
  gradientScale: number;
};

export type StreetOceanSeed = {
  coefficients: Uint32Array<ArrayBuffer>;
  gradients: number[];
};

// Keep a fractional turn per simulation step. A float clock loses the
// difference between adjacent phases in long sessions. The extra low bits
// keep accumulated phase error below one ten-thousandth of a radian even
// after 2^32 steps. No per-frame CPU trigonometry or phase upload is needed.
export function packOceanSpectrum(
  bands: readonly StreetOceanBand[],
  conversion: number,
): StreetOceanSeed {
  const coefficients = new Uint32Array(bands.length * count * coefficientWords);
  const complex = new Float32Array(coefficients.buffer);
  const fraction = 2 ** phaseFractionBits;
  const turns = (phaseStepMs * conversion) / (2 * Math.PI);
  let at = 0;
  for (const { h0r, h0i, frequencies } of bands) {
    for (let i = 0; i < count; i++, at += coefficientWords) {
      complex[at] = h0r[i];
      complex[at + 1] = h0i[i];
      const rate = Math.round(((frequencies[i] * turns) % 1) * 2 ** 32 * fraction);
      coefficients[at + 2] = Math.floor(rate / fraction);
      coefficients[at + 3] = rate % fraction;
    }
  }
  return { coefficients, gradients: bands.map((band) => band.gradientScale) };
}

const reversed = Uint16Array.from({ length: N }, (_, i) => {
  let value = 0;
  for (let bit = 1; bit < N; bit *= 2) {
    value = (value << 1) | (i & 1);
    i >>= 1;
  }
  return value;
});
const butterflies = Array.from({ length: Math.log2(N) }, (_, level) => {
  const span = 2 << level,
    half = span / 2;
  return {
    span,
    half,
    cos: Float64Array.from({ length: half }, (_, lane) => Math.cos((2 * Math.PI * lane) / span)),
    sin: Float64Array.from({ length: half }, (_, lane) => Math.sin((2 * Math.PI * lane) / span)),
  };
});
function inverseFFT(real: Float64Array, imag: Float64Array) {
  for (let i = 1; i < N; i++) {
    const j = reversed[i];
    if (i >= j) continue;
    const r = real[j],
      im = imag[j];
    real[j] = real[i];
    imag[j] = imag[i];
    real[i] = r;
    imag[i] = im;
  }
  for (const { span, half, cos, sin } of butterflies)
    for (let lane = 0; lane < half; lane++) {
      const c = cos[lane],
        s = sin[lane];
      for (let a = lane; a < N; a += span) {
        const b = a + half,
          tr = real[b] * c - imag[b] * s,
          ti = real[b] * s + imag[b] * c;
        real[b] = real[a] - tr;
        imag[b] = imag[a] - ti;
        real[a] += tr;
        imag[a] += ti;
      }
    }
}

// Double precision worker path for WebGL and devices without the compute pass.
export function createOceanFrames(bands: readonly StreetOceanBand[], conversion: number) {
  const real = new Float64Array(count),
    imag = new Float64Array(count),
    colReal = new Float64Array(N),
    colImag = new Float64Array(N);
  return (ticks: number) => {
    const frame = new Float32Array(count * slopeChannels * bands.length);
    for (let band = 0; band < bands.length; band++) {
      const { h0r, h0i, frequencies, gradientScale } = bands[band];
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          const mirror = x === 0 || y === 0 ? -1 : (N - y) * N + (N - x);
          const i = y * N + x;
          const mirrorRe = mirror < 0 ? 0 : h0r[mirror],
            mirrorIm = mirror < 0 ? 0 : h0i[mirror];
          const omega = frequencies[i];
          const angle = ticks * conversion * omega,
            c = Math.cos(angle),
            s = Math.sin(angle);
          real[i] = (h0r[i] + mirrorRe) * c - (h0i[i] + mirrorIm) * s;
          imag[i] = (h0r[i] - mirrorRe) * s + (h0i[i] - mirrorIm) * c;
        }
      for (let y = 0; y < N; y++)
        inverseFFT(real.subarray(y * N, (y + 1) * N), imag.subarray(y * N, (y + 1) * N));
      for (let x = 0; x < N; x++) {
        for (let y = 0; y < N; y++) {
          colReal[y] = real[y * N + x];
          colImag[y] = imag[y * N + x];
        }
        inverseFFT(colReal, colImag);
        for (let y = 0; y < N; y++) real[y * N + x] = (x + y) & 1 ? -colReal[y] : colReal[y];
      }
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          const dy =
            0.5 *
            gradientScale *
            (real[((y + 1) & (N - 1)) * N + x] - real[((y - 1) & (N - 1)) * N + x]);
          const dx =
            0.5 *
            gradientScale *
            (real[y * N + ((x + 1) & (N - 1))] - real[y * N + ((x - 1) & (N - 1))]);
          const at = (band * count + y * N + x) * slopeChannels;
          frame[at] = dx;
          frame[at + 1] = dy;
        }
    }
    return frame;
  };
}
