import type { StreetTextureHandle } from "../materials/street-texture-handle";
import { streetProjection } from "../view/street-destination";
import type { Resident } from "./street-world-types";
import { type StreetWorld } from "./street-world";
import { streetWaterBackdropUnit } from "./street-world-render-inputs.hot";

export interface StreetWorldWaterHotMethods {
  captureWaterBackdrop(
    pitch: number,
    fov: number,
    uniform: (name: string) => WebGLUniformLocation | null,
  ): number;
  beginWaterVisibility(key: string): boolean;
  paintWaterReflection(
    packets: Iterable<{
      gpu: Resident;
      first: number;
      count: number;
      texture: StreetTextureHandle | null;
      cutout: boolean;
    }>,
    uniform: (name: string) => WebGLUniformLocation | null,
  ): void;
  replayWater(width: number, height: number, program: WebGLProgram): boolean | null;
}

export const streetWorldWaterHot: StreetWorldWaterHotMethods & ThisType<StreetWorld> = {
  captureWaterBackdrop(
    pitch: number,
    fov: number,
    uniform: (name: string) => WebGLUniformLocation | null,
  ) {
    const { gl } = this;
    if (!gl) return 0;
    const width = gl.drawingBufferWidth;
    const horizon = (0.5 - 0.5 * Math.tan(pitch) * streetProjection(fov)) * gl.drawingBufferHeight;
    // Ocean surface fragments sit below the horizon. Leave a small edge for filtering.
    const height = Math.min(gl.drawingBufferHeight, Math.max(0, Math.ceil(horizon + 4)));
    this.waterBackdropSupported ??=
      gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) > streetWaterBackdropUnit;
    if (!this.waterBackdropSupported || !width || !height) return 0;
    gl.activeTexture(gl.TEXTURE0 + streetWaterBackdropUnit);
    if (
      !this.waterBackdrop ||
      this.waterBackdrop.width < width ||
      this.waterBackdrop.height < height
    ) {
      const texture = gl.createTexture();
      if (!texture) {
        gl.activeTexture(gl.TEXTURE1);
        return 0;
      }
      const previous = this.waterBackdrop;
      const capacityX = Math.max(width, previous?.width ?? 0),
        capacityY = Math.max(height, previous?.height ?? 0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      const format = gl.getContextAttributes()?.alpha ? gl.RGBA8 : gl.RGB8;
      gl.texStorage2D(gl.TEXTURE_2D, 1, format, capacityX, capacityY);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (previous) gl.deleteTexture(previous.texture);
      this.waterBackdrop = { texture, width: capacityX, height: capacityY };
    } else gl.bindTexture(gl.TEXTURE_2D, this.waterBackdrop.texture);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, width, height);
    gl.uniform1i(uniform("waterBackdrop"), streetWaterBackdropUnit);
    gl.uniform2f(uniform("waterViewport"), width, height);
    gl.activeTexture(gl.TEXTURE1);
    return height;
  },

  beginWaterVisibility(key: string) {
    const { gl } = this,
      pending = this.waterQuery;
    if (!gl) return false;
    if (pending && gl.getQueryParameter(pending.query, gl.QUERY_RESULT_AVAILABLE)) {
      this.waterVisibility = {
        key: pending.key,
        visible: Boolean(gl.getQueryParameter(pending.query, gl.QUERY_RESULT)),
      };
      gl.deleteQuery(pending.query);
      this.waterQuery = undefined;
    }
    if (!key || this.waterQuery || this.waterVisibility?.key === key) return false;
    const query = gl.createQuery();
    if (!query) return false;
    this.waterQuery = { key, query };
    gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, query);
    return true;
  },

  paintWaterReflection(
    packets: Iterable<{
      gpu: Resident;
      first: number;
      count: number;
      texture: StreetTextureHandle | null;
      cutout: boolean;
    }>,
    uniform: (name: string) => WebGLUniformLocation | null,
  ) {
    const { gl } = this;
    if (!gl) return;
    let lastTexture: StreetTextureHandle | null = null,
      lastVao: WebGLVertexArrayObject | null | undefined,
      masked = false;
    gl.uniform1i(uniform("instanced"), 0);
    gl.uniform1i(uniform("useMaterial"), 0);
    gl.uniform1i(uniform("alphaLayer"), 0);
    for (const { gpu, first, count, texture, cutout } of packets) {
      if (gpu.vao !== lastVao) {
        gl.bindVertexArray(gpu.vao);
        lastVao = gpu.vao;
      }
      if (texture !== lastTexture) {
        if (texture) gl.bindTexture(gl.TEXTURE_2D, texture.webgl);
        if (Boolean(texture) !== Boolean(lastTexture))
          gl.uniform1i(uniform("useMaterial"), Number(Boolean(texture)));
        lastTexture = texture;
      }
      if (masked !== cutout) {
        masked = cutout;
        gl.uniform1i(uniform("alphaLayer"), masked ? 2 : 0);
      }
      this.drawTriangles(gpu, first, count);
    }
  },

  replayWater(width: number, height: number, program: WebGLProgram) {
    const snapshot = this.waterFrame;
    if (
      this.usesNativeRenderer ||
      !snapshot ||
      !this.frameSnapshot?.restore(width, height, snapshot.depth, program)
    )
      return null;
    return snapshot.draw();
  },
};
