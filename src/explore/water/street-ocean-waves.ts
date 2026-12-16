import { traceExploreWorker } from "../inspection/street-worker-tracing";
import type {
  StreetOceanReply,
  StreetOceanRequest,
  StreetOceanSource,
} from "./street-ocean.disk.worker";

import { streetOceanSpectrum } from "./street-water-constants";
import type { StreetOceanSeed } from "./street-ocean-fft";

export const streetOceanWaveUnits = [27, 28] as const;
const { phaseStepMs: phaseStep, side, bands } = streetOceanSpectrum;
const mipCount = Math.log2(side) + 1;
export type StreetOceanWave = Extract<StreetOceanReply, { pixels: unknown }>;
type Slot = 0 | 1;
export type StreetOceanPhase = {
  slots: readonly [Slot, Slot];
  lengths: StreetOceanWave["lengths"];
  blend: number;
  spectrumWeight?: number;
  computation?: { seed: StreetOceanSeed; step: number };
};

export class StreetOceanWaves {
  readonly supported: boolean;
  private worker?: Worker;
  private ready = false;
  private pending = false;
  private failed = false;
  private compute = false;
  private seed?: StreetOceanSeed;
  private next?: StreetOceanWave;
  private textures?: [WebGLTexture, WebGLTexture];
  private phases: { ticks: number; slot: Slot }[] = [];
  private lengths?: StreetOceanWave["lengths"];
  private beaufort?: number;
  private clock?: number;
  private spectrumStart?: number;

  constructor(
    private readonly gl: WebGL2RenderingContext | null,
    private readonly source: StreetOceanSource,
    private readonly wake: () => void,
    private readonly native?: {
      available: () => boolean;
      prepareOcean?: () => Promise<boolean>;
      upload: (slot: Slot, wave: StreetOceanWave) => void;
    },
  ) {
    this.supported = Boolean(
      gl && gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) > streetOceanWaveUnits[1],
    );
  }

  get available() {
    return (this.native ? this.native.available() : this.supported) && !this.failed;
  }

  private open() {
    if (this.worker || !this.available) return;
    try {
      const worker = traceExploreWorker(
        new Worker(new URL("./street-ocean-worker.js", import.meta.url), { type: "module" }),
        "Ocean worker",
      );
      this.worker = worker;
      // Compile in parallel with the initial file reads. Devices that cannot
      // run the transform keep the worker's existing texture upload path.
      const preparation = this.native?.prepareOcean?.().catch(() => false);
      worker.onmessage = async ({ data }: MessageEvent<StreetOceanReply>) => {
        if (this.worker !== worker) return;
        this.pending = false;
        if ("error" in data) {
          this.fail();
          return;
        }
        if ("ready" in data) {
          const compute = preparation ? await preparation : false;
          if (this.worker !== worker) return;
          this.compute = compute;
          this.ready = true;
          this.wake();
          return;
        }
        if (data.beaufort !== this.beaufort) {
          this.wake();
          return;
        }
        if ("seed" in data) {
          this.seed = data.seed;
          this.lengths = data.lengths;
        } else this.next = data;
        // Changes from the procedural surface need a main render even in
        // reduced motion. Later phases use the existing water timer.
        if (!this.phases.length) this.wake();
      };
      worker.onerror = () => {
        if (this.worker === worker) this.fail();
      };
      worker.postMessage({ source: this.source } satisfies StreetOceanRequest);
    } catch {
      this.fail();
    }
  }

  update(
    now: number,
    beaufort: number,
    moving: boolean,
    computeOnly = false,
  ): StreetOceanPhase | undefined {
    if (!this.available) return;
    this.open();
    // Near the coast keep the procedural surface on devices that would
    // otherwise need to transform and upload three wave fields on the CPU.
    if (!this.ready || (computeOnly && !this.compute)) return;
    if (this.beaufort !== beaufort || (!moving && this.clock !== undefined)) {
      if (this.beaufort !== beaufort) {
        this.seed = undefined;
        this.spectrumStart = undefined;
      }
      this.beaufort = beaufort;
      this.phases = [];
      this.next = undefined;
      this.clock = undefined;
    }
    if (moving) this.clock ??= now;
    const time = moving ? Math.max(0, now - this.clock!) : 0;
    if (this.compute) {
      if (!this.seed || !this.lengths) {
        if (!this.pending) {
          this.pending = true;
          this.worker?.postMessage({
            beaufort,
            ticks: 0,
            compute: true,
          } satisfies StreetOceanRequest);
        }
        return;
      }
      // Adjacent steps always use opposite textures. A skipped interval can
      // jump straight to the surrounding pair without replaying stale work.
      const step = Math.floor(time / phaseStep);
      const first = (step % 2) as Slot;
      this.spectrumStart ??= now;
      return {
        slots: [first, moving ? (first ? 0 : 1) : first],
        lengths: this.lengths,
        blend: (time - step * phaseStep) / phaseStep,
        spectrumWeight: moving
          ? Math.min(1, Math.max(0, now - this.spectrumStart) / streetOceanSpectrum.startupBlendMs)
          : 1,
        computation: { seed: this.seed, step },
      };
    }
    if (this.phases.length && time - this.phases.at(-1)!.ticks > 2 * phaseStep) {
      // Resume near the new clock after an inactive view or a slow frame.
      this.phases = [];
      this.next = undefined;
    }
    if (this.next && time - this.next.ticks > 2 * phaseStep) this.next = undefined;
    if (
      this.next &&
      (!this.phases.length ||
        (moving && (this.phases.length === 1 || time >= this.phases[1].ticks)))
    ) {
      const next = this.next;
      this.next = undefined;
      if (!moving && next.ticks !== 0) {
        this.phases = [];
      } else {
        const slot: Slot =
          this.phases.length === 2 ? this.phases.shift()!.slot : this.phases.length === 1 ? 1 : 0;
        if (this.native) this.native.upload(slot, next);
        else if (!this.upload(slot, next)) {
          this.fail();
          return;
        }
        this.phases.push({ ticks: next.ticks, slot });
        this.lengths = next.lengths;
      }
    }
    if (!this.next && !this.pending && (!this.phases.length || moving)) {
      const ticks = this.phases.length
        ? this.phases.at(-1)!.ticks + phaseStep
        : Math.floor(time / phaseStep) * phaseStep;
      this.pending = true;
      this.worker?.postMessage({ beaufort, ticks } satisfies StreetOceanRequest);
    }
    const [first, second] = this.phases;
    if (!first || !this.lengths) return;
    const blend = second
      ? Math.min(1, Math.max(0, (time - first.ticks) / (second.ticks - first.ticks)))
      : 0;
    return { slots: [first.slot, second?.slot ?? first.slot], lengths: this.lengths, blend };
  }

  bind(
    phase: StreetOceanPhase | undefined,
    uniform: (name: string) => WebGLUniformLocation | null,
  ) {
    const { gl } = this;
    if (!gl || !phase || !this.textures) return false;
    gl.uniform3f(uniform("oceanBandLengths"), ...phase.lengths);
    gl.uniform1f(uniform("oceanPhaseBlend"), phase.blend);
    for (const [i, unit] of streetOceanWaveUnits.entries()) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.textures[phase.slots[i]]);
    }
    gl.activeTexture(gl.TEXTURE1);
    return true;
  }

  private upload(slot: Slot, { pixels }: StreetOceanWave) {
    const { gl } = this;
    if (!gl) return false;
    gl.activeTexture(gl.TEXTURE0 + streetOceanWaveUnits[0]);
    if (!this.textures) {
      const first = gl.createTexture(),
        second = gl.createTexture();
      if (!first || !second) {
        gl.deleteTexture(first);
        gl.deleteTexture(second);
        gl.activeTexture(gl.TEXTURE1);
        return false;
      }
      this.textures = [first, second];
      for (const texture of this.textures) {
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
        gl.texStorage3D(gl.TEXTURE_2D_ARRAY, mipCount, gl.RG16F, side, side, bands);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      }
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.textures[slot]);
    const type = pixels instanceof Uint16Array ? gl.HALF_FLOAT : gl.FLOAT;
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, 0, side, side, bands, gl.RG, type, pixels);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.activeTexture(gl.TEXTURE1);
    return true;
  }

  private fail() {
    this.failed = true;
    this.dispose();
    this.wake();
  }

  dispose() {
    this.worker?.terminate();
    this.worker = undefined;
    this.ready = false;
    this.pending = false;
    this.compute = false;
    this.seed = undefined;
    this.phases = [];
    this.clock = undefined;
    this.spectrumStart = undefined;
    this.lengths = undefined;
    for (const texture of this.textures ?? []) this.gl?.deleteTexture(texture);
    this.textures = undefined;
    this.next = undefined;
  }
}
