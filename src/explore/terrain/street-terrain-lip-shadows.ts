import { traceExploreWorker } from "../inspection/street-worker-tracing";
import type { StreetChunk } from "../assets/street-mesh";
import { streetTerrainLipShadow as settings } from "../lighting/street-shadow-constants";
import type { StreetTerrainLip, StreetTerrainLipGeometry } from "./street-terrain-lip-geometry";

type Point = readonly [number, number, number];

export class StreetTerrainLipShadows {
  private readonly geometry = new WeakMap<StreetChunk, StreetTerrainLip[]>();
  private worker?: Worker;
  private pending?: StreetChunk;
  private unavailable = false;

  constructor(private readonly ready: () => void) {}

  private request(mesh: StreetChunk) {
    // At most one mesh copy and one scan at a time, even while crossing cell boundaries.
    if (this.pending || this.unavailable) return;
    try {
      const worker = this.worker ?? this.startWorker();
      const vertices = mesh.vertices.slice();
      const indices = mesh.indices.slice();
      const spans = (mesh.appearance?.spans ?? []).flatMap(
        ({ first, count, overlay, cutout, water }) =>
          overlay || cutout || water ? [] : [{ first, count }],
      );
      this.pending = mesh;
      worker.postMessage({ vertices, indices, spans } satisfies StreetTerrainLipGeometry, [
        vertices.buffer,
        indices.buffer,
      ]);
    } catch {
      this.fail();
    }
  }

  private startWorker() {
    const path = import.meta.hot
      ? "./street-terrain-lip.worker.ts"
      : "./street-terrain-lip-worker.js";
    const worker = traceExploreWorker(
      new Worker(new URL(path, import.meta.url), { type: "module" }),
      "Terrain lips worker",
    );
    this.worker = worker;
    worker.onmessage = ({ data }: MessageEvent<StreetTerrainLip[]>) => {
      if (this.worker !== worker || !this.pending) return;
      this.geometry.set(this.pending, data);
      this.pending = undefined;
      this.ready();
    };
    worker.onerror = (event) => {
      event.preventDefault();
      if (this.worker === worker) this.fail();
    };
    worker.onmessageerror = () => {
      if (this.worker === worker) this.fail();
    };
    return worker;
  }

  private fail() {
    this.unavailable = true;
    this.stop();
  }

  stop() {
    this.worker?.terminate();
    this.worker = undefined;
    this.pending = undefined;
  }

  *ranges(mesh: StreetChunk, eye: Point) {
    const lips = this.geometry.get(mesh);
    if (!lips) {
      this.request(mesh);
      return;
    }
    const { indices, vertices } = mesh;
    const near = (first: number) => {
      for (let i = first; i < first + 3; i++) {
        const at = indices[i] * 4;
        const dx = vertices[at] - eye[0],
          dy = vertices[at + 1] - eye[1];
        if (dx * dx + dy * dy <= settings.radiusMeters ** 2) return true;
      }
      return false;
    };
    let last: number | undefined;
    for (const { first, wall } of lips) {
      if (first === last || !near(first) || !near(wall)) continue;
      last = first;
      yield first;
    }
  }
}
