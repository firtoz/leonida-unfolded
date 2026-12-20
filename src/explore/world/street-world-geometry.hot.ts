import { streetAffineInstanceLayout, streetRigidInstanceLayout } from "./street-instance-layout";
import { chooseOpaque, registerOpaqueMesh } from "../webgl/street-opaque-program";
import { rendererReview } from "../inspection/street-renderer-review";
import type { StreetChunk } from "../assets/street-mesh";
import { expandPlacedNormals } from "../assets/street-packed-normal";
import { streetDistance, streetFrustum, type StreetStreamView } from "../streaming/street-priority";
import { streetBudgets } from "../streaming/street-capacity";
import { streetWebgpuFramePacing } from "../webgpu/street-webgpu-constants";
import type { Chunk, Resident, InstanceRange } from "./street-world-types";
import { type StreetWorld } from "./street-world";
import {
  shadowCaster,
  distantShadowCaster,
  matrixExtraAttributes,
  matrixAttributes,
  rigidAttributes,
} from "./street-world-render-inputs.hot";

export interface StreetWorldGeometryHotMethods {
  superseded(mesh: StreetChunk): boolean;
  upload(chunk: Chunk, deferLegacy?: boolean): Resident;
  drawTriangles(gpu: Resident, first: number, count: number, ranges?: InstanceRange[]): void;
  trimMeshCache(visibleCount: number, visibleBytes: number): void;
  paintPending(
    inView: ReturnType<typeof streetFrustum>,
    eye: StreetStreamView["eye"],
    uniform: (name: string) => WebGLUniformLocation | null,
  ): void;
  release(gpu: Resident): void;
}

export const streetWorldGeometryHot: StreetWorldGeometryHotMethods & ThisType<StreetWorld> = {
  superseded(mesh: StreetChunk) {
    return mesh.kind === "terrain" && !mesh.replaces && this.chunks.has(`${mesh.id}:detail`);
  },

  upload(chunk: Chunk, deferLegacy = false): Resident {
    const { gl } = this,
      mesh = chunk.mesh,
      { vertices, instances } = mesh;
    const instanceCount = instances
      ? instances.poses.length /
        (instances.affine ? streetAffineInstanceLayout : streetRigidInstanceLayout).strideFloats
      : 0;
    const instanceMode = instances?.affine ? 2 : instances ? 1 : 0;
    let shadowMaterials: string[] | undefined;
    if (shadowCaster(mesh) || distantShadowCaster(mesh)) {
      this.shadowRevision++;
      shadowMaterials = [
        ...new Set(
          mesh.appearance?.spans.flatMap((span) =>
            span.texture && !span.overlay && !span.water && (span.cutout || mesh.kind === "foliage")
              ? [span.texture]
              : [],
          ),
        ),
      ];
      const references = (this.shadowMaterials ??= new Map());
      for (const id of shadowMaterials) references.set(id, (references.get(id) ?? 0) + 1);
    }
    // Native geometry is built from this mesh on demand. A user-selected
    // switch to WebGL creates a fresh world and uploads its own buffers.
    if (!gl || deferLegacy)
      return {
        mesh,
        vao: null,
        vertices: null,
        indices: null,
        instances: instanceCount,
        instanceMode,
        instanceStart: 0,
        count: mesh.indices.length,
        frame: this.frame,
        bytes: 0,
        indexBytes: 4,
        shadowMaterials,
      };
    if (mesh.packedNormals) {
      mesh.normals = expandPlacedNormals(mesh.packedNormals);
      mesh.packedNormals = undefined;
    }
    // 0xffff is reserved for fixed primitive restart in WebGL2.
    const compact = mesh.indices.BYTES_PER_ELEMENT === 2 || vertices.length <= 0xffff * 4;
    const geometryKey =
      instances && mesh.geometryKey
        ? [
            mesh.geometryKey,
            vertices.length,
            mesh.indices.length,
            Number(compact),
            mesh.appearance?.uv.length ?? 0,
            mesh.normals?.length ?? 0,
          ].join(":")
        : undefined;
    let shared = geometryKey ? this.sharedGeometry.get(geometryKey) : undefined;
    const vao = gl.createVertexArray(),
      vertexBuffer = shared?.vertices ?? gl.createBuffer(),
      indexBuffer = shared?.indices ?? gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    if (!shared) gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    if (!shared)
      gl.bufferData(
        gl.ELEMENT_ARRAY_BUFFER,
        compact && mesh.indices.BYTES_PER_ELEMENT === 4
          ? new Uint16Array(mesh.indices)
          : mesh.indices,
        gl.STATIC_DRAW,
      );
    let uv: WebGLBuffer | undefined;
    if (chunk.mesh.appearance) {
      uv = shared?.uv ?? gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, uv);
      if (!shared) gl.bufferData(gl.ARRAY_BUFFER, chunk.mesh.appearance.uv, gl.STATIC_DRAW);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 8, 0);
      gl.enableVertexAttribArray(1);
    }
    let normals: WebGLBuffer | undefined;
    if (chunk.mesh.normals) {
      normals = shared?.normals ?? gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, normals);
      if (!shared) gl.bufferData(gl.ARRAY_BUFFER, chunk.mesh.normals, gl.STATIC_DRAW);
      gl.vertexAttribPointer(6, 3, gl.SHORT, true, 6, 0);
      gl.enableVertexAttribArray(6);
    }
    let terrainColors: WebGLBuffer | undefined;
    if (chunk.mesh.terrainColors) {
      terrainColors = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, terrainColors);
      gl.bufferData(gl.ARRAY_BUFFER, chunk.mesh.terrainColors, gl.STATIC_DRAW);
      gl.vertexAttribPointer(11, 4, gl.UNSIGNED_BYTE, true, 4, 0);
      gl.enableVertexAttribArray(11);
    }
    let terrainTintUV: WebGLBuffer | undefined;
    if (chunk.mesh.terrainTintUV) {
      terrainTintUV = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, terrainTintUV);
      gl.bufferData(gl.ARRAY_BUFFER, chunk.mesh.terrainTintUV, gl.STATIC_DRAW);
      gl.vertexAttribPointer(13, 2, gl.FLOAT, false, 8, 0);
      gl.enableVertexAttribArray(13);
    }
    let terrainTangents: WebGLBuffer | undefined;
    if (chunk.mesh.terrainTangents) {
      terrainTangents = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, terrainTangents);
      gl.bufferData(gl.ARRAY_BUFFER, chunk.mesh.terrainTangents, gl.STATIC_DRAW);
      gl.vertexAttribPointer(12, 4, gl.SHORT, true, 8, 0);
      gl.enableVertexAttribArray(12);
    }
    let terrainSecondaryTangents: WebGLBuffer | undefined;
    if (chunk.mesh.terrainSecondaryTangents) {
      terrainSecondaryTangents = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, terrainSecondaryTangents);
      gl.bufferData(gl.ARRAY_BUFFER, chunk.mesh.terrainSecondaryTangents, gl.STATIC_DRAW);
      gl.vertexAttribPointer(14, 4, gl.SHORT, true, 8, 0);
      gl.enableVertexAttribArray(14);
    }
    let roadUV: WebGLBuffer | undefined, roadWeights: WebGLBuffer | undefined;
    if (chunk.mesh.road) {
      roadUV = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, roadUV);
      gl.bufferData(gl.ARRAY_BUFFER, chunk.mesh.road.uv, gl.STATIC_DRAW);
      gl.vertexAttribPointer(7, 2, gl.FLOAT, false, 8, 0);
      gl.enableVertexAttribArray(7);
      roadWeights = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, roadWeights);
      gl.bufferData(gl.ARRAY_BUFFER, chunk.mesh.road.weights, gl.STATIC_DRAW);
      gl.vertexAttribPointer(8, 4, gl.UNSIGNED_BYTE, true, 4, 0);
      gl.enableVertexAttribArray(8);
    }
    // Firefox's Mesa link check counts gl_VertexID as an attribute. Keep
    // opacity and blend in one slot so the shader fits the 16-slot limit.
    const { decalOpacity, decalBlend } = mesh;
    let decalData = decalOpacity;
    if (decalBlend) {
      decalData = new Uint8Array(decalBlend.length * 2);
      for (let i = 0; i < decalBlend.length; i++) {
        decalData[i * 2] = decalOpacity?.[i] ?? 255;
        decalData[i * 2 + 1] = decalBlend[i];
      }
    }
    let decalFactors: WebGLBuffer | undefined;
    if (decalData) {
      decalFactors = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, decalFactors);
      gl.bufferData(gl.ARRAY_BUFFER, decalData, gl.STATIC_DRAW);
      gl.vertexAttribPointer(9, decalBlend ? 2 : 1, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.enableVertexAttribArray(9);
    }
    let poses: WebGLBuffer | undefined, propInstances: WebGLBuffer | undefined;
    let propPalettes: Map<string, WebGLTexture> | undefined,
      propBytes = 0,
      propDirtControls: true | undefined;
    const instanceExtras =
      instances?.affine && (mesh.packedSlodCenter || mesh.packedVegetationTint) ? true : undefined;
    if (instances) {
      poses = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, poses);
      gl.bufferData(gl.ARRAY_BUFFER, instances.poses, gl.STATIC_DRAW);
      const attributes = instanceExtras
        ? matrixExtraAttributes
        : instances.affine
          ? matrixAttributes
          : rigidAttributes;
      for (const [attribute, size, offset] of attributes) {
        gl.enableVertexAttribArray(attribute);
        gl.vertexAttribPointer(
          attribute,
          size,
          gl.FLOAT,
          false,
          (instances.affine ? streetAffineInstanceLayout : streetRigidInstanceLayout).strideBytes,
          offset,
        );
        gl.vertexAttribDivisor(attribute, 1);
      }
      const selectors = instances.tintSelectors,
        controls = instances.propLayerControls,
        dirt = instances.propDirtControls;
      const hasInstancePalette =
        dirt?.length === instanceCount &&
        mesh.appearance?.spans.some((span) => span.instancePalette);
      if (
        !instances.affine &&
        selectors?.length === instanceCount &&
        (controls?.length === instanceCount || hasInstancePalette)
      ) {
        propDirtControls = dirt?.length === selectors.length ? true : undefined;
        const data = new Uint8Array(selectors.length * 3);
        for (let index = 0; index < selectors.length; index++) {
          data[index * 3] = selectors[index];
          data[index * 3 + 1] = controls?.[index] ?? 0;
          data[index * 3 + 2] = dirt?.[index] ?? 0;
        }
        propInstances = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, propInstances);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(15);
        gl.vertexAttribPointer(15, 3, gl.UNSIGNED_BYTE, false, 3, 0);
        gl.vertexAttribDivisor(15, 1);
        propBytes = data.byteLength;
        propPalettes = new Map();
        gl.activeTexture(gl.TEXTURE7);
        for (const span of mesh.appearance?.spans ?? []) {
          const layer = span.propLayers ?? span.instancePalette;
          if (!layer || propPalettes.has(layer.paletteKey)) continue;
          const texture = gl.createTexture();
          const pitch = Math.min(layer.palette.length / 4, 1024);
          const height = Math.ceil(layer.palette.length / (4 * pitch));
          const image = height === 1 ? layer.palette : new Uint8Array(pitch * height * 4);
          if (height > 1) image.set(layer.palette);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.SRGB8_ALPHA8,
            pitch,
            height,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            image,
          );
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          propPalettes.set(layer.paletteKey, texture);
          propBytes += image.byteLength;
        }
        gl.activeTexture(gl.TEXTURE1);
      }
    }
    if (rendererReview.opaque) registerOpaqueMesh(vao, vertices);
    const geometryBytes =
      vertices.byteLength +
      mesh.indices.length * (compact ? 2 : 4) +
      (mesh.appearance?.uv.byteLength ?? 0) +
      (mesh.normals?.byteLength ?? 0);
    if (geometryKey && !shared) {
      shared = {
        key: geometryKey,
        vertices: vertexBuffer,
        indices: indexBuffer,
        uv,
        normals,
        bytes: geometryBytes,
        references: 0,
        visibleFrame: -1,
      };
      this.sharedGeometry.set(geometryKey, shared);
      this.meshBytes += geometryBytes;
    }
    if (shared) shared.references++;
    const bytes =
      propBytes +
      (shared ? 0 : geometryBytes) +
      [
        mesh.terrainColors,
        mesh.terrainTintUV,
        mesh.terrainTangents,
        mesh.terrainSecondaryTangents,
        mesh.road?.uv,
        mesh.road?.weights,
        decalData,
        instances?.poses,
      ].reduce((sum, buffer) => sum + (buffer?.byteLength ?? 0), 0);
    this.meshBytes += bytes;
    return {
      mesh,
      vao,
      vertices: vertexBuffer,
      indices: indexBuffer,
      uv,
      normals,
      terrainColors,
      terrainTintUV,
      terrainTangents,
      terrainSecondaryTangents,
      roadUV,
      roadWeights,
      decalFactors,
      poses,
      instances: instanceCount,
      instanceMode,
      instanceStart: 0,
      instanceExtras,
      propInstances,
      propPalettes,
      propDirtControls,
      count: mesh.indices.length,
      indexType: compact ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT,
      indexBytes: compact ? 2 : 4,
      frame: this.frame,
      bytes,
      shadowMaterials,
      shared,
    };
  },

  drawTriangles(gpu: Resident, first: number, count: number, ranges?: InstanceRange[]) {
    const { gl } = this;
    if (!gl || !gpu.vao || gpu.indexType === undefined) return;
    if (this.occlusionReview) {
      const selected = this.occlusionReview.filter(gpu, ranges);
      if (selected === null) return;
      ranges = selected;
    }
    if (rendererReview.opaque) chooseOpaque(gl, gpu.vao);
    if (
      this.collectingLegacyTerrainDraws &&
      gpu.mesh.kind === "terrain" &&
      count &&
      ranges?.length !== 0
    )
      this.legacyTerrainDraws?.add(gpu.mesh);
    const start = first * gpu.indexBytes;
    if (!gpu.instances) {
      gl.drawElements(gl.TRIANGLES, count, gpu.indexType, start);
      return;
    }
    if (!ranges && gpu.instanceStart === 0) {
      gl.drawElementsInstanced(gl.TRIANGLES, count, gpu.indexType, start, gpu.instances);
      return;
    }
    const affine = gpu.instanceMode === 2,
      stride = (affine ? streetAffineInstanceLayout : streetRigidInstanceLayout).strideBytes;
    let posesBound = false;
    for (const range of ranges ?? [{ first: 0, count: gpu.instances }]) {
      if (gpu.instanceStart !== range.first) {
        if (!posesBound) {
          gl.bindBuffer(gl.ARRAY_BUFFER, gpu.poses!);
          posesBound = true;
        }
        for (const [attribute, size, offset] of gpu.instanceExtras
          ? matrixExtraAttributes
          : affine
            ? matrixAttributes
            : rigidAttributes)
          gl.vertexAttribPointer(
            attribute,
            size,
            gl.FLOAT,
            false,
            stride,
            offset + stride * range.first,
          );
        if (gpu.propInstances) {
          gl.bindBuffer(gl.ARRAY_BUFFER, gpu.propInstances);
          gl.vertexAttribPointer(15, 3, gl.UNSIGNED_BYTE, false, 3, range.first * 3);
          posesBound = false;
        }
        gpu.instanceStart = range.first;
      }
      gl.drawElementsInstanced(gl.TRIANGLES, count, gpu.indexType, start, range.count);
    }
  },

  trimMeshCache(visibleCount: number, visibleBytes: number) {
    // Visible meshes already occupy the buffer budget. Give recent offscreen
    // meshes a separate allowance so small turns reuse their buffers.
    const count = visibleCount + streetBudgets.residentMeshes;
    const bytes = visibleBytes + streetBudgets.residentMeshBytes;
    if (this.cache.size <= count && this.meshBytes <= bytes) return;
    const offscreen = [...this.cache]
      .filter(([, gpu]) => gpu.frame !== this.frame)
      .sort(([, a], [, b]) => a.frame - b.frame);
    // Starting to move can shrink the visible set by hundreds of meshes in a
    // single selection. Keep recently hidden buffers across the transition.
    // Custom budgets and allocation recovery retain their existing limits.
    const preview = this.webgpuPreview;
    if (
      preview?.pacedWorker &&
      this.meshBytes <= bytes &&
      preview.residency.geometryBytes === Infinity &&
      !preview.pressure.failures
    ) {
      let remaining: number = streetWebgpuFramePacing.recentMeshBytes;
      let slots: number = streetWebgpuFramePacing.recentMeshes;
      const excess = Math.min(offscreen.length, this.cache.size - count);
      for (let i = excess - 1; i >= 0; i--) {
        const [chunk, gpu] = offscreen[i];
        const coarse = chunk.mesh.coarseCoast;
        const allocated =
          (preview.geometry.get(chunk.mesh)?.bytes ?? 0) +
          (coarse ? (preview.geometry.get(coarse)?.bytes ?? 0) : 0);
        if (slots && allocated && allocated <= remaining) {
          remaining -= allocated;
          slots--;
          continue;
        }
        this.release(gpu);
        this.cache.delete(chunk);
      }
      return;
    }
    for (const [chunk, gpu] of offscreen) {
      this.release(gpu);
      this.cache.delete(chunk);
      if (this.cache.size <= count && this.meshBytes <= bytes) break;
    }
  },

  paintPending(
    inView: ReturnType<typeof streetFrustum>,
    eye: StreetStreamView["eye"],
    uniform: (name: string) => WebGLUniformLocation | null,
  ) {
    const bounds = [...this.pendingBoxes.values()]
      .map(({ bounds }) => bounds)
      .filter((box) => inView(box))
      .sort((a, b) => streetDistance(a, eye) - streetDistance(b, eye))
      .slice(0, 16);
    if (!bounds.length) return;
    const { gl } = this,
      vertices: number[] = [];
    if (!gl) return;
    for (const box of bounds)
      for (let axis = 0; axis < 3; axis++)
        for (let corner = 0; corner < 8; corner++) {
          if (corner & (1 << axis)) continue;
          for (const c of [corner, corner | (1 << axis)])
            vertices.push(box[c & 1 ? 3 : 0], box[c & 2 ? 4 : 1], box[c & 4 ? 5 : 2], 72);
        }
    if (!this.boxBuffers) {
      const vao = gl.createVertexArray(),
        buffer = gl.createBuffer();
      this.boxBuffers = { vao, vertices: buffer };
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
    }
    gl.bindVertexArray(this.boxBuffers.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.boxBuffers.vertices);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STREAM_DRAW);
    gl.uniform1i(uniform("instanced"), 0);
    gl.uniform1i(uniform("alphaLayer"), 0);
    gl.uniform1i(uniform("frontOnlyDecal"), 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.drawArrays(gl.LINES, 0, vertices.length / 4);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  },

  release(gpu: Resident) {
    this.meshBytes -= gpu.bytes;
    if (gpu.shadowMaterials) {
      this.shadowRevision++;
      for (const id of gpu.shadowMaterials) {
        const count = this.shadowMaterials?.get(id) ?? 0;
        if (count > 1) this.shadowMaterials?.set(id, count - 1);
        else this.shadowMaterials?.delete(id);
      }
    }
    this.webgpuPreview?.deleteGeometry(gpu.mesh);
    if (gpu.mesh.coarseCoast) this.webgpuPreview?.deleteGeometry(gpu.mesh.coarseCoast);
    this.gl?.deleteVertexArray(gpu.vao);
    if (!gpu.shared || !--gpu.shared.references) {
      this.gl?.deleteBuffer(gpu.vertices);
      this.gl?.deleteBuffer(gpu.indices);
      if (gpu.uv) this.gl?.deleteBuffer(gpu.uv);
      if (gpu.normals) this.gl?.deleteBuffer(gpu.normals);
      if (gpu.shared) {
        this.sharedGeometry.delete(gpu.shared.key);
        this.meshBytes -= gpu.shared.bytes;
      }
    }
    if (gpu.terrainColors) this.gl?.deleteBuffer(gpu.terrainColors);
    if (gpu.terrainTintUV) this.gl?.deleteBuffer(gpu.terrainTintUV);
    if (gpu.terrainTangents) this.gl?.deleteBuffer(gpu.terrainTangents);
    if (gpu.terrainSecondaryTangents) this.gl?.deleteBuffer(gpu.terrainSecondaryTangents);
    if (gpu.roadUV) this.gl?.deleteBuffer(gpu.roadUV);
    if (gpu.roadWeights) this.gl?.deleteBuffer(gpu.roadWeights);
    if (gpu.decalFactors) this.gl?.deleteBuffer(gpu.decalFactors);
    if (gpu.poses) this.gl?.deleteBuffer(gpu.poses);
    if (gpu.propInstances) this.gl?.deleteBuffer(gpu.propInstances);
    for (const texture of gpu.propPalettes?.values() ?? []) this.gl?.deleteTexture(texture);
  },
};
