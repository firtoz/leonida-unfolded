import { expect, test } from "bun:test";
import type {
  StreetOceanReply,
  StreetOceanSource,
} from "../src/explore/water/street-ocean.disk.worker";
import {
  createOceanFrames,
  packOceanSpectrum,
  type StreetOceanBand,
} from "../src/explore/water/street-ocean-fft";
import { StreetOceanWaves } from "../src/explore/water/street-ocean-waves";
import { streetOceanSpectrum } from "../src/explore/water/street-water-constants";

const { side, phaseStepMs, coefficientWords } = streetOceanSpectrum;
const conversion = Math.fround(0.001);
const tau = 2 * Math.PI;
const length = side * side;

function band(): StreetOceanBand {
  return {
    h0r: new Float64Array(length),
    h0i: new Float64Array(length),
    frequencies: new Float64Array(length),
    gradientScale: 0.375,
  };
}

test("ocean worker preserves the phase, scale and wrapping of one analytic mode", () => {
  const input = band();
  const kx = 7,
    ky = 3;
  const at = (side / 2 + ky) * side + side / 2 + kx;
  const mirror = (side / 2 - ky) * side + side / 2 - kx;
  input.h0r[at] = 1;
  input.frequencies[at] = input.frequencies[mirror] = 2.25;
  const ticks = 13 * phaseStepMs;
  const actual = createOceanFrames([input], conversion)(ticks);
  for (const [x, y] of [
    [0, 0],
    [side - 1, side - 1],
    [0, 95],
    [17, 0],
    [13, 41],
  ]) {
    const angle = ticks * conversion * input.frequencies[at] + (tau * (x * kx + y * ky)) / side;
    const dy = -2 * input.gradientScale * Math.sin(angle);
    const start = 2 * (y * side + x);
    expect(actual[start]).toBeCloseTo(dy * Math.sin((tau * kx) / side), 6);
    expect(actual[start + 1]).toBeCloseTo(dy * Math.sin((tau * ky) / side), 6);
  }
});

test("packed ocean phase remains precise across whole turns and high step words", () => {
  const input = band();
  input.h0r[0] = 0.31;
  input.h0i[0] = -0.27;
  input.frequencies.set([0.5, 6.2, 31.99, 72.4]);
  const { coefficients, gradients } = packOceanSpectrum([input], conversion);
  expect(gradients).toEqual([input.gradientScale]);
  const values = new Float32Array(coefficients.buffer);
  expect(values[0]).toBe(Math.fround(input.h0r[0]));
  expect(values[1]).toBe(Math.fround(input.h0i[0]));
  for (let i = 0; i < 4; i++) {
    const rate =
      (BigInt(coefficients[i * coefficientWords + 2]) << 16n) +
      BigInt(coefficients[i * coefficientWords + 3]);
    for (const step of [0, 1, 36000, 864000, 2 ** 32 - 1, 2 ** 32, 2 ** 32 + 1]) {
      const expected = step * phaseStepMs * conversion * input.frequencies[i];
      const actual = (Number(BigInt.asIntN(32, (rate * BigInt(step)) >> 16n)) * tau) / 2 ** 32;
      expect(Math.abs(Math.sin(actual) - Math.sin(expected))).toBeLessThan(0.0001);
      expect(Math.abs(Math.cos(actual) - Math.cos(expected))).toBeLessThan(0.0001);
    }
  }
});

const seed = { coefficients: new Uint32Array(4), gradients: [1, 2, 3] };
const lengths: [number, number, number] = [32, 8, 2];

async function withWorker(
  prepareOcean: () => Promise<boolean>,
  run: (
    simulation: StreetOceanWaves,
    messages: unknown[],
    send: (data: StreetOceanReply) => Promise<void>,
    uploads: number[],
  ) => Promise<void>,
) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  const messages: unknown[] = [];
  const uploads: number[] = [];
  let worker: WorkerDouble;
  class WorkerDouble {
    constructor() {
      worker = this;
    }
    onmessage!: (event: { data: StreetOceanReply }) => Promise<void>;
    postMessage(data: unknown) {
      messages.push(data);
    }
    terminate() {}
  }
  Object.defineProperty(globalThis, "Worker", { configurable: true, value: WorkerDouble });
  const simulation = new StreetOceanWaves(null, {} as StreetOceanSource, () => {}, {
    available: () => true,
    prepareOcean,
    upload: (slot) => uploads.push(slot),
  });
  try {
    simulation.update(0, 2, true);
    await worker!.onmessage({ data: { ready: true } });
    messages.length = 0;
    await run(simulation, messages, (data) => worker.onmessage({ data }), uploads);
  } finally {
    simulation.dispose();
    if (original) Object.defineProperty(globalThis, "Worker", original);
    else Reflect.deleteProperty(globalThis, "Worker");
  }
}

test("GPU ocean requests one seed per wind and resumes on exact adjacent phases", async () => {
  await withWorker(
    async () => true,
    async (sim, messages, send, uploads) => {
      expect(sim.update(0, 2, true)).toBeUndefined();
      expect(sim.update(7, 2, true)).toBeUndefined();
      expect(messages).toEqual([{ beaufort: 2, ticks: 0, compute: true }]);
      await send({ beaufort: 2, lengths, seed });
      expect(sim.update(1.25 * phaseStepMs, 2, true)).toEqual({
        slots: [1, 0],
        lengths,
        blend: 0.25,
        spectrumWeight: 0,
        computation: { seed, step: 1 },
      });
      const resumed = sim.update(864000.5 * phaseStepMs, 2, true);
      expect(resumed?.slots).toEqual([0, 1]);
      expect(resumed?.blend).toBe(0.5);
      expect(resumed?.spectrumWeight).toBe(1);
      expect(resumed?.computation?.step).toBe(864000);
      expect(sim.update(900000 * phaseStepMs, 2, false)).toEqual({
        slots: [0, 0],
        lengths,
        blend: 0,
        spectrumWeight: 1,
        computation: { seed, step: 0 },
      });
      expect(messages.length).toBe(1);
      sim.update(10, 3, true);
      sim.update(12, 4, true);
      await send({ beaufort: 3, lengths, seed });
      expect(sim.update(16, 4, true)).toBeUndefined();
      expect(messages.slice(1)).toEqual([
        { beaufort: 3, ticks: 0, compute: true },
        { beaufort: 4, ticks: 0, compute: true },
      ]);
      await send({ beaufort: 4, lengths, seed });
      expect(sim.update(12 + phaseStepMs, 4, true)?.computation?.step).toBe(1);
      expect(uploads.length).toBe(0);
    },
  );
});

test("coastal waves blend from the procedural surface and keep their phase across altitude changes", async () => {
  await withWorker(
    async () => true,
    async (sim, messages, send) => {
      expect(sim.update(0, 2, true, true)).toBeUndefined();
      expect(messages).toEqual([{ beaufort: 2, ticks: 0, compute: true }]);
      await send({ beaufort: 2, lengths, seed });
      const start = 10 * phaseStepMs;
      const fade = streetOceanSpectrum.startupBlendMs;
      expect(sim.update(start, 2, true, true)?.spectrumWeight).toBe(0);
      expect(sim.update(start + fade / 2, 2, true)?.spectrumWeight).toBe(0.5);
      const coast = sim.update(start + fade, 2, true, true);
      expect(coast?.spectrumWeight).toBe(1);
      expect(coast?.computation?.step).toBe(Math.floor((start + fade) / phaseStepMs));
      expect(messages).toHaveLength(1);
      expect(sim.update(start + fade, 3, true, true)).toBeUndefined();
      await send({ beaufort: 3, lengths, seed });
      expect(sim.update(start + fade, 3, true, true)?.spectrumWeight).toBe(0);
      expect(sim.update(start + fade, 3, false, true)?.spectrumWeight).toBe(1);
    },
  );
});

test("failed compute preparation keeps double buffered worker uploads", async () => {
  await withWorker(
    async () => {
      throw Error("Compute unavailable");
    },
    async (sim, messages, send, uploads) => {
      expect(sim.update(9, 2, true, true)).toBeUndefined();
      expect(messages).toHaveLength(0);
      sim.update(10, 2, true);
      expect(messages).toEqual([{ beaufort: 2, ticks: 0 }]);
      const wave = { beaufort: 2, lengths, pixels: new Uint16Array(2) };
      await send({ ...wave, ticks: 0 });
      expect(sim.update(10, 2, true)?.slots).toEqual([0, 0]);
      await send({ ...wave, ticks: phaseStepMs });
      expect(sim.update(10 + phaseStepMs / 2, 2, true)).toEqual({
        slots: [0, 1],
        lengths,
        blend: 0.5,
      });
      expect(uploads).toEqual([0, 1]);
    },
  );
});
