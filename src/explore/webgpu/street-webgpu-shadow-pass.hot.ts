import { rendererReview } from "../inspection/street-renderer-review";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import type { StreetCanopyShadowMip } from "../foliage/street-canopy-atlas";
import type { StreetStreamView } from "../streaming/street-priority";
import type { StreetWebgpuShadowCaster } from "./street-webgpu-shadows";
import type { StreetShadowSample, StreetShadowTarget } from "../lighting/street-shadows";
import {
  streetPackedCanopyShadowInputFlag,
  streetWebgpuShadowMasks,
} from "../lighting/street-shadow-constants";
import { streetWebgpuSurfaceMaterialBytes } from "./street-webgpu-constants";
import {
  type NativeTextureInput,
  type GpuGeometry,
  nativeCanopySource,
} from "./street-webgpu-resources";
import { type StreetWebgpuPreview } from "./street-webgpu-preview";

export interface StreetWebgpuShadowPassHotMethods {
  drawSky(): void;
  readonly usesLocalShadowDetail: boolean;
  readonly usesTerrainLipShadows: boolean;
  readonly needsLocalShadowSchedule: boolean;
  readonly usesOverheadOcclusion: boolean;
  setShadowSampling(
    near: StreetShadowSample | undefined,
    distant: StreetShadowSample | undefined,
    detail?: StreetShadowSample,
    overhead?: StreetShadowSample,
  ): void;
  queueShadowCascade(
    target: StreetShadowTarget,
    axes: number[][],
    eye: StreetStreamView["eye"],
    casters: StreetWebgpuShadowCaster[],
  ): void;
  requestedShadowMaskInputs(): Generator<StreetTextureHandle, void, unknown>;
  requestedCanopyShadowInputs(): Generator<StreetTextureHandle, void, unknown>;
  selectPackedCanopyShadows(casters: readonly StreetWebgpuShadowCaster[]): void;
  requestedPackedCanopyShadowInputs(): Generator<StreetTextureHandle, void, unknown>;
  installPackedCanopyShadow(
    handle: StreetTextureHandle,
    levels: readonly StreetCanopyShadowMip[],
  ): boolean;
  releasePackedCanopy(handle: StreetTextureHandle): void;
  wantsShadowMask(handle: StreetTextureHandle): boolean;
  selectedShadowMask(handle: StreetTextureHandle): boolean;
  takeShadowRetry(): boolean;
  scheduleShadowRetry(geometryReclaimed: boolean, textureReclaimed: boolean): void;
  shadowTextureReady(handle: NativeTextureInput): void;
  isCanopyShadowInput(handle: StreetTextureHandle): boolean;
  retainCanopyAtlas(handle: NativeTextureInput, key: string | undefined): boolean;
  shadowCaster({
    mesh,
    mask,
    canopy,
  }: StreetWebgpuShadowCaster):
    | { geometry: GpuGeometry; mask: GPUBindGroup | undefined }
    | undefined;
}

export const streetWebgpuShadowPassHot: StreetWebgpuShadowPassHotMethods &
  ThisType<StreetWebgpuPreview> = {
  drawSky() {
    const pass = this.pass;
    if (!pass || !this.sky.draw(pass)) return;
    if (this.sceneDraws) this.sceneDraws.sky++;
    pass.setBindGroup(0, this.cameraGroup!);
    this.boundPortalIndex = 0;
    this.pipeline = undefined;
    this.ready = true;
  },

  get usesLocalShadowDetail() {
    return (
      this.quality.shadowDetail !== undefined &&
      this.quality.shadowDetail !== "standard" &&
      (this.shadows?.usesLocalDetail ?? false)
    );
  },

  get usesTerrainLipShadows() {
    return (
      this.quality.terrainLipShadows === true && this.shadows?.supportsTerrainLipShadows === true
    );
  },

  get needsLocalShadowSchedule() {
    return this.usesLocalShadowDetail || this.usesTerrainLipShadows;
  },

  get usesOverheadOcclusion() {
    return (
      this.quality.overheadOcclusion === true && (this.shadows?.usesOverheadOcclusion ?? false)
    );
  },

  setShadowSampling(
    near: StreetShadowSample | undefined,
    distant: StreetShadowSample | undefined,
    detail?: StreetShadowSample,
    overhead?: StreetShadowSample,
  ) {
    this.overheadOcclusion = overhead;
    this.nearShadow = near;
    this.detailShadow = detail;
    this.distantShadow = distant;
    if (!near && this.packedCanopyWanted.size) this.selectPackedCanopyShadows([]);
  },

  queueShadowCascade(
    target: StreetShadowTarget,
    axes: number[][],
    eye: StreetStreamView["eye"],
    casters: StreetWebgpuShadowCaster[],
  ) {
    if (!this.acceptsShadows) return;
    if (target.detail) {
      if (target.terrainLips ? this.usesTerrainLipShadows : this.usesLocalShadowDetail)
        this.shadows?.queue({ target, axes, eye, casters, residents: this.geometry });
      return;
    }
    const distances = new Map<StreetTextureHandle, number>(),
      canopyDistances = new Map<StreetTextureHandle, number>();
    for (const { mask, maskDistance, canopy } of casters) {
      const selected = canopy ? canopyDistances : distances;
      if (mask && maskDistance !== undefined && maskDistance < (selected.get(mask) ?? Infinity))
        selected.set(mask, maskDistance);
    }
    const canopyLimit = target.distant
      ? streetWebgpuShadowMasks.distantCanopyAtlases
      : streetWebgpuShadowMasks.nearCanopyAtlases;
    const canopy = new Set(
      [...canopyDistances]
        .sort((a, b) => a[1] - b[1])
        .slice(0, canopyLimit)
        .map(([handle]) => handle),
    );
    if (target.distant) this.distantCanopyShadows = canopy;
    else {
      this.nearCanopyShadows = canopy;
      if (rendererReview.canopyShadowMips) this.selectPackedCanopyShadows(casters);
    }
    const limit = target.distant
      ? streetWebgpuShadowMasks.distantInputs
      : streetWebgpuShadowMasks.nearInputs;
    const requested = new Set(
      [...distances]
        .sort((a, b) => a[1] - b[1])
        .slice(0, limit)
        .map(([handle]) => handle),
    );
    if (target.distant) this.distantShadowMasks = requested;
    else this.nearShadowMasks = requested;
    this.shadows?.queue({ target, axes, eye, casters, residents: this.geometry });
  },

  *requestedShadowMaskInputs() {
    if (this.nearShadow)
      for (const handle of this.nearShadowMasks) if (this.wantsShadowMask(handle)) yield handle;
    if (this.distantShadow)
      for (const handle of this.distantShadowMasks)
        if ((!this.nearShadow || !this.nearShadowMasks.has(handle)) && this.wantsShadowMask(handle))
          yield handle;
  },

  *requestedCanopyShadowInputs() {
    if (this.nearShadow)
      for (const handle of this.nearCanopyShadows) if (!this.hasTextureInput(handle)) yield handle;
    if (this.distantShadow)
      for (const handle of this.distantCanopyShadows)
        if (
          (!this.nearShadow || !this.nearCanopyShadows.has(handle)) &&
          !this.hasTextureInput(handle)
        )
          yield handle;
  },

  selectPackedCanopyShadows(casters: readonly StreetWebgpuShadowCaster[]) {
    const impacts = new Map<StreetTextureHandle, number>();
    for (const { mask, shadowFootprint } of casters) {
      if (mask && shadowFootprint && this.packedCanopyCosts.has(mask))
        impacts.set(mask, Math.max(impacts.get(mask) ?? 0, shadowFootprint));
    }
    const selected = new Set<StreetTextureHandle>();
    const budget = streetWebgpuShadowMasks.packedCanopyTextureBudgetBytes;
    let bytes = 0;
    for (const [handle] of [...impacts].sort((a, b) => b[1] - a[1])) {
      const cost = this.packedCanopyCosts.get(handle)!;
      if (bytes + cost > budget) continue;
      selected.add(handle);
      bytes += cost;
    }
    this.packedCanopyWanted = selected;
    this.packedCanopyWantedBytes = bytes;
    for (const handle of this.packedCanopies.keys())
      if (!selected.has(handle)) this.releasePackedCanopy(handle);
  },

  *requestedPackedCanopyShadowInputs() {
    if (!this.nearShadow) return;
    for (const handle of this.packedCanopyWanted) {
      const bytes = this.packedCanopyCosts.get(handle);
      if (
        bytes !== undefined &&
        !this.packedCanopies.has(handle) &&
        this.textureBytes + bytes <= this.residency.textureBytes
      )
        yield handle;
    }
  },

  installPackedCanopyShadow(handle: StreetTextureHandle, levels: readonly StreetCanopyShadowMip[]) {
    if (!this.packedCanopyWanted.has(handle) || this.packedCanopies.has(handle)) return false;
    const [base] = levels;
    const bytes = levels.reduce((size, level) => size + level.channels.byteLength, 0);
    if (
      !base ||
      bytes !== this.packedCanopyCosts.get(handle) ||
      this.packedCanopyBytes + bytes > streetWebgpuShadowMasks.packedCanopyTextureBudgetBytes ||
      this.textureBytes + bytes > this.residency.textureBytes
    )
      return false;
    if (
      levels.some(
        ({ width, height, channels }, mip) =>
          width < 1 ||
          height < 1 ||
          width !== base.width >> mip ||
          height !== base.height >> mip ||
          channels.length !== width * height * 2,
      )
    )
      return false;
    const device = this.device;
    const texture = device.createTexture({
      size: [base.width, base.height],
      format: "rg8unorm",
      mipLevelCount: levels.length,
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
    });
    for (const [mipLevel, { width, height, channels }] of levels.entries())
      device.queue.writeTexture(
        { texture, mipLevel },
        channels,
        { bytesPerRow: width * 2, rowsPerImage: height },
        [width, height],
      );
    if (!this.packedCanopyUniform) {
      this.packedCanopyUniform = device.createBuffer({
        size: streetWebgpuSurfaceMaterialBytes,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(
        this.packedCanopyUniform,
        0,
        new Uint32Array([streetPackedCanopyShadowInputFlag]),
      );
    }
    const group = device.createBindGroup({
      layout: this.textureLayout,
      entries: [
        { binding: 0, resource: texture.createView() },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: { buffer: this.packedCanopyUniform } },
      ],
    });
    this.packedCanopies.set(handle, { texture, group, bytes });
    this.packedCanopyBytes += bytes;
    this.textureBytes += bytes;
    return true;
  },

  releasePackedCanopy(handle: StreetTextureHandle) {
    const packed = this.packedCanopies.get(handle);
    if (!packed) return;
    this.inspection?.removeTexture(packed.texture);
    packed.texture.destroy();
    this.packedCanopies.delete(handle);
    this.packedCanopyBytes -= packed.bytes;
    this.textureBytes -= packed.bytes;
  },

  wantsShadowMask(handle: StreetTextureHandle) {
    if (!this.acceptsShadows || !this.selectedShadowMask(handle)) return false;
    const compact = this.shadowMaskInputs.get(handle);
    return !this.hasTextureInput(handle) && !(compact && this.hasTextureInput(compact));
  },

  selectedShadowMask(handle: StreetTextureHandle) {
    return Boolean(
      (this.nearShadow && this.nearShadowMasks.has(handle)) ||
      (this.distantShadow && this.distantShadowMasks.has(handle)),
    );
  },

  takeShadowRetry() {
    const retry = this.shadowRetry;
    this.shadowRetry = false;
    return retry;
  },

  scheduleShadowRetry(geometryReclaimed: boolean, textureReclaimed: boolean) {
    // Ordinary frame retries do not invalidate cached cascades. Retry a
    // shadow geometry miss when its resource budget can make progress.
    if (
      (this.shadowGeometryReclaimPending && geometryReclaimed) ||
      this.shadowGeometryUploadDeferred ||
      (this.shadowMaskDeferred && (textureReclaimed || this.deferredUpload))
    )
      this.shadowRetry = true;
  },

  shadowTextureReady(handle: NativeTextureInput) {
    // An upload may finish after the cascade that needed this coverage.
    if (this.missingShadowTextures.delete(handle)) this.shadowRetry = true;
  },

  isCanopyShadowInput(handle: StreetTextureHandle) {
    return (
      this.acceptsShadows &&
      Boolean(
        (this.nearShadow && this.nearCanopyShadows.has(handle)) ||
        (this.distantShadow && this.distantCanopyShadows.has(handle)),
      )
    );
  },

  retainCanopyAtlas(handle: NativeTextureInput, key: string | undefined) {
    return (
      nativeCanopySource(key) &&
      (this.canopyAtlasKeys.has(key!) || ("webgl" in handle && this.isCanopyShadowInput(handle)))
    );
  },

  shadowCaster({ mesh, mask, canopy }: StreetWebgpuShadowCaster) {
    if (canopy) {
      // A coverage-only mask cannot reproduce directional canopy depth.
      if (!mask || !mesh.instances?.affine) return;
      const material = this.packedCanopies.get(mask) ?? this.textureForDraw(mask);
      const geometry = material && this.mesh(mesh, false);
      if (
        !material ||
        !geometry ||
        !this.ensurePropGeometry(geometry, mesh.instances.poses, this.canopyShape(mesh, geometry))
      ) {
        this.shadowMaskDeferred = true;
        return;
      }
      return { geometry, mask: material.group };
    }
    const compact = mask ? this.shadowMaskInputs.get(mask) : undefined;
    const input =
      mask && this.textures.has(mask)
        ? mask
        : compact && this.hasTextureInput(compact)
          ? compact
          : mask;
    if (input && !this.hasTextureInput(input)) {
      this.missingShadowTextures.add(input);
      return;
    }
    const geometry = this.mesh(mesh, !mask);
    if (
      !geometry ||
      (mesh.instances && !this.ensurePropGeometry(geometry, mesh.instances.poses, undefined))
    )
      return;
    const texture = input ? this.textureForDraw(input) : undefined;
    if (input && !texture) {
      this.missingShadowTextures.add(input);
      return;
    }
    return { geometry, mask: texture?.group };
  },
};
