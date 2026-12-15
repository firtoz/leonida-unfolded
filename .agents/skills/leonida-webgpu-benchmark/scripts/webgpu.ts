import { basename, isAbsolute } from "node:path";
import { viewerWorkers } from "../../../../scripts/viewer-workers";
import { streetLink } from "../../../../src/explore/view/street-link";
import {
  isStreetWebgpuResidency,
  streetWebgpuRendererParameter,
  streetWebgpuWorkerParameter,
  streetWebgpuWorkerRendererValue,
  streetWebgpuResidencyParameter,
  streetWebgpuDefaultResidency,
  streetWebgpuMaxFramesInFlight,
} from "../../../../src/explore/webgpu/street-webgpu-constants";

// Reference measurements use these dimensions for the render target itself.
export const viewport = { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false };
export const route = { warmup: 12, intervals: 144 };

export function browserArgs(profile: string) {
  if (!isAbsolute(profile) || !/^leonida-[a-zA-Z0-9]{6}$/.test(basename(profile))) {
    throw Error("Create a dedicated profile with mkdtemp and a leonida- prefix");
  }
  return [
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=0",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-extensions",
    "--disable-software-rasterizer",
    "--user-data-dir=" + profile,
    "about:blank",
  ];
}

export function workerUrl(bookmark: string | URL): string {
  const url = new URL(bookmark);
  if (
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    !["http:", "https:"].includes(url.protocol)
  )
    throw Error("Serve the viewer on loopback");
  const q = url.searchParams;
  q.delete(streetWebgpuWorkerParameter);
  q.set(streetWebgpuRendererParameter, streetWebgpuWorkerRendererValue);
  q.set("skipExploreControls", "1");
  if (!q.has(streetWebgpuResidencyParameter))
    q.set(streetWebgpuResidencyParameter, streetWebgpuDefaultResidency);
  if (!isStreetWebgpuResidency(q.get(streetWebgpuResidencyParameter)))
    throw Error("Unknown WebGPU residency setting");
  if (q.has("view") && !streetLink(q)) throw Error("Invalid Explore bookmark");
  return url.href;
}

type Target = { type: string; url: string; targetId: string };
export function singlePage(targets: Target[], expectedId?: string): string {
  const pages = targets.filter((t) => t.type === "page");
  if (
    pages.length !== 1 ||
    !pages[0].targetId ||
    (expectedId ? pages[0].targetId !== expectedId : pages[0].url !== "about:blank")
  ) {
    throw Error("Expected one dedicated blank tab at startup and the same page thereafter");
  }
  return pages[0].targetId;
}

type Hardware = {
  vendor: string;
  isFallbackAdapter: boolean;
  renderer?: string;
  description?: string;
};
export function checkHardware(gpu: Hardware, expected: { vendor: string; renderer?: string }) {
  if (
    !expected.vendor.trim() ||
    gpu.vendor?.toLowerCase() !== expected.vendor.trim().toLowerCase() ||
    (expected.renderer && !gpu.renderer?.toLowerCase().includes(expected.renderer.toLowerCase())) ||
    gpu.isFallbackAdapter !== false ||
    /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render driver/i.test(
      [gpu.vendor, gpu.renderer, gpu.description].join(" "),
    )
  ) {
    throw Error("Check the selected hardware and WebGPU adapter before loading a scene");
  }
}

type PageSize = { width: number; height: number; dpr: number; visible: boolean };
export function checkViewport(page: PageSize) {
  // Some window systems report a small rounding error even with DPR set to one.
  if (
    !page.visible ||
    page.width !== viewport.width ||
    page.height !== viewport.height ||
    Math.round(page.width * page.dpr) !== viewport.width ||
    Math.round(page.height * page.dpr) !== viewport.height
  )
    throw Error("Expected a visible reference viewport at one device pixel per CSS pixel");
}

const renderWorkerFiles = [
  "/street-render-worker.js",
  "/" + viewerWorkers["street-render-worker"] + ".ts",
];
// Install via Page.addScriptToEvaluateOnNewDocument before navigation.
export const workerProbe = String.raw`
(() => {
  const files = ${JSON.stringify(renderWorkerFiles)};
  const state = window.__exploreProbe = { started: 0, ready: false, presented: 0, times: [] };
  let render;
  window.__releaseExploreWorker = (expectedOrigin) => {
    if (location.origin !== expectedOrigin || state.started !== 1 || !render) {
      throw Error("Expected the single render worker on the test origin");
    }
    render.terminate();
    render = undefined;
    state.ready = false;
  };
  window.Worker = class extends Worker {
    constructor(url, options) {
      super(url, options);
      const path = new URL(url, location.href).pathname;
      if (!files.some(file => path.endsWith(file))) return;
      state.started++;
      render = this;
      const fail = message => { state.error = message || "Explore render worker failed"; };
      this.addEventListener("error", e => fail(e.message));
      this.addEventListener("message", ({data}) => {
        if (data.kind === "error") fail(data.message);
        if (data.kind === "ready") {
          state.ready = true;
          state.bindless = data.usesBindless;
        }
        if (data.kind !== "frame") return;
        const t = data.frame?.submittedAt;
        if (!Number.isFinite(t) || t <= state.last) return fail("Invalid worker submission time");
        state.last = t;
        if (data.presenting) state.presented++;
        state.times.push(t);
      });
    }
  };
})();
`;

type WorkerState = {
  started: number;
  ready: boolean;
  presented: number;
  bindless?: boolean;
  last?: number;
  error?: string;
};
export function checkWorker(label: string, state: WorkerState, expectedBindless?: boolean) {
  if (
    state?.started !== 1 ||
    !state.ready ||
    state.error ||
    !(state.presented > 0) ||
    !Number.isFinite(state.last) ||
    typeof state.bindless !== "boolean" ||
    label !== "WebGPU · Render worker" + (state.bindless ? " · Bindless" : "") ||
    (expectedBindless !== undefined && state.bindless !== expectedBindless)
  ) {
    throw Error("Missing active WebGPU render worker or unexpected bindless mode");
  }
}

// Feed only the 145 retained samples for a single instrumented motion pass.
type Sample = {
  submittedAt: number;
  i: number;
  tag: string;
  viewport: number[];
  frameId: number;
  queuedBeforeSubmit: number;
};
export function motionStats(frames: Sample[]) {
  if (frames.length !== route.intervals + 1 || !frames[0].tag)
    throw Error("Expected one complete 144-interval pass");
  if (
    !Number.isInteger(frames[0].frameId) ||
    !(Math.abs(frames[route.intervals].queuedBeforeSubmit - frames[0].queuedBeforeSubmit) <= 1)
  )
    throw Error("Missing frame ID or GPU completions drifted by more than one frame");
  const gaps: number[] = [];
  for (const [index, f] of frames.entries()) {
    if (
      f.i !== route.warmup + index ||
      f.frameId !== frames[0].frameId + index ||
      f.tag !== frames[0].tag ||
      f.viewport[0] !== viewport.width ||
      f.viewport[1] !== viewport.height ||
      !Number.isInteger(f.queuedBeforeSubmit) ||
      f.queuedBeforeSubmit < 0 ||
      f.queuedBeforeSubmit >= streetWebgpuMaxFramesInFlight ||
      !Number.isFinite(f.submittedAt)
    )
      throw Error("Inconsistent sample index, frame ID, tag, queue depth or render target");
    if (!index) continue;
    const delta = f.submittedAt - frames[index - 1].submittedAt;
    if (!(delta > 0)) throw Error("Non-increasing submission timestamps");
    gaps.push(delta);
  }
  gaps.sort((a, b) => a - b);
  const percentile = (p: number) => gaps[Math.ceil(gaps.length * p) - 1];
  const elapsedMs = frames[frames.length - 1].submittedAt - frames[0].submittedAt;
  return {
    intervals: gaps.length,
    elapsedMs,
    fps: (1000 * gaps.length) / elapsedMs,
    p95: percentile(0.95),
    p99: percentile(0.99),
    over100: gaps.filter((t) => t > 100).length,
  };
}
