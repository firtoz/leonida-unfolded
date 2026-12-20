import type { MemoryListener } from "./street-webgpu-memory";
import type { StreetWebgpuStartup } from "./street-webgpu-startup";
import type { StreetSceneDraws } from "../inspection/street-draw-chart";
import {
  streetRenderCommands,
  type StreetRenderCommand,
  type StreetRenderFrame,
  type StreetRenderInit,
  type StreetRenderWorkerReply,
  type StreetRenderWorkerRequest,
} from "./street-render-worker-protocol";
import {
  streetViewMovementKey,
  type StreetPose,
  type StreetView,
  type StreetViewHud,
  type StreetViewInput,
  type StreetViewSource,
} from "../view/street-view";
import { headingDegrees } from "../view/street-destination";
import { streetRenderEnvironment } from "./street-render-environment";
import { rendererReview } from "../inspection/street-renderer-review";

type Ready = Extract<StreetRenderWorkerReply, { kind: "ready" }>;
type AsyncRendererSettings = Pick<
  StreetRenderInit,
  "residency" | "quality" | "bindless" | "pipelineTrace"
>;
export type StreetRenderClientView = Pick<
  StreetView,
  | StreetRenderCommand
  | "savePose"
  | "destination"
  | "dispose"
  | "supportsCloudNoise"
  | "preparesSkyFields"
  | "supportsNativeClouds"
  | "supportsHdrSky"
  | "setMemoryListener"
  | "setSceneDrawListener"
  | "refreshRoadName"
  | "refreshImagery"
  | "refreshRenderer"
  | "setTerrainDebug"
  | "setMeshDebugZoom"
  | "lockInspectionCamera"
> & {
  setFrameListener(listener?: (sample: StreetRenderFrame) => void): void;
};
export type MountedStreetRenderWorker = { view: StreetRenderClientView; capabilities: Ready };

const commands = new Set<string>(streetRenderCommands);
const transferredCommands = new Set<string>([
  "installRegion",
  "installTexture",
  "installInteriors",
  "installVegetation",
  "installNavigation",
  "installGeometryRead",
]);

function transferBuffers(value: unknown, buffers = new Set<ArrayBuffer>()): ArrayBuffer[] {
  function visit(item: unknown) {
    if (!item || typeof item !== "object") return;
    if (ArrayBuffer.isView(item)) {
      if (item.buffer instanceof ArrayBuffer) buffers.add(item.buffer);
    } else if (item instanceof ArrayBuffer) buffers.add(item);
    else if (Array.isArray(item)) item.forEach(visit);
    else if (Object.getPrototypeOf(item) === Object.prototype) Object.values(item).forEach(visit);
  }
  visit(value);
  return [...buffers];
}

export async function mountStreetRenderWorker(
  input: HTMLCanvasElement,
  canvas: HTMLCanvasElement,
  source: StreetViewSource,
  status: HTMLElement,
  hud: StreetViewHud,
  settings: AsyncRendererSettings,
  onError: (message: string) => void,
  startupSignal: AbortSignal,
  onStartup?: (progress: StreetWebgpuStartup) => void,
): Promise<MountedStreetRenderWorker> {
  startupSignal.throwIfAborted();
  const worker = new Worker(new URL("./street-render-worker.js", import.meta.url), {
    type: "module",
  });
  const listeners = new AbortController();
  const { signal } = listeners;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const size = (): [number, number, number] => [
    input.clientWidth,
    input.clientHeight,
    devicePixelRatio,
  ];
  const activity = (): [boolean, boolean, boolean] => [
    document.hidden,
    !document.hasFocus(),
    reducedMotion.matches,
  ];
  const send = (message: StreetRenderWorkerRequest, transfers?: Transferable[]) =>
    worker.postMessage(message, transfers ?? []);
  const resize = new ResizeObserver(() => send({ kind: "viewport", size: size() }));
  const roller = document.createElement("button");
  roller.type = "button";
  roller.className = "street-roller-action";
  roller.hidden = true;
  input.after(roller);
  const restoreMinimap = hud.minimap.cloneNode(true) as HTMLCanvasElement;
  const dispose = () => {
    if (signal.aborted) return;
    resize.disconnect();
    listeners.abort();
    worker.onmessage = worker.onerror = null;
    worker.terminate();
    roller.remove();
    canvas.remove();
    hud.minimap.replaceWith(restoreMinimap);
    hud.fps.reset();
    hud.bearing.textContent = "";
    hud.marker.style.removeProperty("transform");
  };

  let rollerId: string | undefined;
  let dragPosition: [number, number] | undefined;
  let lookInFlight = false;
  let pendingLook: Extract<StreetViewInput, { kind: "look" }> | undefined;
  let pose: StreetPose;
  let destination: ReturnType<StreetView["destination"]>;
  let frameListener: ((sample: StreetRenderFrame) => void) | undefined;
  let memoryListener: MemoryListener | undefined;
  let drawListener: ((counts: Readonly<StreetSceneDraws>) => void) | undefined;
  const startup = Promise.withResolvers<Ready>();
  const cancel = () => {
    // Return the transferred minimap before another attempt can start.
    dispose();
    startup.reject(startupSignal.reason);
  };
  let initialized = false;
  const fail = (message: string) =>
    initialized ? onError(message) : startup.reject(new Error(message));
  worker.onerror = (event) => {
    event.preventDefault();
    fail(event.message || "The Explore render worker stopped.");
  };
  worker.onmessage = ({ data }: MessageEvent<StreetRenderWorkerReply>) => {
    switch (data.kind) {
      case "startup":
        onStartup?.(data.progress);
        break;
      case "ready":
        onStartup = undefined;
        initialized = true;
        pose = data.pose;
        destination = data.destination;
        startup.resolve(data);
        break;
      case "error":
        fail(data.message);
        break;
      case "request":
        {
          const fn = source[data.method];
          if (fn) Reflect.apply(fn, source, data.args);
        }
        break;
      case "frame":
        if (data.presenting) canvas.hidden = false;
        hud.fps.frame(data.frame.submittedAt - performance.timeOrigin);
        frameListener?.(data.frame);
        break;
      case "lookConsumed":
        lookInFlight = false;
        sendLook();
        break;
      case "memory":
        memoryListener?.(data.sample);
        break;
      case "drawCounts":
        drawListener?.(data.counts);
        break;
      case "hud":
        {
          const state = data.hud;
          pose = state.pose;
          destination = state.destination;
          status.textContent = state.status;
          hud.bearing.textContent = state.bearing;
          hud.marker.style.transform = `translate(-50%,-50%) rotate(${state.destination.heading}deg)`;
          hud.roadName?.(...state.destination.position);
          hud.flight?.setAttribute("aria-pressed", String(state.pose.flying));
          if (hud.speed) {
            hud.speed.slider.dataset.flying = String(Number(state.pose.flying));
            hud.speed.slider.setAttribute("aria-valuetext", state.speedLabel);
            hud.speed.slider.valueAsNumber = state.speedPosition;
            hud.speed.output.value = state.speedLabel;
          }
          rollerId = state.roller?.id;
          roller.hidden = !state.roller;
          if (state.roller) {
            roller.style.left = state.roller.x + "%";
            roller.style.top = state.roller.y + "%";
            roller.textContent = state.roller.open ? "Close roller door" : "Open roller door";
          }
        }
        break;
    }
  };

  const dispatch = (action: StreetViewInput, event?: UIEvent) =>
    send({
      kind: "input",
      input: action,
      eventTime: event && frameListener ? performance.timeOrigin + event.timeStamp : undefined,
    });
  function sendLook() {
    if (!pendingLook || lookInFlight) return;
    lookInFlight = true;
    const motion = pendingLook;
    pendingLook = undefined;
    dispatch(motion);
  }
  roller.addEventListener(
    "click",
    () => {
      if (rollerId) dispatch({ kind: "roller", id: rollerId });
      input.focus();
    },
    { signal },
  );
  input.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0) return;
      input.focus();
      dragPosition = [event.clientX, event.clientY];
      input.setPointerCapture(event.pointerId);
    },
    { signal },
  );
  input.addEventListener(
    "pointermove",
    (event) => {
      if (!dragPosition) return;
      const [x, y] = dragPosition;
      dragPosition = [event.clientX, event.clientY];
      // Pointer deltas accumulate while a render frame owns the worker.
      // Sending the sum keeps the camera path without replaying stale moves.
      pendingLook ??= { kind: "look", movementX: 0, movementY: 0 };
      pendingLook.movementX += event.clientX - x;
      pendingLook.movementY += event.clientY - y;
      sendLook();
    },
    { signal },
  );
  input.addEventListener(
    "lostpointercapture",
    () => {
      dragPosition = undefined;
    },
    { signal },
  );
  for (const type of ["keydown", "keyup"] as const) {
    input.addEventListener(
      type,
      (event) => {
        if (!streetViewMovementKey(event.code)) return;
        event.preventDefault();
        dispatch(
          { kind: "key", code: event.code, down: type === "keydown", repeat: event.repeat },
          type === "keydown" && !event.repeat ? event : undefined,
        );
      },
      { signal },
    );
  }
  input.addEventListener(
    "blur",
    () => {
      dragPosition = undefined;
      pendingLook = undefined;
      dispatch({ kind: "clear" });
    },
    { signal },
  );
  input.addEventListener(
    "wheel",
    (event) => {
      if (!event.deltaY) return;
      event.preventDefault();
      dispatch({ kind: "wheel", deltaY: event.deltaY, deltaMode: event.deltaMode }, event);
    },
    { signal, passive: false },
  );
  const sendActivity = () => send({ kind: "activity", state: activity() });
  document.addEventListener("visibilitychange", sendActivity, { signal });
  window.addEventListener("focus", sendActivity, { signal });
  window.addEventListener("blur", sendActivity, { signal });
  reducedMotion.addEventListener("change", sendActivity, { signal });

  try {
    startupSignal.addEventListener("abort", cancel, { signal });
    const offscreen = canvas.transferControlToOffscreen();
    const minimap = hud.minimap.transferControlToOffscreen();
    const { origin, initialDestination, pickedSpawn, karstYaw, ocean } = source;
    send(
      {
        kind: "init",
        canvas: offscreen,
        minimap,
        source: { origin, initialDestination, pickedSpawn, karstYaw, ocean },
        viewport: size(),
        activity: activity(),
        review: rendererReview,
        ...settings,
      },
      [offscreen, minimap],
    );
    const capabilities = await startup.promise;
    startupSignal.removeEventListener("abort", cancel);
    startupSignal.throwIfAborted();
    resize.observe(input);
    sendActivity();

    const invoke = (method: StreetRenderCommand, args: unknown[]) => {
      send(
        { kind: "call", method, args } as StreetRenderWorkerRequest,
        transferredCommands.has(method) ? transferBuffers(args) : undefined,
      );
    };
    const local = {
      ...streetRenderEnvironment(invoke, signal),
      sampleWaterTiles(port: MessagePort) {
        send({ kind: "call", method: "sampleWaterTiles", args: [port] }, [port]);
      },
      dispose,
      savePose: () => pose,
      destination: () => destination,
      supportsCloudNoise: true,
      preparesSkyFields: capabilities.preparesSkyFields,
      supportsNativeClouds: true,
      supportsHdrSky: true,
      setMemoryListener(listener?: MemoryListener) {
        memoryListener = listener;
        send({ kind: "memory", enabled: !!listener });
        return true;
      },
      setSceneDrawListener(listener?: (counts: Readonly<StreetSceneDraws>) => void) {
        drawListener = listener;
        send({ kind: "drawCounts", enabled: Boolean(listener) });
        return true;
      },
      setFrameListener(listener?: (sample: StreetRenderFrame) => void) {
        frameListener = listener;
        send({ kind: "measureInput", enabled: Boolean(listener) });
      },
      setPaused(value: boolean) {
        invoke("setPaused", [value]);
        if (value) hud.fps.reset();
        else input.focus();
      },
      relocate(...args: Parameters<StreetView["relocate"]>) {
        if (source.karstYaw !== undefined) return false;
        const [position, yaw, pitch, fov = destination.fov] = args;
        destination = {
          position: [...position],
          heading: headingDegrees(yaw),
          pitch: (pitch * 180) / Math.PI,
          fov,
        };
        const localPosition = position.map(
          (value, axis) => value - source.origin[axis],
        ) as StreetPose["position"];
        pose = {
          ...pose,
          position: localPosition,
          yaw,
          pitch,
          fov,
          airborne: false,
          verticalSpeed: 0,
          hasFloor: true,
          entry: null,
          destination: { position: localPosition, yaw, pitch },
        };
        invoke("relocate", args);
        return true;
      },
      restorePose(value: StreetPose) {
        pose = value;
        destination = {
          position: value.position.map(
            (v, axis) => v + source.origin[axis],
          ) as StreetPose["position"],
          heading: headingDegrees(value.yaw),
          pitch: (value.pitch * 180) / Math.PI,
          fov: value.fov ?? destination.fov,
        };
        invoke("restorePose", [value]);
      },
      refreshRoadName() {
        hud.roadName?.(...destination.position);
      },
      refreshImagery() {},
      refreshRenderer() {},
      setTerrainDebug() {},
      setMeshDebugZoom() {},
      lockInspectionCamera() {},
    };
    const view = new Proxy(local, {
      get(target, key) {
        if (Reflect.has(target, key)) return Reflect.get(target, key);
        if (typeof key !== "string" || !commands.has(key)) return undefined;
        return (...args: unknown[]) => invoke(key as StreetRenderCommand, args);
      },
    }) as unknown as StreetRenderClientView;
    return { capabilities, view };
  } catch (error) {
    dispose();
    throw error;
  }
}
