import { streetNearPlane, validStreetNearPlane } from "../world/street-grid";
import type { MemoryListener } from "../webgpu/street-webgpu-memory";
import { installRendererMethods } from "../renderer-methods";
import { StreetViewShadowPass } from "./street-view-shadow-pass";
import { streetMeshMapDefaultZoom } from "../inspection/street-culling-debug-constants";
import { streetControlValue, streetWheelSteps } from "./street-controls";
import {
  streetFlightSpeeds,
  streetSpeedWheelMultiplier,
  streetWalkingSpeeds,
} from "./street-movement-constants";
import type { StreetWebgpuQualityOptions } from "../webgpu/street-webgpu-quality";
import { streetShadowMap } from "../lighting/street-shadow-constants";
import { releaseStreetScene } from "../webgpu/street-webgpu-retained-scene.hot";
import { StreetWebgpuResolution } from "../webgpu/street-webgpu-resolution.hot";
import { StreetWorkerFrameClock } from "./street-worker-frame-clock.hot";
import { StreetEdgeAA } from "../webgl/street-edge-aa";
import { install as installOpaque, disposeOpaque } from "../webgl/street-opaque-program";
import { rendererReview } from "../inspection/street-renderer-review";
import type { StreetSceneDraws } from "../inspection/street-draw-chart";
import type { StreetChunk, StreetMesh } from "../assets/street-mesh";
import type { Rect } from "../../map/recover";
import { StreetWorld } from "../world/street-world";
import { uniforms } from "../../map/view-gl";
import {
  defaultStreetFov,
  headingDegrees,
  maximumStreetPitch,
  streetDestinationAngles,
  type StreetDestination,
  type StreetEntry,
} from "./street-destination";
import type {
  StreetBlockTexture,
  StreetTerrainHeightUpload,
  StreetTextureImage,
} from "../terrain/street-terrain-material";
import type { RoadHeightMip } from "../materials/street-road-material";
import type { StreetCubeTexture } from "../environment/street-cube-texture";
import type { StreetPendingBox } from "../streaming/street-priority";
import type { StreetDebugMode } from "../inspection/street-terrain-debug";
import type { StreetConditions } from "../lighting/street-conditions";
import { streetLighting } from "../lighting/street-lighting";
import type { StreetEnvironment } from "../environment/street-environment";
import type { StreetWaterOptics } from "../water/street-water-optics";
import { sampleStreetWaterTiles } from "../webgpu/street-webgpu-water-fingerprints";
import type { StreetWaterMaterials } from "../water/street-water-materials";
import type { StreetWaterHeightCoverage } from "../water/street-inland-water";
import { StreetOceanWaves } from "../water/street-ocean-waves";
import { streetDistantShadowUnit, StreetShadows } from "../lighting/street-shadows";
import { StreetSky } from "../webgl/street-sky";
import { StreetNativeClouds } from "../environment/street-native-clouds";
import type { StreetCloudAssets } from "../environment/street-cloud-assets";
import { StreetFrameBudget } from "../webgl/street-frame-budget";
import type { StreetCanopyShadowMip } from "../foliage/street-canopy-atlas";
import { vertex, fragment, streetProgram } from "../webgl/street-webgl-program";
import {
  type StreetViewWorkerHud,
  type StreetViewSource,
  type StreetViewHud,
  type StreetViewWorkerHost,
  streetViewMovementKey,
  type StreetPose,
  type StreetViewInput,
} from "./street-view-types";
import { bindStreetWebglSamplers } from "../webgl/street-webgl-samplers";
import { type StreetViewFrameHotMethods, streetViewFrameHot } from "./street-view-frame.hot";
import { clamp, jumpSpeed, streetTimers } from "./street-view-frame-config";

export {
  streetViewMovementKey,
  type StreetPose,
  type StreetSpawn,
  type StreetViewHud,
  type StreetViewInput,
  type StreetViewSource,
  type StreetViewWorkerHost,
  type StreetViewWorkerHud,
} from "./street-view-types";

const forward = [-0.329, 0.944] as const;
const right = [forward[1], -forward[0]] as const;
const along = (x: number, y: number) => x * forward[0] + y * forward[1];
const across = (x: number, y: number) => x * right[0] + y * right[1];
type Floor = {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  cx: number;
  cy: number;
  cz: number;
  det: number;
  material: number;
  walkable: boolean;
};
const floorKey = (x: number, y: number) => `${Math.floor(x / 8)},${Math.floor(y / 8)}`;
const flightToggleWindow = 320;

export class StreetView {
  readonly gl: WebGL2RenderingContext | null;
  readonly edgeAA?: StreetEdgeAA;
  program: WebGLProgram | null = null;
  shadowPass?: StreetViewShadowPass;
  shaderSource = [vertex, fragment];
  locations: ReturnType<typeof uniforms> = () => null;
  readonly vao: WebGLVertexArrayObject | null = null;
  readonly geometry: WebGLBuffer | null = null;
  readonly elements: WebGLBuffer | null = null;
  readonly keys = new Set<string>();
  readonly floors = new Map<string, Floor[]>();
  readonly events = new AbortController();
  readonly rollerAction?: HTMLButtonElement;
  workerRoller?: StreetViewWorkerHud["roller"];
  rollerTarget?: string;
  frame = 0;
  workerFrameWake = 0;
  readonly workerFrameClock = new StreetWorkerFrameClock();
  paused = false;
  windowBlurred = false;
  deferredTextures: Parameters<StreetWorld["installTexture"]>[] = [];
  parallaxSample = 0;
  sceneDirty = true;
  lastCamera?: readonly [number, number, number, number, number];
  lastMotion = -Infinity;
  moving = false;
  motionTimer = 0;
  nextWaterFrame = Infinity;
  nextAnimationFrame = 0;
  readonly workerResolution = new StreetWebgpuResolution();
  waterTimer = 0;
  lighting: ReturnType<typeof streetLighting> | undefined;
  environment: StreetEnvironment | undefined;
  readonly reducedMotion: MediaQueryList | { matches: boolean };
  documentHidden = false;
  pixelRatio = 1;
  nextHud = 0;
  lastFrameStats?: ReturnType<StreetWorld["paint"]>;
  fixedFrameSize?: readonly [number, number];
  cameraRoll = 0;
  canvasSize: readonly [number, number] = [0, 0];
  count = 0;
  time = 0;
  x = 0;
  y = 0;
  z = 0;
  yaw = 0;
  pointerTurn = 0;
  fov = defaultStreetFov;
  nearPlane = streetNearPlane;
  pitch = 0;
  flying = false;
  airborne = false;
  verticalSpeed = 0;
  flightSpeed: number = streetFlightSpeeds.standard;
  walkSpeed: number = streetWalkingSpeeds.standard;
  lastSpace = -Infinity;
  dragPosition?: [number, number];
  inspectionCameraLock?: () => void;
  initialRegion = true;
  hasStreetInput = false;
  resize?: ResizeObserver;
  readonly world: StreetWorld | null;
  readonly shadows: StreetShadows;
  distantShadows?: StreetShadows;
  readonly shadowFloor = { x: 0, y: 0, z: 0, revision: -1, height: null as number | null };
  detailShadows?: StreetShadows;
  overheadOcclusion?: StreetShadows;
  sky?: StreetSky;
  nativeClouds?: StreetNativeClouds;
  frameBudget?: StreetFrameBudget;
  shadowTimer = 0;
  readonly karstYaw: number | undefined;
  readonly aerial: WebGLTexture | null;
  readonly aerialCanvas?: HTMLCanvasElement;
  texturePlanTimer = 0;
  aerialRect: Rect = [0, 0, 0, 0];
  aerialUsesOverview = false;
  minimapPosition: [number, number] | null = null;
  terrainDebugCanvas?: HTMLCanvasElement;
  terrainPriorityOverlay?: HTMLCanvasElement;
  meshDebugCanvas?: HTMLCanvasElement;
  meshDebugZoom = streetMeshMapDefaultZoom;
  cullingDebugMode: StreetDebugMode = "terrain";
  cullingDebugStatus?: HTMLOutputElement;
  terrainDebugFrame = 0;
  displayedBearing = -1;
  imageryDirty = true;
  imageryTimer = 0;

  constructor(
    public canvas: HTMLCanvasElement | undefined,
    public mesh: StreetMesh | StreetViewSource,
    public status: HTMLElement | undefined,
    public hud: StreetViewHud | undefined,
    public imagery?: (canvas: HTMLCanvasElement, rect: Rect, useOverview: boolean) => boolean,
    public workerHost?: StreetViewWorkerHost,
  ) {
    this.reducedMotion =
      "request" in mesh && mesh.initialDestination?.reducedMotion
        ? { matches: true }
        : canvas
          ? matchMedia("(prefers-reduced-motion: reduce)")
          : { matches: false };
    if (canvas) {
      this.rollerAction = document.createElement("button");
      this.aerialCanvas = document.createElement("canvas");
    }
    const preview = "request" in mesh ? mesh.webgpuPreview : undefined;
    const gl = preview
      ? null
      : (canvas?.getContext("webgl2", {
          alpha: false,
          antialias: false,
          stencil: true,
          powerPreference: "high-performance",
        }) ?? null);
    if (!preview && !gl) throw new Error("WebGL 2 is required for Street view.");
    this.gl = gl ?? null;
    if (preview) {
      preview.setTextureAdmissionWake(() => this.draw());
      preview.setInstancePreparationWake(() => this.draw());
      this.shadows = new StreetShadows(null, false, preview.maxTextureDimension2D);
      if (preview.needsLocalShadowSchedule)
        this.detailShadows = new StreetShadows(
          null,
          false,
          preview.maxTextureDimension2D,
          "detail",
        );
      if (preview.usesOverheadOcclusion)
        this.overheadOcclusion = new StreetShadows(
          null,
          false,
          preview.maxTextureDimension2D,
          "overhead",
        );
      if (preview.maxTextureDimension2D >= streetShadowMap.distantSize)
        this.distantShadows = new StreetShadows(null, true);
    } else {
      this.shadows = new StreetShadows(gl);
      if (gl && gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) > streetDistantShadowUnit)
        this.distantShadows = new StreetShadows(gl, true);
    }
    if (gl) {
      this.sky = new StreetSky(gl);
      this.nativeClouds = new StreetNativeClouds(gl);
      this.edgeAA = new StreetEdgeAA(gl);
      this.frameBudget = new StreetFrameBudget(gl);
      const skyIrradiance = this.sky.supportsIrradiance;
      this.program = streetProgram(gl, 0, skyIrradiance);
      if (rendererReview.opaque)
        installOpaque(gl, this.program, (mode) => streetProgram(gl, mode, skyIrradiance));
      this.locations = uniforms(gl, this.program);
      bindStreetWebglSamplers(
        this.gl,
        this.program,
        this.locations,
        this.sky,
        this.shadows,
        this.distantShadows,
      );
      this.vao = gl.createVertexArray();
      this.geometry = gl.createBuffer();
      this.elements = gl.createBuffer();
      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.geometry);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.elements);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(0);
    }
    this.karstYaw = "request" in mesh ? mesh.karstYaw : undefined;
    this.world =
      "request" in mesh
        ? new StreetWorld(
            gl,
            mesh.origin,
            mesh.request,
            mesh.requestTexture,
            mesh.requestNavigation,
            this.karstYaw !== undefined,
            mesh.requestVegetation,
            mesh.streamView,
            mesh.ocean
              ? new StreetOceanWaves(
                  gl,
                  mesh.ocean,
                  () => this.draw(),
                  mesh.webgpuPreview && {
                    available: () => Boolean(mesh.webgpuPreview?.acceptsStreamingSources),
                    prepareOcean: () => mesh.webgpuPreview!.prepareOcean(),
                    upload: (slot, wave) => mesh.webgpuPreview?.uploadOceanPhase(slot, wave),
                  },
                )
              : undefined,
            mesh.webgpuPreview,
            mesh.streamDepth,
            () => this.draw(),
            mesh.terrainPageOrder,
          )
        : null;
    this.aerial = gl?.createTexture() ?? null;
    if (gl && this.aerial) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.aerial);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array(4),
      );
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.aerial);
      gl.activeTexture(gl.TEXTURE0);
    }
    if ("vertices" in mesh) this.upload(mesh);
    if (gl) {
      gl.vertexAttrib2f(9, 1, 0);
      gl.enable(gl.DEPTH_TEST);
    }
    this.reset("request" in mesh ? mesh.initialDestination : undefined);
    if (!canvas || !this.rollerAction) return;
    const { signal } = this.events;
    const door = this.rollerAction;
    door.type = "button";
    door.className = "street-roller-action";
    door.hidden = true;
    canvas.after(door);
    door.addEventListener(
      "click",
      () => {
        if (
          this.rollerTarget &&
          this.world?.toggleRoller(
            this.rollerTarget,
            performance.now(),
            this.reducedMotion.matches ? 0 : 1400,
          )
        ) {
          canvas.focus();
          this.draw();
        }
      },
      { signal },
    );
    document.addEventListener("visibilitychange", () => this.updateActivity(), { signal });
    window.addEventListener(
      "blur",
      () => {
        this.windowBlurred = true;
        this.updateActivity();
      },
      { signal },
    );
    window.addEventListener(
      "focus",
      () => {
        this.windowBlurred = false;
        this.updateActivity();
      },
      { signal },
    );
    if ("addEventListener" in this.reducedMotion)
      this.reducedMotion.addEventListener("change", () => this.draw(), { signal });
    canvas.addEventListener(
      "pointerdown",
      (event) => {
        if (event.button !== 0 || this.inspectionCameraLock) return;
        canvas.focus();
        this.dragPosition = [event.clientX, event.clientY];
        canvas.setPointerCapture(event.pointerId);
      },
      { signal },
    );
    canvas.addEventListener(
      "pointermove",
      (event) => {
        if (!this.dragPosition) return;
        const [x, y] = this.dragPosition;
        this.dragPosition = [event.clientX, event.clientY];
        this.look({ movementX: event.clientX - x, movementY: event.clientY - y });
      },
      { signal },
    );
    canvas.addEventListener(
      "lostpointercapture",
      () => {
        this.dragPosition = undefined;
      },
      { signal },
    );
    canvas.addEventListener("keydown", (event) => this.keyDown(event), { signal });
    canvas.addEventListener(
      "keyup",
      (event) => {
        if (this.keys.delete(event.code)) this.draw();
      },
      { signal },
    );
    canvas.addEventListener(
      "blur",
      () => {
        this.keys.clear();
        this.lastSpace = -Infinity;
      },
      { signal },
    );
    canvas.addEventListener("wheel", (event) => this.wheel(event), { signal, passive: false });
    this.resize = this.observeCanvas();
  }

  observeCanvas() {
    const resize = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width !== this.canvasSize[0] || height !== this.canvasSize[1]) {
        this.canvasSize = [width, height];
        this.world?.invalidateViewDepth();
      }
      this.draw();
    });
    if (this.canvas) resize.observe(this.canvas);
    return resize;
  }

  look(event: Pick<PointerEvent, "movementX" | "movementY">) {
    if (!event.movementX && !event.movementY) return;
    this.hasStreetInput = true;
    const { yaw, pitch } = this;
    this.yaw -= event.movementX * 0.003;
    this.pointerTurn += this.yaw - yaw;
    this.pitch = clamp(
      this.pitch - event.movementY * 0.003,
      -maximumStreetPitch,
      maximumStreetPitch,
    );
    if (this.yaw !== yaw || this.pitch !== pitch) this.world?.invalidateViewDepth();
    this.draw(false);
  }

  keyDown(event: Pick<KeyboardEvent, "code" | "repeat" | "timeStamp" | "preventDefault">) {
    if (!streetViewMovementKey(event.code)) return;
    event.preventDefault();
    if (this.inspectionCameraLock) return;
    if (this.keys.has(event.code)) return;
    this.hasStreetInput = true;
    if (event.code === "Space" && !event.repeat) this.pressSpace(event.timeStamp);
    this.keys.add(event.code);
    this.draw();
  }

  get movementSpeed() {
    return this.flying ? this.flightSpeed : this.walkSpeed;
  }

  get movementSpeedRange() {
    return this.flying ? streetFlightSpeeds : streetWalkingSpeeds;
  }

  setNearPlane(meters: number) {
    if (meters === this.nearPlane || !validStreetNearPlane(meters)) return;
    this.nearPlane = meters;
    this.draw();
  }

  setMovementSpeed(speed: number) {
    const { minimum, maximum } = this.movementSpeedRange;
    const next = clamp(speed, minimum, maximum);
    if (next === this.movementSpeed) return;
    if (this.flying) this.flightSpeed = next;
    else this.walkSpeed = next;
    this.draw();
  }

  setMovementSpeedPosition(position: number) {
    this.setMovementSpeed(streetControlValue(position, this.movementSpeedRange));
  }

  wheel(event: Pick<WheelEvent, "deltaY" | "deltaMode" | "preventDefault">) {
    if (!event.deltaY) return;
    event.preventDefault();
    this.setMovementSpeed(
      this.movementSpeed * streetSpeedWheelMultiplier ** streetWheelSteps(event),
    );
  }

  savePose(): StreetPose {
    return {
      position: [this.x, this.y, this.z],
      yaw: this.yaw,
      pitch: this.pitch,
      flying: this.flying,
      airborne: this.airborne,
      flightSpeed: this.flightSpeed,
      walkSpeed: this.walkSpeed,
      verticalSpeed: this.verticalSpeed,
      hasFloor: this.hasFloor,
      entry: this.entrySpawn,
      destination: this.teleportEntry,
      fov: this.fov,
    };
  }
  destination(): Required<StreetDestination> {
    const [x, y] = this.position;
    return {
      position: [x, y, this.mesh.origin[2] + this.z],
      heading: headingDegrees(this.yaw),
      pitch: (this.pitch * 180) / Math.PI,
      fov: this.fov,
    };
  }

  lockInspectionCamera(onNavigate?: () => void) {
    this.inspectionCameraLock = onNavigate;
    if (!onNavigate) return;
    this.keys.clear();
    this.dragPosition = undefined;
    this.lastSpace = -Infinity;
    this.lastMotion = -Infinity;
  }

  restorePose(pose: StreetPose) {
    this.inspectionCameraLock?.();
    this.world?.resetInteriorCamera();
    const relocated =
      Math.hypot(this.x - pose.position[0], this.y - pose.position[1], this.z - pose.position[2]) >
      320;
    if (relocated) this.sky?.invalidate();
    if (relocated || Math.abs(this.fov - (pose.fov ?? defaultStreetFov)) > 10)
      this.frameBudget?.reset();
    [this.x, this.y, this.z] = pose.position;
    this.yaw = pose.yaw;
    this.pitch = pose.pitch;
    this.flying = pose.flying;
    this.airborne = pose.airborne;
    this.fov = pose.fov ?? defaultStreetFov;
    this.flightSpeed = pose.flightSpeed;
    this.walkSpeed = pose.walkSpeed ?? streetWalkingSpeeds.standard;
    this.verticalSpeed = pose.verticalSpeed;
    this.hasFloor = pose.hasFloor;
    this.entrySpawn = pose.entry;
    this.teleportEntry = pose.destination;
    this.initialRegion = false;
    this.draw();
  }

  relocate(
    position: readonly [number, number, number],
    yaw: number,
    pitch: number,
    fov = this.fov,
  ) {
    if (!this.world || this.karstYaw !== undefined) return false;
    const local = position.map((value, i) => value - this.mesh.origin[i]) as [
      number,
      number,
      number,
    ];
    this.restorePose({
      ...this.savePose(),
      position: local,
      yaw,
      pitch,
      fov,
      airborne: false,
      verticalSpeed: 0,
      hasFloor: true,
      entry: null,
      destination: { position: local, yaw, pitch },
    });
    this.keys.clear();
    return true;
  }

  installPending(boxes: StreetPendingBox[]) {
    if (this.world?.installPending(boxes)) this.draw();
  }
  installGeometryRead(
    id: string | undefined,
    archives: number[],
    terrain: StreetPendingBox[],
    terrainFailures: string[],
  ) {
    if (this.world?.installGeometryRead(id, archives, terrain, terrainFailures))
      this.paintTerrainDebug();
  }
  installTerrainPlan(tiles: StreetPendingBox[]) {
    this.world?.installTerrainPlan(tiles);
    if (this.terrainDebugCanvas) this.paintTerrainDebug();
  }
  stopPipelineTiming() {
    this.world?.stopPipelineTiming();
  }

  setTerrainScheduler(enabled: boolean) {
    this.world?.setTerrainScheduler(enabled);
    this.redraw();
  }

  setTerrainDebug(
    canvas?: HTMLCanvasElement,
    mode: StreetDebugMode = "terrain",
    status?: HTMLOutputElement,
    meshCanvas?: HTMLCanvasElement,
    meshZoom = streetMeshMapDefaultZoom,
    priorityOverlay?: HTMLCanvasElement,
  ) {
    this.terrainDebugCanvas = canvas;
    this.terrainPriorityOverlay = priorityOverlay;
    this.meshDebugCanvas = meshCanvas;
    this.meshDebugZoom = meshZoom;
    this.cullingDebugMode = mode;
    this.cullingDebugStatus = status;
    this.world?.setTerrainStreamingDebug(
      Boolean(canvas) && mode === "terrain-streaming",
      Boolean(priorityOverlay),
    );
    this.world?.setCullingDebug(
      Boolean(canvas) && mode === "terrain",
      Boolean(canvas) && (mode === "meshes" || mode === "mesh-closeup"),
    );
    cancelAnimationFrame(this.terrainDebugFrame);
    this.terrainDebugFrame = 0;
    if (canvas) this.draw();
  }
  setMeshDebugZoom(zoom: number) {
    if (this.meshDebugZoom === zoom) return;
    this.meshDebugZoom = zoom;
    if (this.meshDebugCanvas && !this.terrainDebugFrame)
      this.terrainDebugFrame = requestAnimationFrame(() => {
        this.terrainDebugFrame = 0;
        if (!this.paused && !this.backgrounded) this.paintTerrainDebug();
      });
  }
  installBridgeLods(links: [string, NonNullable<StreetChunk["placementLod"]>][]) {
    if (this.world?.installBridgeLods(links)) this.draw();
  }

  refreshAssets() {
    this.world?.update(this.x, this.y, true);
  }

  refreshTextures() {
    this.deferredTextures.length = 0;
    this.world?.refreshTextures();
  }

  refreshRenderer() {
    const { gl } = this;
    if (gl) {
      this.sky ??= new StreetSky(gl);
      this.nativeClouds ??= new StreetNativeClouds(gl);
      if (!this.world?.usesNativeRenderer) this.frameBudget ??= new StreetFrameBudget(gl);
      if (
        !this.world?.usesNativeRenderer &&
        !this.distantShadows &&
        gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) > streetDistantShadowUnit
      )
        this.distantShadows = new StreetShadows(gl, true);
      if (
        !this.world?.usesNativeRenderer &&
        (this.shaderSource[0] !== vertex || this.shaderSource[1] !== fragment)
      ) {
        const sky = new StreetSky(gl);
        const skyIrradiance = sky.supportsIrradiance;
        const next = streetProgram(gl, 0, skyIrradiance);
        disposeOpaque(gl);
        gl.deleteProgram(this.program);
        this.program = next;
        if (rendererReview.opaque)
          installOpaque(gl, next, (mode) => streetProgram(gl, mode, skyIrradiance));
        this.locations = uniforms(gl, next);
        this.shaderSource = [vertex, fragment];
        if (this.world) this.world.shadowRevision++;
        const noise = this.sky.cloudNoiseSource;
        this.sky.dispose();
        this.sky = sky;
        if (noise) this.sky.setCloudNoise(noise);
      }
      if (this.shadowPass?.refresh(gl) && this.world) this.world.shadowRevision++;
    }
    bindStreetWebglSamplers(
      this.gl,
      this.program,
      this.locations,
      this.sky,
      this.shadows,
      this.distantShadows,
    );
    if (this.world) Object.setPrototypeOf(this.world, StreetWorld.prototype);
    if (!this.canvasSize) {
      this.canvasSize = [this.canvas?.clientWidth ?? 0, this.canvas?.clientHeight ?? 0];
      this.resize?.disconnect();
      this.resize = this.observeCanvas();
    }
    this.draw();
  }

  toggleFlight() {
    this.hasStreetInput = true;
    this.flying = !this.flying;
    this.airborne = !this.flying;
    this.verticalSpeed = 0;
    this.lastSpace = -Infinity;
    this.draw();
  }

  pressSpace(now: number) {
    if (now - this.lastSpace <= flightToggleWindow) {
      this.toggleFlight();
      return;
    }
    this.lastSpace = now;
    if (!this.flying && !this.airborne && (!this.world || this.hasFloor)) {
      this.airborne = true;
      this.verticalSpeed = jumpSpeed;
    }
  }

  upload(mesh: StreetMesh) {
    const { gl } = this,
      { vertices, indices } = mesh;
    if (!gl) return;
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const a = mesh.indices[i] * 4,
        b = mesh.indices[i + 1] * 4,
        c = mesh.indices[i + 2] * 4;
      const [ax, ay, az] = vertices.slice(a, a + 3),
        [bx, by, bz] = vertices.slice(b, b + 3),
        [cx, cy, cz] = vertices.slice(c, c + 3);
      const material = vertices[a + 3];
      if (material >= 32 && material < 40) continue;
      const det = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(det) < 1e-5) continue;
      const dz1 = bz - az,
        dz2 = cz - az;
      const dx = (dz1 * (cy - ay) - dz2 * (by - ay)) / det;
      const dy = ((bx - ax) * dz2 - (cx - ax) * dz1) / det;
      const walkable =
        Math.hypot(dx, dy) <= 1.2 && !(material < 16 && Math.max(az, bz, cz) > -0.75);
      const floor = { ax, ay, az, bx, by, bz, cx, cy, cz, det, material, walkable };
      for (
        let y = Math.floor(Math.min(ay, by, cy) / 8);
        y <= Math.floor(Math.max(ay, by, cy) / 8);
        y++
      )
        for (
          let x = Math.floor(Math.min(ax, bx, cx) / 8);
          x <= Math.floor(Math.max(ax, bx, cx) / 8);
          x++
        ) {
          const key = `${x},${y}`,
            bucket = this.floors.get(key);
          if (bucket) bucket.push(floor);
          else this.floors.set(key, [floor]);
        }
    }
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    this.count = indices.length;
  }

  surface(x: number, y: number, maximum = this.z + 0.61, ceilingFrom?: number) {
    const a = Math.abs(along(x, y)),
      side = Math.abs(across(x, y));
    const wasInside =
      Math.abs(along(this.x, this.y)) < 27 &&
      Math.abs(across(this.x, this.y)) < 1.3 &&
      this.z < -0.7;
    if (ceilingFrom === undefined && wasInside && a < 27 && side > 1.15) return null;
    const underRoof = wasInside && a < 26;
    let best = ceilingFrom === undefined ? -Infinity : Infinity;
    for (const floor of this.floors.get(floorKey(x, y)) ?? []) {
      const { ax, ay, az, bx, by, bz, cx, cy, cz, det, material } = floor;
      if (ceilingFrom === undefined && (!floor.walkable || (underRoof && material >= 16))) continue;
      const u = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / det;
      const v = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / det;
      if (u < -0.002 || v < -0.002 || u + v > 1.002) continue;
      const height = az + u * (bz - az) + v * (cz - az);
      if (height > maximum) continue;
      if (ceilingFrom === undefined) best = Math.max(best, height);
      else if (height >= ceilingFrom) best = Math.min(best, height);
    }
    return Number.isFinite(best) ? best : null;
  }

  reset(initialDestination?: StreetEntry) {
    this.inspectionCameraLock?.();
    this.pointerTurn = 0;
    this.world?.resetInteriorCamera();
    this.flying = false;
    this.airborne = false;
    this.verticalSpeed = 0;
    this.flightSpeed = streetFlightSpeeds.standard;
    this.walkSpeed = streetWalkingSpeeds.standard;
    this.lastSpace = -Infinity;
    this.keys.clear();
    const defaultYaw = Math.atan2(forward[1], forward[0]),
      defaultPitch = -0.07;
    if (initialDestination) {
      this.flying = initialDestination.flying ?? false;
      if (initialDestination.speed !== undefined) {
        const { minimum, maximum } = this.movementSpeedRange;
        const speed = clamp(initialDestination.speed, minimum, maximum);
        if (this.flying) this.flightSpeed = speed;
        else this.walkSpeed = speed;
      }
      if (this.world?.webgpuPreview) {
        this.world.webgpuPreview.sky.cloudOffsetKm = initialDestination.cloudOffsetKm;
        this.fixedFrameSize = initialDestination.frameSize;
        this.cameraRoll = initialDestination.roll ?? 0;
      }
      const { yaw, pitch, fov } = streetDestinationAngles(initialDestination, {
        yaw: defaultYaw,
        pitch: defaultPitch,
        fov: this.fov,
      });
      this.teleportEntry = { position: [0, 0, 0], yaw, pitch };
      this.fov = fov ?? defaultStreetFov;
      this.initialRegion = false;
    }
    if (this.world && this.teleportEntry) {
      const { position, yaw, pitch } = this.teleportEntry;
      [this.x, this.y, this.z] = position;
      this.yaw = yaw;
      this.pitch = pitch;
      this.hasFloor = true;
      this.draw();
      this.canvas?.focus();
      return;
    }
    if (this.world) {
      // The entry origin comes from an archived navigation polygon above the mesh floor.
      const caveHeight = this.karstYaw === undefined ? null : this.world.floor(0, 0, 0, true);
      const entry = this.entrySpawn;
      const entryHeight = entry ? this.world.floor(entry.x, entry.y, entry.z) : null;
      const saved =
        entry && entryHeight !== null && Math.abs(entryHeight - entry.z) < 0.35
          ? { ...entry, z: entryHeight }
          : null;
      const picked = "pickedSpawn" in this.mesh ? this.mesh.pickedSpawn : undefined;
      this.flying = picked?.flying === true;
      const pickedHeight = picked && !picked.flying ? this.pickedFloor(picked.matchHeight) : null;
      const start = picked
        ? pickedHeight === null
          ? null
          : { x: 0, y: 0, z: pickedHeight, yaw: defaultYaw }
        : this.karstYaw === undefined
          ? (saved ?? this.world.spawn(-this.mesh.origin[2]) ?? this.world.spawn())
          : caveHeight !== null && Math.abs(caveHeight) <= 0.35
            ? { x: 0, y: 0, z: caveHeight, yaw: this.karstYaw }
            : null;
      if (start && this.karstYaw === undefined && this.initialRegion && !this.hasStreetInput)
        this.entrySpawn = start;
      this.hasFloor = start !== null;
      this.x = start?.x ?? 0;
      this.y = start?.y ?? 0;
      this.z = start?.z ?? 0;
      this.yaw = start?.yaw ?? defaultYaw;
    } else {
      this.x = -32 * forward[0];
      this.y = -32 * forward[1];
      this.z = -1.4;
      this.z = this.surface(this.x, this.y) ?? -1.4;
      this.yaw = defaultYaw;
    }
    this.pitch = defaultPitch;
    this.draw();
    this.canvas?.focus();
  }
  hasFloor = false;
  teleportEntry: StreetPose["destination"];
  entrySpawn: ReturnType<StreetWorld["spawn"]> = null;
  pickedFloor(matchHeight: boolean) {
    const floor = matchHeight ? this.world?.floorBelow(0, 0, 1) : this.world?.floor(0, 0);
    return floor === undefined || floor === null || (matchHeight && floor < -1) ? null : floor;
  }
  installRegion(wanted: string[] | null, meshes: StreetChunk[], error?: string) {
    if (!this.world) return;
    const redraw = this.world.install(wanted, meshes, error);
    if (redraw) this.minimapPosition = null;
    const zBefore = this.z;
    const picked = "pickedSpawn" in this.mesh ? this.mesh.pickedSpawn : undefined;
    if (
      picked &&
      !picked.flying &&
      this.x === 0 &&
      this.y === 0 &&
      !this.hasStreetInput &&
      !this.flying &&
      !this.airborne
    ) {
      const height = this.pickedFloor(picked.matchHeight);
      if (height !== null) {
        this.z = height;
        this.hasFloor = true;
      }
    } else if (!this.hasFloor && !this.flying && !this.airborne) this.reset();
    if (wanted) {
      if (
        !picked &&
        this.karstYaw === undefined &&
        this.initialRegion &&
        !this.hasStreetInput &&
        this.hasFloor &&
        this.mesh.origin[2] + this.z < 0
      ) {
        const start = this.world.spawn(-this.mesh.origin[2]);
        if (start) {
          this.entrySpawn = start;
          this.x = start.x;
          this.y = start.y;
          this.z = start.z;
          this.yaw = start.yaw;
        }
      }
      this.initialRegion = false;
    }
    if (redraw || zBefore !== this.z) this.draw();
  }
  installTexture(
    id: string,
    image: StreetTextureImage | null,
    ground: boolean,
    compressed?: StreetBlockTexture,
    cube?: StreetCubeTexture,
    roadHeight?: RoadHeightMip[],
    nativeReload?: number,
    canopyShadowMips?: StreetCanopyShadowMip[],
    waterCoverage?: StreetWaterHeightCoverage,
    mipSide?: number,
    packedTerrainHeight?: StreetTerrainHeightUpload,
  ) {
    if (!this.world) return;
    if (this.backgrounded || this.deferredTextures.length) {
      // Leave these requests pending in StreetWorld until their replies can be
      // uploaded. The existing read slots bound the replies retained here.
      this.deferredTextures.push([
        id,
        image,
        ground,
        compressed,
        cube,
        roadHeight,
        nativeReload,
        canopyShadowMips,
        waterCoverage,
        mipSide,
        packedTerrainHeight,
      ]);
    } else {
      this.world.installTexture(
        id,
        image,
        ground,
        compressed,
        cube,
        roadHeight,
        nativeReload,
        canopyShadowMips,
        waterCoverage,
        mipSide,
        packedTerrainHeight,
      );
      this.world.refillTextureSlots();
    }
    this.draw();
  }
  setNavigation(enabled: boolean) {
    this.world?.setNavigation(enabled);
    this.draw();
  }
  installNavigation(wanted: string[], meshes: StreetChunk[]) {
    this.world?.installNavigation(wanted, meshes);
    this.draw();
  }
  installVegetation(wanted: string[] | null, meshes: StreetChunk[]) {
    if (this.world?.install(wanted, meshes, undefined, "vegetation")) this.draw();
  }
  installInteriors(wanted: string[] | null, meshes: StreetChunk[], complete: boolean) {
    if (this.world?.installInteriors(wanted, meshes, complete)) this.draw();
  }
  get position() {
    return [this.mesh.origin[0] + this.x, this.mesh.origin[1] + this.y] as const;
  }
  refreshImagery() {
    if (!this.imagery || this.imageryTimer) return;
    this.imageryTimer = streetTimers.setTimeout(() => {
      this.imageryTimer = 0;
      this.imageryDirty = true;
      this.draw();
    }, 140);
  }

  refreshRoadName() {
    const [x, y, z] = this.mesh.origin;
    this.hud?.roadName?.(x + this.x, y + this.y, z + this.z);
  }

  updateWorkerViewport(width: number, height: number, ratio: number) {
    this.canvasSize = [width, height];
    this.pixelRatio = ratio;
    this.world?.invalidateViewDepth();
    this.draw();
  }

  updateWorkerActivity(hidden: boolean, blurred: boolean, reducedMotion: boolean) {
    this.documentHidden = hidden;
    this.windowBlurred = blurred;
    if (!("addEventListener" in this.reducedMotion))
      this.reducedMotion.matches =
        reducedMotion ||
        ("request" in this.mesh && this.mesh.initialDestination?.reducedMotion === true);
    this.updateActivity();
  }

  workerInput(input: StreetViewInput) {
    switch (input.kind) {
      case "look":
        this.look(input);
        break;
      case "key":
        if (input.down)
          this.keyDown({
            code: input.code,
            repeat: input.repeat ?? false,
            timeStamp: input.timeStamp ?? performance.now(),
            preventDefault() {},
          });
        else if (this.keys.delete(input.code)) this.draw();
        break;
      case "wheel":
        this.wheel({ ...input, preventDefault() {} });
        break;
      case "clear":
        this.keys.clear();
        this.lastSpace = -Infinity;
        break;
      case "roller":
        if (
          this.world?.toggleRoller(
            input.id,
            performance.now(),
            this.reducedMotion.matches ? 0 : 1400,
          )
        )
          this.draw();
        break;
    }
  }

  get backgrounded() {
    return this.hidden || this.windowBlurred;
  }

  stopFrame() {
    const preview = this.world?.webgpuPreview;
    if (preview?.retainedScene) releaseStreetScene(preview);
    this.nextAnimationFrame = 0;
    this.workerResolution.reset();
    this.workerFrameClock.reset();
    this.keys.clear();
    this.dragPosition = undefined;
    this.lastSpace = -Infinity;
    this.nextWaterFrame = Infinity;
    this.cancelWaterTimer();
    this.cancelRenderFrame();
    clearTimeout(this.motionTimer);
    this.motionTimer = 0;
    clearTimeout(this.shadowTimer);
    this.shadowTimer = 0;
    clearTimeout(this.texturePlanTimer);
    this.texturePlanTimer = 0;
    this.hud?.fps.reset();
  }

  updateActivity() {
    if (this.backgrounded) this.stopFrame();
    else {
      this.time = performance.now();
      this.draw();
    }
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    if (paused) this.stopFrame();
    else {
      this.updateActivity();
      this.canvas?.focus();
    }
  }
  redraw() {
    this.draw();
  }

  setMemoryListener(listener?: MemoryListener) {
    if (!("request" in this.mesh) || !this.mesh.webgpuPreview) return false;
    const preview = this.mesh.webgpuPreview;
    preview.memoryListener = listener;
    preview.nextMemorySample = 0;
    if (listener) this.draw();
    return true;
  }
  setSceneDrawListener(listener?: (counts: Readonly<StreetSceneDraws>) => void) {
    if (!("request" in this.mesh) || !this.mesh.webgpuPreview) return false;
    this.mesh.webgpuPreview.setSceneDrawListener(listener);
    this.draw();
    return true;
  }

  setLiveGraphicsQuality(quality: StreetWebgpuQualityOptions) {
    const preview = this.world?.setLiveGraphicsQuality(quality);
    if (!preview) return;
    if (preview.needsLocalShadowSchedule) {
      this.detailShadows ??= new StreetShadows(
        null,
        false,
        preview.maxTextureDimension2D,
        "detail",
      );
    } else {
      this.detailShadows?.dispose();
      this.detailShadows = undefined;
    }
    if (preview.usesOverheadOcclusion) {
      this.overheadOcclusion ??= new StreetShadows(
        null,
        false,
        preview.maxTextureDimension2D,
        "overhead",
      );
    } else {
      this.overheadOcclusion?.dispose();
      this.overheadOcclusion = undefined;
    }
    this.redraw();
  }

  setOceanLevel(meters: number) {
    if (!this.world?.usesNativeRenderer || this.world.oceanLevelMeters === meters) return;
    this.world.oceanLevelMeters = meters;
    this.world.webgpuPreview?.invalidateWaterReflection();
    this.redraw();
  }

  setLighting(
    enabled: boolean,
    minute: number,
    cloudCover = 0.55,
    environment = this.environment,
    conditions?: StreetConditions,
  ) {
    this.environment = environment;
    this.lighting = enabled
      ? streetLighting(
          minute,
          cloudCover,
          environment,
          this.world?.webgpuPreview ? conditions : undefined,
        )
      : undefined;
    this.world?.setLighting(this.lighting);
    this.draw();
  }

  get preparesSkyFields() {
    return Boolean(
      this.world?.usesNativeRenderer && this.world.webgpuPreview?.sky.preparesSkyFields,
    );
  }
  get supportsCloudNoise() {
    return this.sky?.supportsCloudNoise || Boolean(this.world?.supportsNativeSky);
  }
  get supportsNativeClouds() {
    return this.nativeClouds?.supported || Boolean(this.world?.supportsNativeSky);
  }
  get supportsHdrSky() {
    return this.sky?.supportsHdr ?? Boolean(this.world?.supportsNativeSky);
  }

  setCloudNoise(noise: Uint8Array<ArrayBuffer>) {
    const updated = this.world?.usesNativeRenderer
      ? this.world.setCloudNoise(noise)
      : this.sky?.setCloudNoise(noise);
    if (updated) this.draw();
  }

  setTerrainNoise(source: Uint8Array<ArrayBuffer>) {
    if (this.world?.setTerrainNoise(source)) this.draw();
  }
  setPlantMotion(source: Uint8Array<ArrayBuffer>) {
    if (this.world?.setPlantMotion(source)) this.draw();
  }

  setNativeClouds(assets: StreetCloudAssets) {
    if (this.world?.usesNativeRenderer) {
      if (this.world.setNativeClouds(assets)) this.draw();
    } else if (this.nativeClouds?.upload(assets)) {
      this.sky?.invalidate();
      this.draw();
    }
  }

  sampleWaterTiles(port: MessagePort) {
    sampleStreetWaterTiles(this.world?.webgpuPreview?.device, port);
  }

  setWaterOptics(optics: StreetWaterOptics) {
    if (this.world?.setWaterOptics(optics)) this.draw();
  }

  setWaterTileRegion(optics?: StreetWaterOptics) {
    if (this.world?.setWaterTileRegion(optics)) this.draw();
  }

  setWaterMaterials(materials: StreetWaterMaterials) {
    if (this.world?.setWaterMaterials(materials)) this.draw();
  }
  dispose() {
    this.cancelWaterTimer();
    cancelAnimationFrame(this.terrainDebugFrame);
    this.deferredTextures.length = 0;
    this.hud?.fps.reset();
    this.events.abort();
    this.rollerAction?.remove();
    this.resize?.disconnect();
    clearTimeout(this.imageryTimer);
    clearTimeout(this.texturePlanTimer);
    clearTimeout(this.motionTimer);
    clearTimeout(this.shadowTimer);
    if (this.hud) {
      this.hud.bearing.textContent = "";
      this.hud.marker.style.removeProperty("transform");
      const minimap = this.hud.minimap;
      minimap.getContext("2d")?.clearRect(0, 0, minimap.width, minimap.height);
    }
    this.world?.dispose();
    this.shadows.dispose();
    this.edgeAA?.dispose();
    this.distantShadows?.dispose();
    this.detailShadows?.dispose();
    this.overheadOcclusion?.dispose();
    if (this.gl) this.shadowPass?.dispose(this.gl);
    this.sky?.dispose();
    this.nativeClouds?.dispose();
    this.frameBudget?.dispose();
    this.gl?.deleteTexture(this.aerial);
    this.cancelRenderFrame();
    this.gl?.deleteBuffer(this.geometry);
    this.gl?.deleteBuffer(this.elements);
    if (this.gl) disposeOpaque(this.gl);
    this.gl?.deleteVertexArray(this.vao);
    this.gl?.deleteProgram(this.program);
  }
}

export interface StreetView extends StreetViewFrameHotMethods {}

installRendererMethods(StreetView.prototype, streetViewFrameHot);
