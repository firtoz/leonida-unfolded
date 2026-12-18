import { drawStreetWebglSky } from "../webgl/street-webgl-sky.hot";
import { drawStreetMinimap } from "./street-view-minimap.hot";
import { StreetViewShadowPass } from "./street-view-shadow-pass";
import { streetRendererTrace } from "../inspection/street-pipeline-trace";
import {
  streetWebgpuFramePacing,
  streetWebgpuResolution,
  streetWebgpuWorkerFrameWakeMilliseconds,
} from "../webgpu/street-webgpu-constants";
import {
  canRetainStreetScene,
  redrawStreetScene,
  streetTurnSelectionYaw,
} from "../webgpu/street-webgpu-retained-scene.hot";
import { prepareStreetSelection, streetShadowFloor } from "../world/street-world-preparation.hot";
import { streetControlPosition } from "./street-controls";
import { streetRunSpeedMultiplier } from "./street-movement-constants";
import { streetLocalShadow, streetOverheadOcclusion } from "../lighting/street-shadow-constants";
import { rendererReview } from "../inspection/street-renderer-review";
import { CELL } from "../../map/recover";
import { streetNearPlane } from "../world/street-grid";
import { headingDegrees, maximumStreetPitch, streetProjection } from "./street-destination";
import type { StreetStreamView } from "../streaming/street-priority";
import {
  paintStreetMeshFrustum,
  paintStreetTerrainDebug,
  paintStreetTerrainStreaming,
  paintStreetTerrainStreamingOverlay,
} from "../inspection/street-terrain-debug";
import { streetProjectionFarPlane } from "../lighting/street-lighting";
import { streetWaterAnimation } from "../water/street-water-constants";
import type { StreetShadowTarget } from "../lighting/street-shadows";
import type { Bounds } from "../../map/native-spatial";
import { type StreetView } from "./street-view";
import { headHeight } from "./street-view-frame-config";
import {
  movementSpeedFormat,
  compassPoints,
  streetTimers,
  gravity,
  clamp,
  motionSettleTime,
  movingPixelBudget,
} from "./street-view-frame-config";

export interface StreetViewFrameHotMethods {
  paintTerrainDebug(): void;
  paintShadowCascade(
    center: StreetStreamView["eye"],
    inside: (bounds: Bounds) => boolean,
    axes: number[][],
    settled: boolean,
    target: StreetShadowTarget,
    camera: StreetStreamView,
  ): void;
  uploadImagery(): void;
  drawHud(): void;
  publishFrameHud(now: number, throttle: boolean): void;
  readonly hidden: boolean;
  draw(sceneChanged?: boolean): void;
  cancelRenderFrame(): void;
  uploadDeferredTextures(): void;
  cancelWaterTimer(): void;
  scheduleWaterFrame(): void;
  animateWater(visible: boolean, now: number, tick: boolean): void;
  moveVertical(dt: number): boolean;
  render(now: number, fromTimer?: boolean): void;
}

export const streetViewFrameHot: StreetViewFrameHotMethods & ThisType<StreetView> = {
  paintTerrainDebug() {
    if (!this.terrainDebugCanvas) return;
    if (this.cullingDebugMode === "terrain-streaming") {
      const debug = this.world?.terrainStreamingDebugView();
      if (debug) paintStreetTerrainStreaming(this.terrainDebugCanvas, debug.camera, debug.pages);
      return;
    }
    if (this.cullingDebugMode !== "terrain") {
      const closeup = this.cullingDebugMode === "mesh-closeup";
      const world = this.world;
      const debug = world?.meshDebugView(closeup, this.meshDebugZoom);
      if (!world || !debug) return;
      if (this.meshDebugCanvas && debug.native) world.paintMeshMap(this.meshDebugCanvas, debug);
      paintStreetMeshFrustum(this.terrainDebugCanvas, debug.camera, debug.range);
      const width = debug.range * 2;
      const coverage = `${width < 1 ? width.toFixed(1) : Math.round(width)} m across`;
      const occlusion = !debug.native
        ? "Draw and occlusion tracking requires WebGPU"
        : !debug.occlusion
          ? "Occlusion not applied yet"
          : "Occlusion results applied";
      const status = debug.native ? `${coverage} · ${occlusion}` : occlusion;
      if (this.cullingDebugStatus && this.cullingDebugStatus.value !== status)
        this.cullingDebugStatus.value = status;
      return;
    }
    const debug = this.world?.terrainDebugView();
    if (!debug) return;
    paintStreetTerrainDebug(this.terrainDebugCanvas, debug.camera, debug.tiles);
    if (debug.pendingImagery && !this.terrainDebugFrame)
      this.terrainDebugFrame = requestAnimationFrame(() => {
        this.terrainDebugFrame = 0;
        this.paintTerrainDebug();
      });
  },

  paintShadowCascade(
    center: StreetStreamView["eye"],
    inside: (bounds: Bounds) => boolean,
    axes: number[][],
    settled: boolean,
    target: StreetShadowTarget,
    camera: StreetStreamView,
  ) {
    if (!this.world || !this.lighting) return;
    (this.shadowPass ??= new StreetViewShadowPass()).paint(
      this.gl,
      this.world,
      this.lighting,
      this.program,
      [this.x, this.y, this.z],
      center,
      inside,
      axes,
      settled,
      target,
      camera,
    );
  },
  uploadImagery() {
    if (!this.imagery || !this.aerialCanvas) return;
    const [x, y] = this.position,
      [ox, oy] = this.mesh.origin;
    const cells = this.world ? 8 : 5,
      padding = this.world ? 3 : 2;
    const left = Math.floor(x / CELL) - padding,
      top = Math.floor(-y / CELL) - padding;
    const bx = left * CELL - ox,
      by = top * CELL + oy;
    const useOverview = Boolean(
      this.world &&
      (!this.world.loading || this.aerialUsesOverview) &&
      this.world.hasOverviewGround(this.x, this.y),
    );
    if (
      !this.imageryDirty &&
      this.aerialRect[0] === bx &&
      this.aerialRect[1] === by &&
      this.aerialUsesOverview === useOverview
    )
      return;
    this.imageryDirty = false;
    this.aerialUsesOverview = useOverview;
    if (!this.imagery(this.aerialCanvas, [left, top, cells, cells], useOverview)) {
      this.aerialRect = [bx, by, 0, 0];
      this.minimapPosition = null;
      return;
    }
    const { gl } = this;
    if (gl && this.world && this.aerial) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.aerial);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, this.aerialCanvas);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    this.aerialRect = [bx, by, cells * CELL, cells * CELL];
    this.minimapPosition = null;
  },

  drawHud() {
    if (!this.hud) {
      const canvas = this.workerHost?.minimap;
      if (canvas)
        this.minimapPosition = drawStreetMinimap(
          canvas,
          this.x,
          this.y,
          this.minimapPosition,
          this.world,
        );
      return;
    }
    this.refreshRoadName();
    const flight = this.hud.flight,
      pressed = String(this.flying);
    if (flight && flight.getAttribute("aria-pressed") !== pressed)
      flight.setAttribute("aria-pressed", pressed);
    const speed = this.hud.speed;
    if (speed) {
      const label = `${movementSpeedFormat.format(this.movementSpeed)} m/s`;
      if (
        speed.output.value !== label ||
        Number(speed.slider.dataset.flying) !== Number(this.flying)
      ) {
        speed.slider.valueAsNumber = streetControlPosition(
          this.movementSpeed,
          this.movementSpeedRange,
        );
        speed.slider.dataset.flying = String(Number(this.flying));
        speed.slider.setAttribute("aria-valuetext", label);
        speed.output.value = label;
      }
    }
    const bearing = headingDegrees(this.yaw);
    const degrees = Math.round(bearing) % 360;
    if (degrees !== this.displayedBearing) {
      this.displayedBearing = degrees;
      this.hud.bearing.textContent = `Heading ${String(degrees).padStart(3, "0")}° ${compassPoints[Math.round(degrees / 45) % 8]}`;
      this.hud.marker.style.transform = `translate(-50%,-50%) rotate(${degrees}deg)`;
    }
    const hasImagery = Boolean(this.aerialRect[2]);
    if (hasImagery && !this.aerialCanvas) return;
    this.minimapPosition = drawStreetMinimap(
      this.hud.minimap,
      this.x,
      this.y,
      this.minimapPosition,
      this.world,
      hasImagery && this.aerialCanvas
        ? { canvas: this.aerialCanvas, bounds: this.aerialRect }
        : undefined,
    );
  },
  get hidden() {
    return this.workerHost ? this.documentHidden : document.hidden;
  },

  draw(sceneChanged = true) {
    if (sceneChanged) this.sceneDirty = true;
    if (this.paused || this.backgrounded || this.frame) return;
    if (!this.workerHost) {
      this.frame = requestAnimationFrame((now) => this.render(now));
      return;
    }
    const clock = this.world?.webgpuPreview?.pacedWorker ? this.workerFrameClock : undefined;
    this.frame = requestAnimationFrame((now) => {
      clearTimeout(this.workerFrameWake);
      this.workerFrameWake = 0;
      if (!clock) {
        this.render(Math.max(now, this.time));
        return;
      }
      const time = performance.now();
      if (clock.animation(now, time)) this.render(time);
      else {
        this.frame = 0;
        this.draw(false);
      }
    });
    this.workerFrameWake = streetTimers.setTimeout(
      () => {
        this.cancelRenderFrame();
        this.render(performance.now(), true);
      },
      clock ? clock.delay(performance.now()) : streetWebgpuWorkerFrameWakeMilliseconds,
    );
  },

  cancelRenderFrame() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    clearTimeout(this.workerFrameWake);
    this.workerFrameWake = 0;
  },

  uploadDeferredTextures() {
    if (!this.deferredTextures.length || !this.world) return;
    // Keep the first frame responsive even if several reads finished while away.
    const until = performance.now() + 3;
    do {
      this.world.installTexture(...this.deferredTextures.shift()!);
    } while (this.deferredTextures.length && performance.now() < until);
    this.sceneDirty = true;
    if (this.deferredTextures.length) this.draw(false);
    else this.world.refillTextureSlots();
  },

  cancelWaterTimer() {
    if (!this.waterTimer) return;
    clearTimeout(this.waterTimer);
    this.waterTimer = 0;
  },

  scheduleWaterFrame() {
    this.cancelWaterTimer();
    if (!this.world?.usesNativeRenderer || this.moving) {
      this.draw(false);
      return;
    }
    // Wait for the water deadline without polling every monitor refresh.
    // Input and resource changes still request their own display-aligned frame.
    const delay = Math.max(
      streetWaterAnimation.minimumTimerDelayMilliseconds,
      Math.ceil(this.nextWaterFrame - performance.now()),
    );
    this.waterTimer = streetTimers.setTimeout(() => {
      this.waterTimer = 0;
      this.draw(false);
    }, delay);
  },

  animateWater(visible: boolean, now: number, tick: boolean) {
    if (!visible || this.reducedMotion.matches || this.hidden) {
      this.nextWaterFrame = Infinity;
      this.cancelWaterTimer();
      return;
    }
    const interval =
      1000 /
      (this.world?.usesNativeRenderer && !this.moving
        ? streetWaterAnimation.settledNativeFramesPerSecond
        : streetWaterAnimation.framesPerSecond);
    const next = tick ? this.nextWaterFrame + interval : now + interval;
    // Keep the display-aligned cadence through small RAF jitter, without
    // trying to catch up after a slow frame or a hidden tab.
    this.nextWaterFrame = next > now ? next : now + interval;
    this.scheduleWaterFrame();
  },

  moveVertical(dt: number) {
    if (!this.airborne) return false;
    const velocity = Math.max(-18, this.verticalSpeed - gravity * dt);
    const next = this.z + (this.verticalSpeed + velocity) * 0.5 * dt;
    if (next > this.z) {
      const head = this.z + headHeight,
        nextHead = next + headHeight;
      const roof = this.world
        ? this.world.ceiling(this.x, this.y, head, nextHead)
        : this.surface(this.x, this.y, nextHead, head);
      this.z = roof === null ? next : Math.max(this.z, roof - headHeight - 0.001);
      this.verticalSpeed = roof === null ? velocity : 0;
    } else {
      const floor = this.world
        ? this.world.floorBelow(this.x, this.y, this.z + 0.001)
        : this.surface(this.x, this.y, this.z + 0.001);
      // Wait for a landing surface when leaving flight over unloaded terrain.
      if (floor === null) return false;
      this.z = Math.max(floor, next);
      this.airborne = next > floor;
      this.verticalSpeed = this.airborne ? velocity : 0;
      if (!this.airborne) this.hasFloor = true;
    }
    return this.airborne;
  },

  render(now: number, fromTimer = false) {
    this.frame = 0;
    if (this.paused || this.backgrounded) return;
    this.uploadDeferredTextures();
    const { keys, gl, canvas } = this,
      dt = Math.min(0.04, (now - this.time) / 1000);
    this.time = now;
    const doorMoving = this.world?.updateRollers(now);
    if (doorMoving) this.draw();
    const pressed = (a: string) => Number(keys.has(a));
    const turn = pressed("ArrowLeft") - pressed("ArrowRight"),
      tilt = pressed("ArrowUp") - pressed("ArrowDown");
    const keyTurn = turn * dt * 1.65;
    const inputTurn = keyTurn + this.pointerTurn;
    this.pointerTurn = 0;
    this.yaw += keyTurn;
    this.pitch = clamp(this.pitch + tilt * dt * 1.15, -maximumStreetPitch, maximumStreetPitch);
    const f = pressed("KeyW") - pressed("KeyS"),
      side = pressed("KeyD") - pressed("KeyA");
    const cos = Math.cos(this.yaw),
      sin = Math.sin(this.yaw);
    const shift = keys.has("ShiftLeft") || keys.has("ShiftRight");
    const up = this.flying ? pressed("Space") - Number(shift) : 0;
    if (this.flying) {
      const step = (dt * this.flightSpeed) / Math.max(1, Math.hypot(f, side, up));
      this.x += (f * cos + side * sin) * step;
      this.y += (f * sin - side * cos) * step;
      this.z += up * step;
    } else if (f || side) {
      const step =
        (dt * this.walkSpeed * (shift ? streetRunSpeedMultiplier : 1)) /
        Math.max(1, Math.hypot(f, side));
      const x = this.x + (f * cos + side * sin) * step,
        y = this.y + (f * sin - side * cos) * step;
      if (this.world && (this.hasFloor || this.airborne)) {
        const z = this.airborne
          ? this.world.floor(x, y, this.z)
          : this.world.stepFloor(this.x, this.y, x, y, this.z);
        const canStep = this.airborne
          ? z === null || z <= this.z + 0.05
          : z !== null && Math.abs(z - this.z) < 0.8;
        if (canStep && !this.world.blocked(this.x, this.y, x, y, this.z)) {
          this.x = x;
          this.y = y;
          if (!this.airborne && z !== null) this.z = z;
        }
      } else if (!this.world && x > -97 && x < 117 && y > -97 && y < 117) {
        const z = this.surface(x, y);
        if (z !== null && (this.airborne ? z <= this.z + 0.05 : Math.abs(z - this.z) < 0.64)) {
          this.x = x;
          this.y = y;
          if (!this.airborne) this.z = z;
        }
      }
    }
    const movingVertically = !this.inspectionCameraLock && this.moveVertical(dt);
    const camera = [this.x, this.y, this.z, this.yaw, this.pitch] as const,
      previous = this.lastCamera;
    const cameraMoved = previous !== undefined && camera.some((value, i) => value !== previous[i]);
    this.lastCamera = camera;
    if (cameraMoved) this.lastMotion = now;
    const remaining = motionSettleTime - (now - this.lastMotion),
      moving = !this.inspectionCameraLock && remaining > 0;
    const sceneChanged = this.sceneDirty || cameraMoved || moving !== this.moving;
    const waterAnimating =
      Number.isFinite(this.nextWaterFrame) && !this.reducedMotion.matches && !this.hidden;
    const waterTick = waterAnimating && now + 0.25 >= this.nextWaterFrame;
    const preview = this.world?.webgpuPreview;
    const paced =
      preview?.interactiveWorker &&
      !this.fixedFrameSize &&
      !this.inspectionCameraLock &&
      !this.reducedMotion.matches &&
      !preview.inspection?.active;
    if (preview) preview.pacedWorker = Boolean(paced);
    const activeFrame =
      sceneChanged ||
      waterTick ||
      (paced && (this.world?.loading || preview.selectionBudget.streaming(now)));
    const redraw =
      activeFrame ||
      (paced &&
        now + streetWebgpuFramePacing.displayToleranceMilliseconds >= this.nextAnimationFrame);
    this.sceneDirty = false;
    this.moving = moving;
    const repeat = Boolean(f || side || up || turn || tilt || movingVertically);
    if (repeat || paced) this.draw(false);
    else if (moving && !this.motionTimer)
      this.motionTimer = streetTimers.setTimeout(() => {
        this.motionTimer = 0;
        this.draw(false);
      }, remaining + 1);
    if (!redraw) {
      if (waterAnimating) this.scheduleWaterFrame();
      return;
    }
    if (
      this.world?.deferNativeFrame(() => {
        if (!this.workerHost) {
          this.draw();
          return;
        }
        // A display tick already requested this frame. Resume it as soon
        // as the GPU frees a slot, coalescing any input received meanwhile.
        if (this.paused || this.backgrounded || this.events.signal.aborted) return;
        this.cancelRenderFrame();
        // A queue slot makes the pending frame due. Only actual scene or
        // camera changes should shorten the lifetime of an idle selection.
        if (paced) this.nextAnimationFrame = 0;
        else this.sceneDirty = true;
        this.render(performance.now());
      })
    ) {
      // Compare the next attempt with the last submitted pose. A GPU wait
      // can exceed the settling interval while this move is still unseen.
      if (paced) this.workerResolution.wait(performance.now());
      if (cameraMoved) this.lastCamera = previous;
      this.sceneDirty ||= sceneChanged;
      return;
    }
    const [cssWidth, cssHeight] = this.canvasSize;
    if (paced) {
      // A timer that found no work, no viewport or a full queue didn't
      // render. Keep the following display callback eligible in those cases.
      if (fromTimer && cssWidth && cssHeight) this.workerFrameClock.timerFrame(now);
      // Only idle frames advance the idle clock. Streaming can draw at twice
      // that rate and would otherwise accumulate seconds of skipped frames.
      const next = this.nextAnimationFrame + streetWebgpuFramePacing.idleMilliseconds;
      this.nextAnimationFrame =
        next > now && !activeFrame ? next : now + streetWebgpuFramePacing.idleMilliseconds;
      this.cancelWaterTimer();
      this.nextWaterFrame = Infinity;
    }
    let ratio = Math.min(2, (this.workerHost ? this.pixelRatio : devicePixelRatio) || 1);
    const legacy = gl;
    const movingScale = legacy
      ? (this.frameBudget?.update(now, Boolean(this.world && moving)) ?? 1)
      : 1;
    if (paced && cssWidth && cssHeight) {
      const area = cssWidth * cssHeight;
      const native = Math.min(ratio, Math.sqrt(movingPixelBudget / area));
      const minimum = Math.min(native, Math.sqrt(streetWebgpuResolution.minimumPixels / area));
      const scale = this.workerResolution.frame(performance.now(), preview.framesInFlight);
      ratio = Math.max(minimum, native * scale);
    } else if (this.world && moving)
      ratio = Math.min(ratio, Math.sqrt(movingPixelBudget / (cssWidth * cssHeight))) * movingScale;
    const w = this.fixedFrameSize?.[0] ?? Math.round(cssWidth * ratio),
      h = this.fixedFrameSize?.[1] ?? Math.round(cssHeight * ratio);
    if (preview)
      preview.selectionBudget.overloaded = Boolean(
        paced && this.workerResolution.scale < streetWebgpuResolution.regularMinimumScale,
      );
    if (
      canvas &&
      legacy &&
      this.program &&
      w &&
      h &&
      waterTick &&
      !sceneChanged &&
      !moving &&
      this.world &&
      canvas.width === w &&
      canvas.height === h
    ) {
      gl.useProgram(this.program);
      gl.uniform1f(
        this.locations("waterTime"),
        this.reducedMotion.matches ? 0 : (now / 1000) * (this.lighting?.rippleSpeed ?? 1),
      );
      const replayed = this.world.replayWater(w, h, this.program);
      if (replayed !== null) {
        this.edgeAA?.paint(this.program);
        this.hud?.fps.frame(now);
        this.animateWater(replayed, now, true);
        return;
      }
    }
    if (w && h) {
      const eye = [this.x, this.y, this.z + 1.62] as const;
      const farPlane = streetProjectionFarPlane(
        this.lighting?.farClip,
        this.mesh.origin[2] + eye[2],
        this.environment?.farClipRamp,
      );
      const camera: StreetStreamView = {
        eye,
        yaw: this.yaw,
        pitch: this.pitch,
        roll: this.cameraRoll,
        aspect: w / h,
        pixelHeight: h,
        fov: this.fov,
        farPlane,
      };
      if (paced && this.flying && (f || side)) camera.flightSpeed = this.flightSpeed;
      if (
        paced &&
        moving &&
        inputTurn &&
        !preview.retainedScene?.interiorProjection &&
        !this.world?.visibilityPlan?.interiorClipEdges?.length &&
        canRetainStreetScene(preview)
      )
        camera.selectionYaw = streetTurnSelectionYaw(camera, inputTurn, dt);
      const door = this.world?.rollerButton(camera);
      this.rollerTarget = door?.id;
      this.workerRoller = door;
      if (this.rollerAction) this.rollerAction.hidden = !door;
      if (door && this.rollerAction) {
        this.rollerAction.style.left = door.x + "%";
        this.rollerAction.style.top = door.y + "%";
        const label = door.open ? "Close roller door" : "Open roller door";
        if (this.rollerAction.textContent !== label) this.rollerAction.textContent = label;
      }
      this.world?.update(this.x, this.y, false, camera, moving);
      if (!this.world || this.hasFloor || this.flying || this.airborne) this.uploadImagery();
      if (canvas && legacy && (canvas.width !== w || canvas.height !== h)) {
        canvas.width = w;
        canvas.height = h;
      }
      const cloudConfig = this.environment?.nativeClouds;
      const nativeClouds =
        legacy && this.nativeClouds?.prepare(cloudConfig, this.lighting?.cloudBlend);
      this.world?.setSkyMotion({ cloudConfig, now, moving });
      const timed = Boolean(legacy && this.world && moving && this.frameBudget?.begin(now));
      if (legacy) {
        gl.viewport(0, 0, w, h);
        gl.clearColor(0.54, 0.67, 0.75, 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      }
      if (legacy) {
        gl.useProgram(this.program);
        gl.bindVertexArray(this.vao);
        gl.uniform3f(this.locations("eye"), this.x, this.y, this.z + 1.62);
        gl.uniform2f(this.locations("heading"), cos, sin);
        gl.uniform2f(this.locations("pitch"), Math.cos(this.pitch), Math.sin(this.pitch));
        gl.uniform1f(this.locations("aspect"), w / h);
        gl.uniform1f(this.locations("projectionScale"), streetProjection(this.fov));
        gl.uniform1i(this.locations("lightingEnabled"), Number(Boolean(this.lighting)));
      }
      const drawSky =
        legacy && this.lighting
          ? () => {
              gl.uniform1i(this.locations("skyPass"), 1);
              gl.bindVertexArray(null);
              gl.depthFunc(gl.LEQUAL);
              gl.depthMask(false);
              gl.drawArrays(gl.TRIANGLES, 0, 3);
              gl.depthMask(true);
              gl.depthFunc(gl.LESS);
              gl.uniform1i(this.locations("skyPass"), 0);
            }
          : undefined;
      if (legacy && this.sky && this.lighting && this.program)
        drawStreetWebglSky(
          gl,
          this.program,
          this.locations,
          this.sky,
          this.lighting,
          this.nativeClouds,
          cloudConfig,
          nativeClouds,
          this.vao,
          this.mesh.origin,
          this.x,
          this.y,
          this.z,
          now,
          moving,
          () => this.draw(),
        );
      const waterTime = this.reducedMotion.matches
        ? 0
        : (now / 1000) * (this.lighting?.rippleSpeed ?? 1);
      this.world?.setCanopyEnvironment(this.environment);
      this.world?.setNativeWaterTime(waterTime);
      if (
        paced &&
        this.world &&
        !doorMoving &&
        redrawStreetScene(
          preview,
          camera,
          w,
          h,
          this.lighting,
          moving,
          this.world.loading,
          this.world.oceanWaves,
          sceneChanged,
        )
      ) {
        this.publishFrameHud(now, true);
        prepareStreetSelection(this.world, preview.retainedScene!, camera, moving);
        return;
      }
      if (legacy) {
        gl.uniform1f(this.locations("nearPlane"), this.world ? streetNearPlane : 0.045);
        gl.uniform1f(this.locations("inverseHalfFarPlane"), this.world ? 2 / farPlane : 1 / 240);
        const octaTint = this.lighting ? this.environment?.octaDiffuseTint : undefined;
        gl.uniform3f(this.locations("octaDiffuseTint"), ...(octaTint?.rgb ?? ([1, 1, 1] as const)));
        gl.uniform2f(
          this.locations("octaDiffuseRamp"),
          octaTint?.start ?? 0,
          octaTint ? 1 / octaTint.range : 0,
        );
        gl.uniform4f(
          this.locations("octaViewWeights"),
          ...(this.environment?.octaViewWeights ?? ([0, 0, 0, 0] as const)),
        );
        gl.uniform1f(this.locations("waterTime"), waterTime);
        gl.uniform1f(this.locations("waveStrength"), this.lighting?.waveStrength ?? 1);
        gl.uniform2f(this.locations("waterOrigin"), this.mesh.origin[0], this.mesh.origin[1]);
        gl.uniform1i(this.locations("useMaterial"), 0);
        gl.uniform1i(this.locations("hasDetailNormal"), 0);
        gl.uniform2f(this.locations("detailNormalBumpiness"), 0, 1);
        gl.uniform1i(this.locations("roadEnabled"), 0);
        gl.uniform1i(this.locations("terrainEnabled"), 0);
        gl.uniform1i(this.locations("twoLayerDecal"), 0);
        gl.uniform1i(this.locations("alphaLayer"), 0);
        gl.uniform1i(this.locations("frontOnlyDecal"), 0);
        gl.uniform1i(this.locations("instanced"), 0);
        gl.uniform3f(this.locations("groundAtlas"), 0, 0, 0);
        if (this.world) gl.uniform4f(this.locations("aerialRect"), ...this.aerialRect);
        else gl.uniform4f(this.locations("aerialRect"), 0, 0, 0, 0);
        gl.uniform1i(this.locations("aerialUsesOverview"), Number(this.aerialUsesOverview));
      }
      if (this.world) {
        const selectionStarted = paced ? performance.now() : 0;
        const scheduleShadows =
          legacy || (this.world.presentsNativeShadows && !preview?.selectionBudget.overloaded);
        const compactShadows = paced;
        if (preview) {
          this.shadows.setInteractive(Boolean(compactShadows));
          this.overheadOcclusion?.setInteractive(Boolean(compactShadows));
        }
        const distant = compactShadows ? undefined : this.distantShadows;
        if (scheduleShadows && this.world.takeGarageShadowFallback()) this.shadows.invalidate();
        const revision = this.world.shadowRevision;
        if (legacy) {
          gl.uniform1i(this.locations("sunShadows"), 0);
          gl.uniform1i(this.locations("sunDistantShadows"), 0);
        }
        let altitude = this.flying ? this.mesh.origin[2] + this.z : 0;
        // A low pass over a mountain still needs contact shadows. Reuse the
        // floor probe over the local shadow snap distance while geometry is stable.
        if (!legacy && scheduleShadows && this.lighting && this.flying) {
          const probe = this.shadowFloor;
          const snap = streetLocalShadow.centerSnapMeters;
          if (
            probe.revision !== this.world.chunkRevision ||
            Math.abs(probe.x - this.x) >= snap ||
            Math.abs(probe.y - this.y) >= snap ||
            Math.abs(probe.z - this.z) >= snap
          ) {
            probe.x = this.x;
            probe.y = this.y;
            probe.z = this.z;
            probe.revision = this.world.chunkRevision;
            probe.height = compactShadows
              ? streetShadowFloor(this.world, this.x, this.y, this.z)
              : this.world.floorBelow(this.x, this.y, camera.eye[2]);
          }
          // The seafloor can be well below the surface of the ocean.
          if (probe.height !== null)
            altitude = Math.max(0, Math.min(altitude, this.z - probe.height));
        }
        const distantDelay =
          scheduleShadows && this.lighting && distant
            ? distant.update(
                camera.eye,
                this.mesh.origin,
                this.lighting.sunDirection,
                this.lighting.sunlight[0],
                revision,
                now,
                !moving && !this.world.loading,
                this.yaw,
                altitude,
                this.locations,
                (center, inside, axes, target) =>
                  this.paintShadowCascade(center, inside, axes, false, target, camera),
                this.world.usesNativeRenderer && this.flying && moving && !this.world.loading,
              )
            : undefined;
        let paintedNear = false;
        const shadowDelay =
          scheduleShadows && this.lighting
            ? this.shadows.update(
                camera.eye,
                this.mesh.origin,
                this.lighting.sunDirection,
                this.lighting.sunlight[0],
                revision,
                now,
                !moving,
                this.yaw,
                altitude,
                this.locations,
                (center, inside, axes, target) => {
                  paintedNear = true;
                  this.paintShadowCascade(center, inside, axes, !moving, target, camera);
                },
              )
            : undefined;
        // Keep the chosen close shadow and terrain edge settings when the
        // view settles. Traversing the extra casters during a stream or turn
        // can take longer than a frame, even at reduced render resolution.
        const detail =
          altitude < streetLocalShadow.maxAltitudeMeters &&
          (!compactShadows ||
            (!moving && !this.world.loading && !preview.selectionBudget.streaming(now)))
            ? this.detailShadows
            : undefined;
        const detailDelay =
          scheduleShadows && this.lighting && detail
            ? detail.update(
                camera.eye,
                this.mesh.origin,
                this.lighting.sunDirection,
                this.lighting.sunlight[0],
                revision,
                now,
                !moving,
                this.yaw,
                altitude,
                this.locations,
                (center, inside, axes, target) =>
                  this.paintShadowCascade(center, inside, axes, !moving, target, camera),
                false,
                !legacy && this.flying ? (this.fov * Math.PI) / 360 - this.pitch : undefined,
              )
            : undefined;
        const overhead =
          altitude < streetLocalShadow.maxAltitudeMeters ? this.overheadOcclusion : undefined;
        const overheadDelay =
          scheduleShadows && this.lighting && overhead
            ? overhead.update(
                camera.eye,
                this.mesh.origin,
                streetOverheadOcclusion.direction,
                1,
                revision,
                now,
                !moving,
                this.yaw,
                altitude,
                this.locations,
                (center, inside, axes, target) =>
                  this.paintShadowCascade(center, inside, axes, !moving, target, camera),
                false,
                undefined,
                // Spread the two caster traversals over different selections.
                // The shadow map still updates immediately on a camera jump.
                compactShadows && paintedNear,
              )
            : undefined;
        const light = this.lighting;
        const shadowSamplesComplete =
          !light ||
          (scheduleShadows &&
            [this.shadows, distant, detail].every(
              (pass) =>
                !pass ||
                !pass.mayCast(light.sunDirection, light.sunlight[0], altitude) ||
                pass.sample !== undefined,
            ) &&
            (!overhead || overhead.sample !== undefined));
        this.world.setShadowSampling(
          this.lighting && scheduleShadows ? this.shadows.sample : undefined,
          this.lighting && scheduleShadows ? distant?.sample : undefined,
          this.lighting && scheduleShadows ? detail?.sample : undefined,
          this.lighting && scheduleShadows ? overhead?.sample : undefined,
          shadowSamplesComplete,
        );
        // Match the native eight-sample cycle on full rendered frames.
        const ditherEnabled = !this.reducedMotion.matches;
        if (ditherEnabled) this.parallaxSample = (this.parallaxSample + 1) & 7;
        if (legacy)
          gl.uniform3f(
            this.locations("propParallaxTemporal"),
            this.parallaxSample,
            ditherEnabled ? 4 : 0,
            h,
          );
        const endFrame = streetRendererTrace?.(
          "Prepare frame",
          this.world.usesNativeRenderer ? "WebGPU CPU frame" : "WebGL CPU frame",
        );
        const result = this.world.paint(
          camera,
          [w, h],
          moving,
          this.lighting,
          this.locations("useMaterial"),
          this.locations("alphaLayer"),
          this.locations("groundAtlas"),
          this.locations("instanced"),
          this.locations,
          this.program,
          !this.reducedMotion.matches && !this.hidden,
          drawSky,
          rendererReview.occlusion || this.world.usesNativeRenderer ? () => this.draw() : undefined,
        );
        endFrame?.();
        if (this.terrainPriorityOverlay)
          paintStreetTerrainStreamingOverlay(
            this.terrainPriorityOverlay,
            camera,
            this.world.terrainStreamingDebugView()?.pages ?? [],
          );
        if (paced) {
          const finished = performance.now();
          preview.selectionBudget.record(
            finished - selectionStarted,
            preview.geometryUploadBytes + preview.textureUploadBytes,
            finished,
          );
        }
        this.lastFrameStats = result;
        if (result.settling) this.draw();
        const delay = Math.min(
          distantDelay ?? Infinity,
          shadowDelay ?? Infinity,
          detailDelay ?? Infinity,
          overheadDelay ?? Infinity,
        );
        if (
          this.lighting &&
          (Number.isFinite(delay) || revision !== this.world.shadowRevision) &&
          !this.shadowTimer
        )
          this.shadowTimer = streetTimers.setTimeout(
            () => {
              this.shadowTimer = 0;
              this.draw();
            },
            Number.isFinite(delay) ? delay + 1 : 135,
          );
        if (!paced) this.animateWater(result.animateWater, now, waterTick && !sceneChanged);
        if (result.textureDelay === undefined) {
          if (this.texturePlanTimer) clearTimeout(this.texturePlanTimer);
          this.texturePlanTimer = 0;
        } else if (!this.texturePlanTimer)
          this.texturePlanTimer = streetTimers.setTimeout(() => {
            this.texturePlanTimer = 0;
            this.draw();
          }, result.textureDelay);
      } else if (gl && "indices" in this.mesh) {
        if (drawSky) {
          drawSky();
          gl.bindVertexArray(this.vao);
        }
        gl.drawElements(
          gl.TRIANGLES,
          this.count,
          this.mesh.indices.BYTES_PER_ELEMENT === 2 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT,
          0,
        );
      }
      if (legacy && this.program) this.edgeAA?.paint(this.program);
      if (timed) this.frameBudget?.end();
      this.hud?.fps.frame(now);
    }
    this.publishFrameHud(now, moving);
  },

  publishFrameHud(now, throttle) {
    if (throttle && now < this.nextHud) return;
    this.nextHud = now + 100;
    this.drawHud();
    this.paintTerrainDebug();
    const {
      draws: chunks = 0,
      textured,
      roadDraws,
      roadDecals,
      vegetationDraws,
      terrainDraws,
      groundDraws,
      detailDraws,
      navigationDraws,
    } = this.lastFrameStats ?? {};
    const [ox, oy, oz] = this.mesh.origin;
    const status =
      this.world && !this.hasFloor && !this.flying && !this.airborne
        ? this.world.error ||
          (this.world.loading
            ? "Reading gameplay terrain"
            : "No recovered gameplay ground here. Try another map location.")
        : `X ${(ox + this.x).toFixed(1)} · Y ${(oy + this.y).toFixed(1)} · Z ${(oz + this.z).toFixed(1)}` +
          ` · ${this.flying ? "Flight" : "Walk"} speed ${Number(this.movementSpeed.toFixed(2))} m/s` +
          (this.world ? ` · ${chunks} visible chunks` : "") +
          (textured ? ` · ${textured} original texture draws` : "") +
          (roadDraws ? ` · ${roadDraws} layered road draws` : "") +
          (roadDecals ? ` · ${roadDecals} road decal draws` : "") +
          (vegetationDraws ? ` · ${vegetationDraws} foliage draws` : "") +
          (terrainDraws ? ` · ${terrainDraws} layered terrain draws` : "") +
          (groundDraws ? ` · ${groundDraws} ground texture draws` : "") +
          (detailDraws ? ` · ${detailDraws} high-detail terrain cells` : "") +
          (this.world?.hasOverviewGround(this.x, this.y) ? " · Overview terrain nearby" : "") +
          (navigationDraws ? ` · ${navigationDraws} navigation cells` : "") +
          (this.world?.error ? " · Nearby geometry load interrupted" : "");
    if (this.status && this.status.textContent !== status) this.status.textContent = status;
    if (this.workerHost) {
      const degrees = Math.round(headingDegrees(this.yaw)) % 360;
      this.workerHost.onHud({
        status,
        pose: this.savePose(),
        destination: this.destination(),
        bearing: `Heading ${String(degrees).padStart(3, "0")}° ${compassPoints[Math.round(degrees / 45) % 8]}`,
        speedLabel: `${movementSpeedFormat.format(this.movementSpeed)} m/s`,
        speedPosition: streetControlPosition(this.movementSpeed, this.movementSpeedRange),
        roller: this.workerRoller,
      });
    }
  },
};
