import {
  streetLocalShadow,
  streetOverheadOcclusion,
  streetShadowMap,
} from "./street-shadow-constants";
import type { Bounds } from "../../map/native-spatial";
import { streetBudgets } from "../streaming/street-capacity";

type Vec = readonly [number, number, number];
export type StreetShadowSample = {
  axes: number[][];
  layer: number;
  previousAxes?: number[][];
  previousWeight: number;
  overheadWeight?: number;
};

export function isValidStreetShadowAxes(axes: readonly (readonly number[])[]) {
  return axes.length === 3 && axes.every((row) => row.length === 4 && row.every(Number.isFinite));
}

export function streetShadowContributionVolumes(
  near: StreetShadowSample | undefined,
  ...other: (StreetShadowSample | undefined)[]
) {
  if (near && near.previousWeight > 0 && !near.previousAxes) return;
  const volumes = [
    near?.axes,
    near && near.previousWeight > 0 ? near.previousAxes : undefined,
    ...other.map((sample) => sample?.axes),
  ].filter((axes) => axes !== undefined);
  // An invalid projection cannot prove that a caster misses the shadow pass.
  if (volumes.some((axes) => !isValidStreetShadowAxes(axes))) return;
  return volumes;
}

export function sameStreetShadowContributionVolumes(
  volumes: readonly (readonly (readonly number[])[])[] | undefined,
  previous: readonly (readonly (readonly number[])[])[] | undefined,
) {
  if (!volumes || !previous) return volumes === previous;
  return (
    volumes.length === previous.length &&
    volumes.every((volume, index) => {
      const prior = previous[index];
      return (
        volume.length === prior.length &&
        volume.every((axis, axisIndex) => {
          const priorAxis = prior[axisIndex];
          return (
            axis.length === priorAxis.length &&
            axis.every((value, lane) => value === priorAxis[lane])
          );
        })
      );
    })
  );
}
export type StreetShadowTarget = {
  size: number;
  layer: number;
  distant: boolean;
  detail?: true;
  terrainLips?: true;
  overhead?: true;
};
export const streetShadowUnit = streetShadowMap.nearSamplerUnit;
export const streetDistantShadowUnit = streetShadowMap.distantSamplerUnit;
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export function streetShadowIntersectsBounds(axes: readonly (readonly number[])[], bounds: Bounds) {
  // Reuse the doubled centre and extent on all axes. Both the renderer
  // and the streaming worker test this volume for every potential caster.
  const x = bounds[0] + bounds[3],
    y = bounds[1] + bounds[4],
    z = bounds[2] + bounds[5];
  const dx = bounds[3] - bounds[0],
    dy = bounds[4] - bounds[1],
    dz = bounds[5] - bounds[2];
  for (let i = 0; i < axes.length; i++) {
    const axis = axes[i],
      a = axis[0],
      b = axis[1],
      c = axis[2];
    const projected = (a * x + b * y + c * z) * 0.5 + axis[3];
    const reach = (Math.abs(a) * dx + Math.abs(b) * dy + Math.abs(c) * dz) * 0.5;
    if (!(Math.abs(projected) <= 1 + reach)) return false;
  }
  return true;
}

export function streetShadowCenter(
  eye: Vec,
  origin: Vec,
  yaw: number,
  reach: number,
  altitude: number,
  snapMeters: number = streetShadowMap.centerSnapMeters,
  drop = Math.max(12, Math.min(altitude * 0.68, 120)),
): Vec {
  // The same physical view can be entered from a different local scene origin.
  const snap = (value: number, offset: number) =>
    Math.round((value + offset) / snapMeters) * snapMeters - offset;
  return [
    snap(eye[0] + Math.cos(yaw) * reach, origin[0]),
    snap(eye[1] + Math.sin(yaw) * reach, origin[1]),
    snap(eye[2] - drop, origin[2]),
  ];
}

export class StreetShadows {
  private target: WebGLFramebuffer | null = null;
  private texture: WebGLTexture | null = null;
  private key = "";
  private revision = -1;
  private paintedAt = -Infinity;
  private frame?: { axes: number[][]; center: Vec; sun: Vec; extent: number };
  private previousAxes?: number[][];
  private layer = 0;
  sample?: StreetShadowSample;

  private readonly unit: number;
  private size: number;
  private interactive = false;
  private refreshDeferred = false;
  private overheadFade?: { time: number; enabled: boolean; phase: number };

  constructor(
    private readonly gl: WebGL2RenderingContext | null,
    private readonly distant = false,
    private readonly textureLimit = gl?.getParameter(gl.MAX_TEXTURE_SIZE) ??
      streetBudgets.nearShadowSize,
    private readonly projection: "detail" | "overhead" | undefined = undefined,
  ) {
    this.unit = distant ? streetDistantShadowUnit : streetShadowUnit;
    this.size =
      projection === "overhead"
        ? streetLocalShadow.textureSize
        : distant
          ? streetShadowMap.distantSize
          : Math.min(streetBudgets.nearShadowSize, textureLimit);
  }

  // A live quality change must also restore full-resolution shadow maps.
  setInteractive(enabled: boolean) {
    if (this.gl || this.distant || this.projection === "detail" || this.interactive === enabled)
      return;
    this.interactive = enabled;
    const size =
      this.projection === "overhead"
        ? enabled
          ? streetOverheadOcclusion.interactiveSize
          : streetLocalShadow.textureSize
        : enabled
          ? streetShadowMap.interactiveSize
          : streetBudgets.nearShadowSize;
    this.size = Math.min(this.textureLimit, size);
    this.invalidate();
  }

  bindSampler(location: WebGLUniformLocation | null) {
    this.gl?.uniform1i(location, this.unit);
  }

  invalidate() {
    this.key = "";
    this.frame = undefined;
    this.previousAxes = undefined;
    this.overheadFade = undefined;
  }

  mayCast(sun: Vec, sunIntensity: number, altitude: number) {
    return !(
      sun[2] < streetShadowMap.minimumSunZ ||
      sunIntensity <= 0 ||
      (this.distant && altitude < 48) ||
      (this.projection === "overhead" && altitude >= streetLocalShadow.maxAltitudeMeters)
    );
  }

  // The floor probe can jump from a roof to the street in a single step.
  // Start each reversal at the current weight, even after a long idle period.
  private overheadWeight(now: number, enabled: boolean) {
    const fade = (this.overheadFade ??= { time: now, enabled, phase: Number(enabled) });
    if (fade.enabled === enabled) {
      const delta = Math.max(0, now - fade.time) / streetOverheadOcclusion.altitudeFadeMilliseconds;
      fade.phase = Math.min(1, Math.max(0, fade.phase + (enabled ? delta : -delta)));
    }
    fade.time = now;
    fade.enabled = enabled;
    return fade.phase * fade.phase * (3 - 2 * fade.phase);
  }

  update(
    eye: Vec,
    origin: Vec,
    sun: Vec,
    sunIntensity: number,
    revision: number,
    now: number,
    settled: boolean,
    yaw: number,
    altitude: number,
    uniform: (name: string) => WebGLUniformLocation | null,
    draw: (
      center: Vec,
      inside: (bounds: Bounds) => boolean,
      axes: number[][],
      target: StreetShadowTarget,
    ) => void,
    recenterInFlight = false,
    foregroundAngle?: number,
    deferRefresh = false,
  ) {
    const { gl } = this;
    const enabled = gl ? uniform(this.distant ? "sunDistantShadows" : "sunShadows") : null;
    this.sample = undefined;
    if (gl && !enabled) return;
    gl?.uniform1i(enabled, 0);
    const allowed = this.mayCast(sun, sunIntensity, altitude);
    const overheadWeight = this.projection === "overhead" ? this.overheadWeight(now, allowed) : 1;
    if (!allowed) {
      // Only sample the existing depth map on the way out. No caster traversal.
      if (this.projection === "overhead" && overheadWeight > 0 && this.frame) {
        this.sample = { axes: this.frame.axes, layer: 0, previousWeight: 0, overheadWeight };
        return streetShadowMap.transitionTickMs;
      }
      return;
    }
    if (this.distant && !settled && !recenterInFlight && !this.target && !this.frame) return;
    if (gl && !this.target && !this.allocate(gl)) {
      if (this.distant || this.size <= streetShadowMap.nearDefaultSize) return;
      this.size = streetShadowMap.nearDefaultSize;
      if (!this.allocate(gl)) return;
    }
    // In flight a larger patch is visible and the terrain under the camera
    // is usually out of frame. Keep walking shadows at their original density.
    const previousExtent = this.frame?.extent ?? streetShadowMap.groundExtentMeters;
    const extent = this.projection
      ? this.projection === "overhead"
        ? this.interactive
          ? streetOverheadOcclusion.interactiveHalfExtentMeters
          : streetOverheadOcclusion.halfExtentMeters
        : streetLocalShadow.halfExtentMeters
      : this.distant
        ? 630
        : altitude >= (previousExtent === 280 ? 92 : 100)
          ? 280
          : altitude >= (previousExtent >= 210 ? 36 : 42)
            ? 210
            : streetShadowMap.groundExtentMeters;
    const reach = this.projection
      ? 0
      : (extent - streetShadowMap.groundExtentMeters) * (this.distant ? 0.48 : 0.63);
    // Aim the small detail map at the nearest visible ground during flight.
    // Clamp grazing views to keep the shadow footprint local around the camera.
    const focus = this.projection === "detail" && foregroundAngle !== undefined && altitude > 0;
    const forward = focus
      ? Math.min(
          altitude / Math.tan(Math.min(Math.PI / 2, Math.max(0, foregroundAngle))),
          streetLocalShadow.halfExtentMeters * 2,
        )
      : reach;
    const center = streetShadowCenter(
      eye,
      origin,
      yaw,
      forward,
      altitude,
      this.projection ? streetLocalShadow.centerSnapMeters : undefined,
      focus ? altitude : undefined,
    );
    const key = [...center, ...sun, extent, settled].join(",");
    const setAxes = (prefix: string, rows: number[][]) => {
      gl?.uniform4fv(uniform(prefix + "X"), rows[0]);
      gl?.uniform4fv(uniform(prefix + "Y"), rows[1]);
      gl?.uniform4fv(uniform(prefix + "Z"), rows[2]);
    };
    if (gl) gl.activeTexture(gl.TEXTURE0 + this.unit);
    const elapsed = now - this.paintedAt;
    const updateInterval = this.interactive
      ? settled
        ? streetShadowMap.interactiveStillMilliseconds
        : streetShadowMap.interactiveMovingMilliseconds
      : this.projection
        ? settled
          ? streetLocalShadow.stillUpdateMilliseconds
          : streetLocalShadow.movingUpdateMilliseconds
        : this.distant
          ? 750
          : settled
            ? 120
            : 340;
    const prior = this.frame;
    const changed = key !== this.key || revision !== this.revision;
    const drift = prior
      ? Math.hypot(
          center[0] - prior.center[0],
          center[1] - prior.center[1],
          center[2] - prior.center[2],
        )
      : Infinity;
    const alignment = prior ? dot(prior.sun, sun) : 1;
    const jump =
      !prior ||
      prior.extent !== extent ||
      alignment < streetShadowMap.sunReuseCosine ||
      drift > extent * streetShadowMap.maximumDriftFraction;
    // A matrix snapped 8 m ahead may differ without affecting the visible
    // footprint. During flight, preserve the cached projection across steps.
    const reproject = settled
      ? key !== this.key
      : drift > extent * (this.interactive ? streetShadowMap.interactiveDriftFraction : 0.09);
    const pending = changed && (reproject || revision !== this.revision || jump);
    // Refresh distant shadows when flight leaves the cached projection's reuse range.
    const refreshFlightCoverage = recenterInFlight && jump;
    const due =
      pending &&
      (!this.distant || settled || refreshFlightCoverage) &&
      (jump || elapsed >= updateInterval || (!this.distant && settled && reproject));
    this.refreshDeferred = due && deferRefresh && !jump && !this.refreshDeferred;
    if (due && !this.refreshDeferred) {
      const length = Math.hypot(sun[0], sun[1]);
      const right: Vec = length > 1e-5 ? [-sun[1] / length, sun[0] / length, 0] : [1, 0, 0];
      const up: Vec = [
        sun[1] * right[2] - sun[2] * right[1],
        sun[2] * right[0] - sun[0] * right[2],
        sun[0] * right[1] - sun[1] * right[0],
      ];
      const row = (axis: Vec, range: number, sign = 1) => {
        const scale = sign / range;
        let offset = dot(center, axis);
        if (this.projection === "overhead" && sign > 0) {
          // A moving shadow map must sample the same world positions under a
          // stationary roof. Keep the existing refresh cadence, then round the
          // two image axes to whole texels relative to the world origin.
          const texel = (2 * range) / this.size;
          const base = dot(origin, axis);
          offset = Math.round((offset + base) / texel) * texel - base;
        }
        return [axis[0] * scale, axis[1] * scale, axis[2] * scale, -offset * scale];
      };
      const axes = [row(right, extent), row(up, extent), row(sun, extent + 100, -1)];
      const inside = (bounds: Bounds) => streetShadowIntersectsBounds(axes, bounds);
      if (!this.distant && !this.projection) {
        // Keep the outgoing depth layer while the new projection takes over.
        // Small sun movements can force a redraw while the old depth layer
        // is still a good match. Keep hard cuts for time and camera jumps.
        const sunStep =
          !gl &&
          alignment <= streetShadowMap.sunReuseCosine &&
          alignment > streetShadowMap.sunTransitionCosine;
        this.previousAxes =
          prior &&
          (sunStep || (altitude > 0 && alignment > streetShadowMap.sunReuseCosine)) &&
          drift <= extent * streetShadowMap.transitionDriftFraction
            ? prior.axes
            : undefined;
        this.layer = 1 - this.layer;
      }
      if (gl) {
        gl.bindTexture(this.distant ? gl.TEXTURE_2D : gl.TEXTURE_2D_ARRAY, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.target);
        if (!this.distant)
          gl.framebufferTextureLayer(
            gl.FRAMEBUFFER,
            gl.DEPTH_ATTACHMENT,
            this.texture,
            0,
            this.layer,
          );
        gl.viewport(0, 0, this.size, this.size);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(streetShadowMap.slopeBias, streetShadowMap.depthBias);
      }
      draw(center, inside, axes, {
        size: this.size,
        layer: this.layer,
        distant: this.distant,
        detail: this.projection === "detail" ? true : undefined,
        overhead: this.projection === "overhead" ? true : undefined,
      });
      if (gl) {
        gl.disable(gl.POLYGON_OFFSET_FILL);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      }
      this.key = key;
      this.revision = revision;
      this.paintedAt = now;
      this.frame = { axes, center, sun, extent };
    }
    if (this.frame) setAxes(this.distant ? "distantShadow" : "shadow", this.frame.axes);
    let fade = this.previousAxes
      ? Math.max(0, 1 - (now - this.paintedAt) / streetShadowMap.transitionMs)
      : 0;
    if (!gl && fade > 0 && this.frame === prior) {
      // Finish before the next layer swap even on a fast time-lapse.
      const travel = Math.sqrt(Math.max(0, 1 - alignment) / (1 - streetShadowMap.sunReuseCosine));
      fade = Math.max(0, Math.min(fade, 1 - travel));
    }
    if (!this.distant) {
      gl?.uniform1f(uniform("shadowLayer"), this.layer);
      gl?.uniform1f(uniform("shadowPreviousWeight"), fade);
      if (fade > 0 && this.previousAxes) setAxes("shadowPrevious", this.previousAxes);
    }
    const active =
      this.frame && (!this.distant || dot(this.frame.sun, sun) > streetShadowMap.sunReuseCosine);
    if (gl) {
      gl.activeTexture(gl.TEXTURE0 + this.unit);
      gl.bindTexture(this.distant ? gl.TEXTURE_2D : gl.TEXTURE_2D_ARRAY, this.texture);
      gl.uniform1i(enabled, Number(Boolean(active)));
      gl.activeTexture(gl.TEXTURE0);
    }
    if (active && this.frame)
      this.sample = {
        axes: this.frame.axes,
        layer: this.layer,
        previousAxes: this.previousAxes,
        previousWeight: fade,
        overheadWeight,
      };
    if (fade > 0 || overheadWeight < 1) return streetShadowMap.transitionTickMs;
    return pending && (!this.distant || settled) && (key !== this.key || revision !== this.revision)
      ? Math.max(1, updateInterval - elapsed)
      : undefined;
  }

  private allocate(gl: WebGL2RenderingContext) {
    const target = gl.createFramebuffer(),
      texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + this.unit);
    const textureTarget = this.distant ? gl.TEXTURE_2D : gl.TEXTURE_2D_ARRAY;
    gl.bindTexture(textureTarget, texture);
    if (this.distant) gl.texStorage2D(textureTarget, 1, gl.DEPTH_COMPONENT24, this.size, this.size);
    else gl.texStorage3D(textureTarget, 1, gl.DEPTH_COMPONENT24, this.size, this.size, 2);
    gl.texParameteri(textureTarget, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(textureTarget, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(textureTarget, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(textureTarget, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(textureTarget, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    if (this.distant)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, textureTarget, texture, 0);
    else gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, texture, 0, this.layer);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    if (complete) {
      this.target = target;
      this.texture = texture;
    } else {
      gl.deleteFramebuffer(target);
      gl.deleteTexture(texture);
    }
    return complete;
  }

  dispose() {
    if (this.gl) {
      this.gl.deleteFramebuffer(this.target);
      this.gl.deleteTexture(this.texture);
    }
  }
}
