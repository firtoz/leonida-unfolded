import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { streetLink } from "../../../../src/explore/view/street-link";
import {
  browserArgs,
  checkHardware,
  checkViewport,
  checkWorker,
  motionStats,
  singlePage,
  workerProbe,
  workerUrl,
} from "./webgpu";

test("a visible launch uses a dedicated profile and verifies the selected hardware", () => {
  const args = browserArgs(join(tmpdir(), "leonida-abc123"));
  expect(args.at(-1)).toBe("about:blank");
  expect(args).toContain("--remote-debugging-address=127.0.0.1");
  expect(() => browserArgs(tmpdir())).toThrow();
  const adapter = { vendor: "test", renderer: "model", isFallbackAdapter: false };
  const target = { vendor: "test", renderer: "model" };
  checkHardware(adapter, target);
  expect(() => checkHardware({ ...adapter, isFallbackAdapter: true }, target)).toThrow();
  expect(() => checkHardware({ ...adapter, renderer: "software model" }, target)).toThrow();
  expect(() => checkHardware({ ...adapter, vendor: "other" }, target)).toThrow();
});

test("a pasted renderer override cannot force main-thread timing", () => {
  const bookmark = new URL(
    "http://localhost/?view=1,2,3,4,5,60&exploreRenderer=webgpu&webgpuWorker=0",
  );
  const target = new URL(workerUrl(bookmark));
  const link = streetLink(target.searchParams);
  expect(link?.renderer).toBe("webgpu-worker");
  expect(link?.destination.position).toEqual([1, 2, 3]);
  expect(target.searchParams.has("webgpuWorker")).toBe(false);
  expect(() => workerUrl("https://example.org/")).toThrow();
  expect(() => workerUrl("http://localhost/?view=bad")).toThrow();
});

test("a bindless comparison detects silent fallback on either side", () => {
  expect(browserArgs(join(tmpdir(), "leonida-abc123"))).not.toContain("--enable-unsafe-webgpu");
  const label = "WebGPU · Render worker";
  for (const enabled of [true, false]) {
    const url = new URL(
      workerUrl("http://localhost/?view=1,2,3,4,5,60&bindless=" + Number(enabled)),
    );
    expect(streetLink(url.searchParams)?.bindless).toBe(enabled);
    const requested = label + (enabled ? " · Bindless" : "");
    const state = { started: 1, ready: true, presented: 1, last: 10, bindless: enabled };
    checkWorker(requested, state, enabled);
    expect(() => checkWorker(requested, state, !enabled)).toThrow();
    expect(() => checkWorker(requested, { ...state, bindless: !enabled }, enabled)).toThrow();
  }
});

test("the dedicated blank tab survives navigation and remains the only page", () => {
  const tab = { targetId: "only", type: "page", url: "about:blank" };
  const id = singlePage([tab]);
  const scene = { ...tab, url: "http://localhost/" };
  expect(singlePage([scene, { ...tab, type: "worker" }], id)).toBe(id);
  expect(() => singlePage([scene, tab], id)).toThrow();
  expect(() => singlePage([{ ...scene, targetId: "new" }], id)).toThrow();
});

class ProbeWorker extends EventTarget {
  stopped = false;
  terminate() {
    this.stopped = true;
  }
  send(data: object) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

for (const url of [
  "./street-render-worker.js",
  "/src/explore/webgpu/street-render.hot.worker.ts?worker_file",
]) {
  test(`only a presenting render worker qualifies for timing at ${url}`, () => {
    const page = {} as {
      Worker: new (url: string) => ProbeWorker;
      __releaseExploreWorker: (origin: string) => void;
      __exploreProbe: Parameters<typeof checkWorker>[1] & { times: number[] };
    };
    new Function("window", "Worker", "location", workerProbe)(page, ProbeWorker, {
      href: "http://localhost/",
      origin: "http://localhost",
    });
    const state = page.__exploreProbe;
    const ready = { kind: "ready", usesBindless: false };
    const frame = { kind: "frame", frame: { submittedAt: 10 }, presenting: true };
    const loader = new page.Worker("./street-scan-worker.js");
    loader.send(ready);
    loader.send(frame);
    expect(state.times).toHaveLength(0);
    const release = () => page.__releaseExploreWorker("http://localhost");
    expect(release).toThrow();
    const worker = new page.Worker(url);
    const verify = () => checkWorker("WebGPU · Render worker", state, false);
    worker.send(ready);
    expect(verify).toThrow();
    worker.send(frame);
    verify();
    expect(state.times).toEqual([10]);
    expect(() => checkWorker("WebGPU", state)).toThrow();
    expect(() => checkWorker("WebGPU · Render worker", state, true)).toThrow();
    expect(() => page.__releaseExploreWorker("http://localhost:8800")).toThrow();
    expect(worker.stopped).toBeFalse();
    worker.send({ kind: "error", message: "device lost" });
    expect(verify).toThrow();
    release();
    expect(worker.stopped).toBeTrue();
    expect(loader.stopped).toBeFalse();
    expect(state.ready).toBeFalse();
    expect(release).toThrow();
    const next = new page.Worker(url);
    expect(release).toThrow();
    expect(next.stopped).toBeFalse();
  });
}

test("fractional desktop scale is distinct from a short render target", () => {
  const page = { width: 1920, height: 1080, visible: true, dpr: 1.00000001 };
  checkViewport(page);
  expect(() => checkViewport({ ...page, visible: false })).toThrow();
  expect(() => checkViewport({ ...page, dpr: 2 })).toThrow();
  const frames = Array.from({ length: 145 }, (_, i) => ({
    i: i + 12,
    tag: "motion",
    frameId: i + 1,
    viewport: [1920, 1080],
    submittedAt: 20 * i + (i > 100 ? 200 : 0),
    queuedBeforeSubmit: 1,
  }));
  const stats = motionStats(frames);
  expect(stats.over100).toBe(1);
  expect(stats.fps).toBeCloseTo(144000 / 3080);
  expect(stats.p95).toBe(20);
  expect(() => motionStats(frames.slice(1))).toThrow();
  frames[20].queuedBeforeSubmit = Number.NaN;
  expect(() => motionStats(frames)).toThrow();
  frames[20].queuedBeforeSubmit = -1;
  expect(() => motionStats(frames)).toThrow();
  frames[20].queuedBeforeSubmit = 1;
  frames[20].viewport = [1920, 966];
  expect(() => motionStats(frames)).toThrow();
});
