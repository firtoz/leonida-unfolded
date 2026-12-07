import { expect, test } from "bun:test";
import { rendererReview } from "../src/explore/inspection/street-renderer-review";
import {
  StreetWebgpuPreview,
  type ResolvedOpaqueDraw,
} from "../src/explore/webgpu/street-webgpu-preview";

test("a resolved opaque draw expires when its resident resources or quality change", () => {
  const mesh = {} as ResolvedOpaqueDraw["mesh"];
  const handle = {} as NonNullable<ResolvedOpaqueDraw["texture"]>;
  const diffuse = {
    texture: { width: 64, height: 64 },
  } as ResolvedOpaqueDraw["diffuse"];
  const tangents = {} as GPUBuffer;
  const geometry = { tangents } as ResolvedOpaqueDraw["geometry"];
  const textureSources = new Map();
  const textures = new Map([[handle, diffuse]]);
  const preview: StreetWebgpuPreview = Object.assign(Object.create(StreetWebgpuPreview.prototype), {
    pass: {},
    geometry: new Map([[mesh, geometry]]),
    textures,
    textureSources,
    staticSpanQualityRevision: 1,
  });
  const draw = {
    mesh,
    geometry,
    tangents,
    texture: handle,
    diffuse,
    qualityRevision: 1,
  } as ResolvedOpaqueDraw;
  const previousCache = rendererReview.staticSpanCache;
  const previousBatch = rendererReview.orderedMeshBatch;
  rendererReview.staticSpanCache = true;
  rendererReview.orderedMeshBatch = false;
  try {
    expect(preview.canReplayResolvedOpaqueDraw(draw)).toBeTrue();
    textureSources.set(handle, { screenUpgrade: true, levels: [{ width: 128, height: 128 }] });
    expect(preview.canReplayResolvedOpaqueDraw(draw)).toBeFalse();
    textureSources.clear();
    textures.set(handle, { ...diffuse });
    expect(preview.canReplayResolvedOpaqueDraw(draw)).toBeFalse();
    textures.set(handle, diffuse);
    geometry.tangents = {} as GPUBuffer;
    expect(preview.canReplayResolvedOpaqueDraw(draw)).toBeFalse();
    geometry.tangents = tangents;
    expect(preview.canReplayResolvedOpaqueDraw({ ...draw, qualityRevision: 0 })).toBeFalse();
    expect(preview.canReplayResolvedOpaqueDraw(draw)).toBeTrue();
  } finally {
    rendererReview.staticSpanCache = previousCache;
    rendererReview.orderedMeshBatch = previousBatch;
  }
});
