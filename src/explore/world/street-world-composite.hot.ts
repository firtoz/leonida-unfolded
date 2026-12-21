import { drawStaticDecals } from "../webgpu/street-webgpu-decal-pass.hot";
import type { StreetFrameFill, StreetFrameWaterDraw } from "./street-world-frame-types";
import type { StreetFrameOverlay, StreetReadyPropMaterial } from "./street-world-frame-types";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import { streetWebgpuOcclusion } from "../webgpu/street-webgpu-constants";
import {
  groundReceiver,
  surfaceStencil,
  terrainReceiver,
  waterStencil,
} from "./street-stencil-constants";
import type { StreetFocusCutoutDraw, StreetWebgpuPreview } from "../webgpu/street-webgpu-preview";
import { streetDecalDepthBias, surfacePaletteMode } from "../materials/street-material-constants";
import { prepareGarageMotionOcclusion } from "./street-garage-motion";
import { paceStreetTextureSelection } from "./street-texture-plan-timing.hot";
import {
  isGarageViewCovered,
  streetGarageOccluder,
  streetGarageDepthOwners,
} from "./street-garage-visibility";
import {
  retainsStreetSolidDepth,
  sameStreetOcclusionView,
  streetConfirmedObjectOccluder,
  streetConfirmedSolidDepth,
  streetHasStaticOcclusionBounds,
  streetOcclusionLodParticipants,
  streetOpaqueOccluder,
} from "../webgpu/street-webgpu-occlusion";
import { endOpaque } from "../webgl/street-opaque-program";
import { rendererReview } from "../inspection/street-renderer-review";
import type { StreetChunk } from "../assets/street-mesh";
import type { streetFrustum, StreetStreamView } from "../streaming/street-priority";
import { streetWaterReflection as reflectionSettings } from "../water/street-water-constants";
import { createStreetWaveTexture } from "../water/street-water-spectrum";
import { StreetFrameSnapshot } from "../inspection/street-frame-snapshot";
import type { StreetLighting } from "../lighting/street-lighting";
import type { Chunk, VisibilityPlan, Resident, InstanceRange } from "./street-world-types";
import { hiddenOpaqueSpans } from "./street-world-object-spans.hot";
import { type StreetWorld } from "./street-world";
import { streetWaterBackdropUnit } from "./street-world-render-inputs.hot";

type FinishStreetWorldFrameInputs = {
  finishTerrainCellBatch: () => void;
  preview: StreetWebgpuPreview | undefined;
  useInteriorClip: (edges?: Float32Array) => void;
  cullBackFaces: (enabled: boolean) => void;
  useFoliageLighting: (enabled: boolean) => void;
  packedSlodCenter: StreetChunk["packedSlodCenter"];
  legacyGl: WebGL2RenderingContext | null | undefined;
  packedSlodUniform: WebGLUniformLocation | null;
  stencil: boolean;
  skyline: boolean;
  fills: StreetFrameFill[];
  useDetailNormal: (normal?: StreetTextureHandle, strength?: number) => void;
  alphaLayer: WebGLUniformLocation | null;
  instanced: WebGLUniformLocation | null;
  uniform: (name: string) => WebGLUniformLocation | null;
  visibility: VisibilityPlan;
  coveredOverviewCells: Map<string, number>;
  groundDraws: number;
  drawLegacyOpaque: boolean;
  useMaterial: WebGLUniformLocation | null;
  groundAtlas: WebGLUniformLocation | null;
  roadDecals: number;
  bindPropMaterial: (material: StreetReadyPropMaterial) => void;
  propState: WebGLUniformLocation | null;
  gl: WebGL2RenderingContext | null;
  camera: StreetStreamView;
  visible: Chunk[];
  canSampleOcclusion: boolean;
  settling: boolean;
  uploads: number;
  redraw: (() => void) | undefined;
  validGarageDepth: StreetWorld["garageDepthProof"];
  garageDepthReady: () => boolean;
  validGarageMotion: StreetWorld["garageMotionProof"];
  activeGarageProof: StreetWorld["garageDepthProof"] | StreetWorld["garageMotionProof"];
  solidStream: StreetWorld["solidStreamPlan"];
  pendingSolidProof: NonNullable<StreetWorld["opaqueOcclusion"]>["solidProof"];
  cameraDepthReady: () => boolean;
  validStockOcclusion: boolean | undefined;
  priorOcclusion: StreetWorld["opaqueOcclusion"];
  moving: boolean;
  validOcclusion: boolean;
  needsSpanProof: boolean;
  needsStreamingProof: boolean;
  cutoutDraws: Map<Chunk, StreetFocusCutoutDraw[]> | undefined;
  occlusionMaterials: number;
  occluded: Set<Chunk> | undefined;
  garageShell: StreetChunk[] | undefined;
  cameraSolidOcclusion: boolean;
  water: StreetFrameWaterDraw[];
  drawSky: (() => void) | undefined;
  overlays: StreetFrameOverlay[];
  aboveOcean: boolean;
  animateWater: boolean;
  lighting: StreetLighting | undefined;
  time: number;
  allowWaterReplay: boolean;
  waterDepthProof:
    | StreetWorld["garageDepthProof"]
    | NonNullable<StreetWorld["opaqueOcclusion"]>["solidProof"];
  z: number;
  seaLevel: number;
  verifiedHidden: Set<Chunk> | undefined;
  program: WebGLProgram | null;
  eye: readonly [number, number, number];
  yaw: number;
  pitch: number;
  aspect: number;
  fov: number;
  waterOverlays: StreetFrameOverlay[];
  fadeEnd: number;
  vegetationRange: WebGLUniformLocation | null;
  cropFadeEnd: number;
  cropChildRange: WebGLUniformLocation | null;
  inView: ReturnType<typeof streetFrustum>;
  visibleCount: number;
  visibleBytes: number;
  planInterval: number;
  draws: number;
  textured: number;
  detailDraws: number;
  navigationDraws: number;
  roadDraws: number;
  terrainDraws: number;
  vegetationDraws: number;
};

export function finishStreetWorldFrame(
  this: StreetWorld,
  frameVariables: FinishStreetWorldFrameInputs,
) {
  const {
    finishTerrainCellBatch,
    preview,
    useInteriorClip,
    cullBackFaces,
    useFoliageLighting,
    packedSlodCenter,
    legacyGl,
    packedSlodUniform,
    stencil,
    skyline,
    fills,
    useDetailNormal,
    alphaLayer,
    instanced,
    uniform,
    visibility,
    coveredOverviewCells,
    drawLegacyOpaque,
    useMaterial,
    groundAtlas,
    bindPropMaterial,
    propState,
    gl,
    camera,
    visible,
    canSampleOcclusion,
    settling,
    uploads,
    redraw,
    validGarageDepth,
    garageDepthReady,
    validGarageMotion,
    activeGarageProof,
    solidStream,
    pendingSolidProof,
    cameraDepthReady,
    validStockOcclusion,
    priorOcclusion,
    moving,
    validOcclusion,
    needsSpanProof,
    needsStreamingProof,
    cutoutDraws,
    occlusionMaterials,
    occluded,
    garageShell,
    cameraSolidOcclusion,
    water,
    drawSky,
    overlays,
    aboveOcean,
    lighting,
    time,
    allowWaterReplay,
    waterDepthProof,
    z,
    seaLevel,
    verifiedHidden,
    program,
    eye,
    yaw,
    pitch,
    aspect,
    fov,
    waterOverlays,
    fadeEnd,
    vegetationRange,
    cropFadeEnd,
    cropChildRange,
    inView,
    visibleCount,
    visibleBytes,
    planInterval,
    detailDraws,
    navigationDraws,
  } = frameVariables;
  finishTerrainCellBatch();
  preview?.flushOrderedMeshBatch();
  useInteriorClip();
  cullBackFaces(false);
  useFoliageLighting(false);
  if (packedSlodCenter) legacyGl?.uniform4f(packedSlodUniform, 0, 0, 0, 0);
  if (stencil) legacyGl?.disable(legacyGl.STENCIL_TEST);
  if (skyline) legacyGl?.disable(legacyGl.POLYGON_OFFSET_FILL);
  const simplifiedWater = preview?.pacedWorker && preview.selectionBudget.overloaded;
  if (fills.length) {
    const overviewMesh = (mesh: StreetChunk) =>
      simplifiedWater && mesh.coarseCoast ? mesh.coarseCoast : mesh;
    useDetailNormal();
    legacyGl?.uniform1i(alphaLayer, 0);
    legacyGl?.uniform1i(instanced, 0);
    legacyGl?.enable(legacyGl.STENCIL_TEST);
    legacyGl?.stencilMask(terrainReceiver);
    legacyGl?.stencilFunc(legacyGl.EQUAL, 0, surfaceStencil);
    legacyGl?.stencilOp(legacyGl.KEEP, legacyGl.KEEP, legacyGl.INVERT);
    const fillOrder = (chunk: Chunk) =>
      chunk.mesh.overview
        ? chunk.mesh.id.startsWith("seabed:")
          ? 3
          : 2
        : Number(Boolean(chunk.mesh.visualOnly));
    fills.sort((a, b) => fillOrder(a.chunk) - fillOrder(b.chunk));
    const coveredCellsUniform = uniform("overviewCoveredCells");
    let coveredCells = 0,
      seabedRunEnd = 0,
      overviewRunEnd = 0;
    const canBatchSeabed = ({ gpu, chunk, first, count, texture }: (typeof fills)[number]) =>
      !texture &&
      !gpu.instanceMode &&
      !first &&
      count === chunk.mesh.indices.length &&
      chunk.mesh.overview &&
      chunk.mesh.id.startsWith("seabed:") &&
      !visibility.interiorClips.has(chunk) &&
      !coveredOverviewCells.get(chunk.mesh.id);
    const canBatchOverview = ({ gpu, chunk, first, count, texture }: (typeof fills)[number]) =>
      !texture &&
      !gpu.instanceMode &&
      !first &&
      count === chunk.mesh.indices.length &&
      chunk.mesh.overview &&
      chunk.mesh.id.startsWith("overview:") &&
      !visibility.interiorClips.has(chunk);
    for (let i = 0; i < fills.length; i++) {
      const { gpu, chunk, first, count, texture } = fills[i];
      useInteriorClip(visibility.interiorClips.get(chunk));
      if (
        rendererReview.terrainFillBatch &&
        preview &&
        i >= seabedRunEnd &&
        canBatchSeabed(fills[i])
      ) {
        let end = i + 1;
        while (end < fills.length && canBatchSeabed(fills[end])) end++;
        seabedRunEnd = end;
        if (
          end > i + 1 &&
          preview.drawSeabedBatch(fills.slice(i, end).map(({ chunk }) => chunk.mesh))
        ) {
          i = end - 1;
          continue;
        }
      }
      if (
        rendererReview.terrainFillBatch &&
        preview &&
        i >= overviewRunEnd &&
        canBatchOverview(fills[i])
      ) {
        let end = i + 1;
        while (end < fills.length && canBatchOverview(fills[end])) end++;
        overviewRunEnd = end;
        if (end > i + 1) {
          const meshes = fills.slice(i, end).map(({ chunk }) => overviewMesh(chunk.mesh));
          const masks = meshes.map((mesh) => coveredOverviewCells.get(mesh.id) ?? 0);
          if (preview.drawOverviewBatch(meshes, masks)) {
            for (let j = i; j < end; j++) fills[j].gpu.overviewDrawFrame = this.frame;
            i = end - 1;
            continue;
          }
        }
      }
      if (
        rendererReview.terrainFillBatch &&
        preview &&
        texture &&
        !chunk.mesh.overview &&
        !gpu.instanceMode &&
        count % 3 === 0 &&
        fills[i + 1]?.chunk === chunk &&
        fills[i + 1].texture === texture
      ) {
        const ranges = [{ first, count }];
        let end = i + 1;
        for (; end < fills.length; end++) {
          const next = fills[end];
          if (next.chunk !== chunk || next.texture !== texture || next.count % 3) break;
          const tail = ranges[ranges.length - 1];
          if (tail.first + tail.count === next.first) tail.count += next.count;
          else ranges.push({ first: next.first, count: next.count });
        }
        if (
          ranges.length > 1 &&
          preview.drawTerrainRanges(chunk.mesh, ranges, texture, false, true, "fill")
        ) {
          frameVariables.groundDraws++;
          i = end - 1;
          continue;
        }
        // Keep native index ranges when a packed buffer isn't available.
        // Adjacent ranges can still share one draw without an upload.
        let submitted = 0;
        for (const range of ranges) {
          if (
            preview.draw(chunk.mesh, range.first, range.count, texture, false, false, "fill", true)
          )
            submitted++;
        }
        // All native ranges have been tried. A missing upload can wait until
        // the next frame instead of rebuilding every suffix of this run.
        if (submitted || !drawLegacyOpaque) {
          frameVariables.groundDraws += submitted;
          i = end - 1;
          continue;
        }
      }
      if (
        chunk.mesh.overview &&
        preview?.drawOverview(
          overviewMesh(chunk.mesh),
          coveredOverviewCells.get(chunk.mesh.id) ?? 0,
        )
      ) {
        gpu.overviewDrawFrame = this.frame;
        continue;
      }
      if (
        texture &&
        !chunk.mesh.overview &&
        !gpu.instanceMode &&
        preview?.draw(chunk.mesh, first, count, texture, false, false, "fill", true)
      ) {
        frameVariables.groundDraws++;
        continue;
      }
      if (!drawLegacyOpaque) continue;
      // Coarse land fills distant gaps from above. Detailed terrain owns its
      // cells in world space, even where its silhouette leaves sky visible.
      cullBackFaces(chunk.mesh.id.startsWith("overview:"));
      const covered = coveredOverviewCells.get(chunk.mesh.id) ?? 0;
      if (covered !== coveredCells) {
        legacyGl?.uniform1ui(coveredCellsUniform, covered);
        coveredCells = covered;
      }
      const [ox, oy] = chunk.mesh.origin;
      legacyGl?.bindVertexArray(gpu.vao);
      legacyGl?.uniform1i(useMaterial, Number(Boolean(texture)));
      legacyGl?.uniform3f(
        groundAtlas,
        ox - this.origin[0],
        oy - this.origin[1],
        Number(Boolean(texture)),
      );
      if (texture) legacyGl?.bindTexture(legacyGl.TEXTURE_2D, texture.webgl);
      this.drawTriangles(gpu, first, count);
      if (texture) frameVariables.groundDraws++;
    }
    if (coveredCells) legacyGl?.uniform1ui(coveredCellsUniform, 0);
    cullBackFaces(false);
    useInteriorClip();
    legacyGl?.disable(legacyGl.STENCIL_TEST);
  }
  const drawOverlays = (overlays: StreetFrameOverlay[], countDraws = true, native = false) => {
    if (!overlays.length) return;
    useDetailNormal();
    legacyGl?.uniform1i(useMaterial, 1);
    legacyGl?.uniform1i(alphaLayer, 1);
    legacyGl?.uniform3f(groundAtlas, 0, 0, 0);
    legacyGl?.uniform1i(instanced, 0);
    legacyGl?.enable(legacyGl.BLEND);
    legacyGl?.blendFunc(legacyGl.SRC_ALPHA, legacyGl.ONE_MINUS_SRC_ALPHA);
    legacyGl?.depthMask(false);
    legacyGl?.enable(legacyGl.POLYGON_OFFSET_FILL);
    legacyGl?.polygonOffset(streetDecalDepthBias.slope, streetDecalDepthBias.constant);
    let groundStencil = false;
    if (stencil) {
      legacyGl?.stencilMask(0);
      legacyGl?.stencilFunc(legacyGl.EQUAL, groundReceiver, groundReceiver);
    }
    for (let i = 0; i < overlays.length; i++) {
      const overlay = overlays[i];
      if (native && preview && overlay.staticDecal) {
        useInteriorClip();
        const submitted = drawStaticDecals(preview, overlays, i);
        if (submitted) {
          frameVariables.groundDraws += submitted;
          i += submitted - 1;
          continue;
        }
      }
      const {
        gpu,
        first,
        count,
        texture,
        road,
        groundOnly,
        frontOnly,
        singleSided,
        layers,
        nativeLayerKey,
        terrainDecal,
        retroBlend,
        retroPrimaryUV0,
        tintMasks,
        tintMask,
        fullTint,
        alternateTint,
        ranges,
        surfaceBlend,
        propMaterial,
        clip,
        nativeMesh,
        exteriorDecal,
      } = overlay;
      const receiver = stencil && groundOnly;
      useInteriorClip(clip);
      const nativeDraw =
        native &&
        nativeMesh &&
        (exteriorDecal
          ? preview?.drawExteriorDecal(
              nativeMesh,
              first,
              count,
              texture,
              Boolean(singleSided),
              Boolean(frontOnly),
              Boolean(fullTint),
              alternateTint,
              ranges,
            )
          : layers && nativeLayerKey
            ? preview?.drawLayeredDecal(
                nativeMesh,
                first,
                count,
                Boolean(singleSided || (!nativeMesh.instances && frontOnly)),
                receiver ? "groundDecal" : frontOnly ? "frontDecal" : "decal",
                texture,
                layers,
                nativeLayerKey,
                retroBlend ?? 0,
                Boolean(retroPrimaryUV0),
                terrainDecal,
                tintMasks,
                ranges,
              )
            : preview?.draw(
                nativeMesh,
                first,
                count,
                texture,
                Boolean(singleSided),
                false,
                receiver
                  ? fullTint
                    ? "groundPaletteDecal"
                    : "groundDecal"
                  : fullTint
                    ? "paletteDecal"
                    : "decal",
                false,
                undefined,
                alternateTint,
              ));
      if (nativeDraw) {
        if (road) frameVariables.roadDecals++;
        else frameVariables.groundDraws++;
        continue;
      }
      if (native && !drawLegacyOpaque) continue;
      cullBackFaces(Boolean(singleSided));
      if (stencil && groundStencil !== groundOnly) {
        groundStencil = groundOnly;
        if (groundStencil) legacyGl?.enable(legacyGl.STENCIL_TEST);
        else legacyGl?.disable(legacyGl.STENCIL_TEST);
      }
      legacyGl?.bindVertexArray(gpu.vao);
      legacyGl?.bindTexture(legacyGl.TEXTURE_2D, texture?.webgl ?? null);
      if (layers || tintMask || surfaceBlend) {
        legacyGl?.activeTexture(legacyGl.TEXTURE2);
        legacyGl?.bindTexture(
          legacyGl.TEXTURE_2D,
          (layers?.[0] ?? tintMask ?? surfaceBlend?.control ?? null)?.webgl ?? null,
        );
        const secondary = layers?.[1] ?? surfaceBlend?.dirt;
        if (secondary) {
          legacyGl?.activeTexture(legacyGl.TEXTURE3);
          legacyGl?.bindTexture(legacyGl.TEXTURE_2D, secondary?.webgl ?? null);
        }
        legacyGl?.activeTexture(legacyGl.TEXTURE1);
      }
      legacyGl?.uniform1i(uniform("twoLayerDecal"), Number(Boolean(layers)));
      legacyGl?.uniform1i(uniform("hasDecalControl"), Number(Boolean(layers?.[1])));
      legacyGl?.uniform1i(uniform("frontOnlyDecal"), Number(Boolean(frontOnly)));
      legacyGl?.uniform1f(uniform("retroBlend"), retroBlend ?? 0);
      legacyGl?.uniform1i(uniform("retroPrimaryUV0"), Number(Boolean(retroPrimaryUV0)));
      if (tintMasks) {
        legacyGl?.activeTexture(legacyGl.TEXTURE4);
        legacyGl?.bindTexture(legacyGl.TEXTURE_2D, tintMasks[0]?.webgl ?? null);
        legacyGl?.activeTexture(legacyGl.TEXTURE5);
        legacyGl?.bindTexture(legacyGl.TEXTURE_2D, tintMasks[1]?.webgl ?? null);
        legacyGl?.activeTexture(legacyGl.TEXTURE1);
      }
      legacyGl?.uniform1i(
        uniform("decalPaletteEnabled"),
        Number(Boolean(tintMasks || tintMask || fullTint)),
      );
      if (alternateTint) legacyGl?.uniform4f(uniform("surfacePaletteAlternate"), ...alternateTint);
      if (tintMask || fullTint || alternateTint)
        legacyGl?.uniform1i(
          uniform("surfacePaletteMode"),
          alternateTint
            ? surfacePaletteMode.constant
            : fullTint
              ? surfacePaletteMode.full
              : surfacePaletteMode.mask,
        );
      if (surfaceBlend)
        legacyGl?.uniform1f(uniform("surfaceDecalReciprocal"), surfaceBlend.reciprocal);
      legacyGl?.uniform1i(instanced, gpu.instanceMode);
      if (propMaterial) bindPropMaterial(propMaterial);
      this.drawTriangles(gpu, first, count, ranges);
      if (propMaterial) legacyGl?.uniform2f(propState, 0, 0);
      if (tintMasks || tintMask || fullTint) legacyGl?.uniform1i(uniform("decalPaletteEnabled"), 0);
      if (tintMask || fullTint || alternateTint)
        legacyGl?.uniform1i(uniform("surfacePaletteMode"), surfacePaletteMode.disabled);
      if (alternateTint) legacyGl?.uniform4f(uniform("surfacePaletteAlternate"), 0, 0, 0, 0);
      if (surfaceBlend) legacyGl?.uniform1f(uniform("surfaceDecalReciprocal"), 0);
      if (countDraws) {
        if (road) frameVariables.roadDecals++;
        else frameVariables.groundDraws++;
      }
    }
    cullBackFaces(false);
    useInteriorClip();
    if (groundStencil) legacyGl?.disable(legacyGl.STENCIL_TEST);
    legacyGl?.disable(legacyGl.POLYGON_OFFSET_FILL);
    legacyGl?.depthMask(true);
    legacyGl?.disable(legacyGl.BLEND);
  };
  // Shade only sky samples left uncovered by the opaque pass, before
  // decals and water can blend against or sample the background.
  if (gl && rendererReview.opaque) endOpaque(gl);
  this.occlusionReview?.end(
    camera,
    visible,
    this.cache,
    canSampleOcclusion && !settling && !uploads,
    redraw,
  );
  if (validGarageDepth && !garageDepthReady()) {
    this.clearGarageDepthProof();
    redraw?.();
  } else if (
    validGarageDepth &&
    rendererReview.garageStreaming &&
    !this.garageDeparture.departed &&
    !this.solidStreamPlan
  ) {
    this.reportOccludingDepth(camera, validGarageDepth.tiles, validGarageDepth.draws, true);
  }
  if (
    validGarageMotion &&
    !(activeGarageProof === validGarageMotion
      ? garageDepthReady()
      : retainsStreetSolidDepth(validGarageMotion.draws, preview?.submittedSolidOccluders() ?? []))
  ) {
    this.garageMotionProof = undefined;
    redraw?.();
  }
  if (
    solidStream &&
    this.solidStreamPlan === solidStream &&
    !(solidStream.draws === pendingSolidProof?.draws
      ? cameraDepthReady()
      : retainsStreetSolidDepth(solidStream.draws, preview?.submittedSolidOccluders() ?? []))
  )
    this.invalidateStreamingDepth();
  if (
    validStockOcclusion &&
    priorOcclusion?.solidProof &&
    this.opaqueOcclusion === priorOcclusion &&
    !cameraDepthReady()
  ) {
    this.opaqueOcclusion = undefined;
    redraw?.();
  }
  preview?.captureFocusCutouts();
  const stockDepth = !garageShell && !cameraSolidOcclusion && !rendererReview.solidDepthStreaming;
  const reclaimFrame = preview?.objectTextureReclaimFrame;
  const sampleOcclusion =
    !moving &&
    (!validOcclusion || ((needsSpanProof || needsStreamingProof) && !settling && !uploads));
  if (preview && (sampleOcclusion || cutoutDraws?.size) && redraw) {
    const solidFrame = this.solidOcclusionFrame;
    const leaseRenderer = preview;
    preview.sampleOpaqueOcclusion((tiles, draws) => {
      if (this.reflectionMaterials !== occlusionMaterials) return;
      if (
        cutoutDraws &&
        this.visibilityPlan === visibility &&
        sameStreetOcclusionView(camera, this.focusView) &&
        this.webgpuPreview === leaseRenderer
      ) {
        // A partial proof is never stable. Once the view settles we capture
        // fresh depth and check the additional off-centre texture samples.
        const stable = !moving && !settling && !uploads && !this.loading;
        const hits = this.matchFocusCutouts(
          camera,
          visible,
          cutoutDraws,
          tiles,
          !stable && paceStreetTextureSelection(this),
          occluded,
        );
        const previous =
          this.focusCutoutProof?.plan === visibility ? this.focusCutoutProof.hits : [];
        this.focusCutoutProof = {
          plan: visibility,
          camera,
          materials: occlusionMaterials,
          stable,
          hits,
        };
        if (
          hits.some((hit, index) => hit?.span !== previous[index]?.span) ||
          previous.some((hit, index) => hit?.span !== hits[index]?.span)
        ) {
          this.textureSelectionDirty = true;
          redraw();
        }
      }
      // A late sample belongs to the pixel grid on which its depth was recorded.
      if (!sampleOcclusion || (this.focusView?.roll ?? 0) !== (camera.roll ?? 0)) return;
      if (tiles.solid || rendererReview.solidDepthStreaming || garageShell) {
        const current = this.solidOcclusionFrame;
        if (
          !current ||
          !solidFrame ||
          current.width !== tiles.width ||
          current.height !== tiles.height ||
          !sameStreetOcclusionView(solidFrame.camera, current.camera)
        )
          return;
      }
      if (garageShell) {
        // Unrelated textures and geometry invalidate the visibility plan
        // without changing which opaque surfaces protect the garage.
        const occludes = streetGarageOccluder(camera, tiles);
        if (
          this.garageDepthProof ||
          !draws?.length ||
          !occludes ||
          !garageShell.every((mesh) => this.chunks.get(mesh.id)?.mesh === mesh) ||
          !leaseRenderer.retainsGarageShell(garageShell, draws) ||
          !retainsStreetSolidDepth(draws, leaseRenderer.submittedSolidOccluders())
        )
          return;
        const confirmedSolid = streetConfirmedSolidDepth(tiles);
        this.garageDepthProof = {
          camera,
          width: tiles.width,
          height: tiles.height,
          tiles,
          draws,
          covered: isGarageViewCovered(tiles),
          occludes,
          spanOccludes: confirmedSolid
            ? streetOpaqueOccluder(camera, { ...tiles, solid: confirmedSolid }, true)
            : undefined,
          hiddenByChunk: new WeakMap(),
          hiddenBySpan: new WeakMap(),
        };
        if (rendererReview.garageMotionOcclusion && !this.garageMotionProof) {
          const proxy = garageShell.find((mesh) => mesh.id === streetGarageDepthOwners[1]);
          const motion = proxy && prepareGarageMotionOcclusion(proxy, draws, camera);
          this.garageMotionProof = motion && { ...motion, hiddenByChunk: new WeakMap() };
        }
        if (rendererReview.garageStreaming && !this.garageDeparture.departed) {
          if (rendererReview.garageStreamingHandoff) this.garageDeparture.noteProof();
          this.reportOccludingDepth(camera, tiles, draws, true);
        }
        this.textureSelectionDirty = true;
        redraw();
        return;
      }
      if (
        this.visibilityPlan !== visibility ||
        (stockDepth && leaseRenderer.objectTextureReclaimFrame !== reclaimFrame)
      )
        return;
      const lease =
        tiles.solid &&
        draws?.length &&
        retainsStreetSolidDepth(draws, leaseRenderer.submittedSolidOccluders())
          ? draws
          : undefined;
      const solid = lease ? streetConfirmedSolidDepth(tiles) : undefined;
      const streamSolid =
        rendererReview.solidDepthStreaming &&
        (!rendererReview.occlusionStreamPriority || this.streamShadowAxes !== undefined)
          ? solid
          : undefined;
      // The current-frame selector does not run on rolled views.
      // Keep its fallback independent of any previous streaming hint.
      if (rendererReview.onlyOpaqueSelection && camera.roll) this.invalidateStreamingDepth();
      else
        this.reportOccludingDepth(
          camera,
          { ...tiles, solid: streamSolid },
          streamSolid ? lease : undefined,
        );
      if (validStockOcclusion && needsStreamingProof && !needsSpanProof) {
        // A streaming-only readback should not replace an existing camera
        // proof, including when the solid sampler was temporarily busy.
        if (!streamSolid && this.streamShadowAxes !== undefined) redraw();
        return;
      }
      const solidProof =
        cameraSolidOcclusion && solid && lease
          ? {
              draws: lease,
              owners: new Set(lease.map(({ owner }) => owner)),
              occludes: streetOpaqueOccluder(camera, { ...tiles, solid }, true),
            }
          : undefined;
      const solidOwners = solidProof?.owners;
      const hidden = new Set<Chunk>();
      // A delayed snapshot cannot prove that every supporting draw is
      // still resident. Keep the sample for streaming and focus only.
      if (!rendererReview.onlyOpaqueSelection) {
        const occludes = rendererReview.solidDepthOcclusion
          ? streetConfirmedObjectOccluder(camera, tiles, solid)
          : streetOpaqueOccluder(camera, { ...tiles, solid: undefined });
        const lodParticipants = rendererReview.solidDepthOcclusion
          ? streetOcclusionLodParticipants(visibility)
          : undefined;
        for (const chunk of visibility.visible) {
          const { kind } = chunk.mesh;
          if (
            (kind === "structure" || kind === "prop" || kind === "foliage" || kind === "skyline") &&
            (!rendererReview.solidDepthOcclusion || streetHasStaticOcclusionBounds(chunk.mesh)) &&
            !lodParticipants?.has(chunk) &&
            !solidOwners?.has(chunk.mesh.id) &&
            occludes?.(chunk.bounds)
          )
            hidden.add(chunk);
        }
      }
      if (hidden.size < streetWebgpuOcclusion.minimumHiddenChunks) {
        if (settling || uploads) return;
        hidden.clear();
      }
      const hiddenSpans =
        rendererReview.spanDepthOcclusion &&
        needsSpanProof &&
        !settling &&
        !uploads &&
        !this.loading
          ? new Map<Chunk, Uint8Array>()
          : undefined;
      if (hiddenSpans && solidProof) {
        for (const chunk of visibility.visible) {
          if (hidden.has(chunk) || solidOwners?.has(chunk.mesh.id)) continue;
          const mask = hiddenOpaqueSpans(chunk, solidProof.occludes);
          if (mask) hiddenSpans.set(chunk, mask);
        }
      }
      // An empty result can cache the camera without tracking every support
      // draw again. Streaming has its own proof and validates it separately.
      const retainSolidProof =
        solidProof &&
        (hidden.size ||
          hiddenSpans?.size ||
          (rendererReview.solidDepthOcclusion &&
            water.some(({ mesh }) => {
              const chunk = this.chunks.get(mesh.id);
              return chunk?.mesh === mesh && solidProof.occludes(chunk.bounds);
            })));
      this.opaqueOcclusion = {
        plan: visibility,
        camera,
        materials: occlusionMaterials,
        width: tiles.width,
        height: tiles.height,
        hidden,
        hiddenSpans,
        solidProof: retainSolidProof ? solidProof : undefined,
      };
      if (hidden.size || hiddenSpans?.size || this.textureView?.cameraOcclusion) {
        redraw();
      }
    }, !sampleOcclusion);
  }
  if (drawLegacyOpaque) drawSky?.();
  preview?.drawSky();
  drawOverlays(overlays, true, true);
  preview?.drawFoliageEdges();
  const ocean = aboveOcean && water.some((entry) => entry.ocean);
  const aerialBackdrop = ocean && !frameVariables.animateWater && this.flightTerrain;
  const waveWind = lighting?.oceanBeaufort;
  const coastalSpectrum =
    ocean &&
    preview &&
    !simplifiedWater &&
    frameVariables.animateWater &&
    rendererReview.oceanCompute;
  const nativeOcean =
    (aerialBackdrop || coastalSpectrum) && waveWind !== undefined && this.oceanWaves?.available;
  const oceanPhase = nativeOcean
    ? this.oceanWaves?.update(time, waveWind!, allowWaterReplay, !aerialBackdrop)
    : undefined;
  const useWaterDepthProof =
    waterDepthProof !== undefined &&
    (this.garageDepthProof === waterDepthProof ||
      this.opaqueOcclusion?.solidProof === waterDepthProof);
  // Only occlusion-proved receivers may be dropped from the camera water passes.
  const reflectionReceiversHidden =
    useWaterDepthProof && water.length > 0 && water.every((entry) => entry.coveredByOpaqueDepth);
  if (reflectionReceiversHidden) preview?.invalidateWaterReflection();
  const reflectionRequest =
    ocean &&
    !simplifiedWater &&
    frameVariables.animateWater &&
    lighting &&
    !reflectionReceiversHidden &&
    !this.loading &&
    z - seaLevel < reflectionSettings.maximumHeightMeters
      ? {
          plane: seaLevel,
          now: time,
          moving,
          revision: `${this.shadowRevision}:${this.reflectionMaterials}`,
          packets: () => this.waterReflectionPackets(camera, seaLevel, visibility.visible),
        }
      : undefined;
  preview?.drawContactShadows(this.shadowRevision, moving, this.loading, settling || uploads > 0);
  if (preview?.usesFoliageRayShadows && !this.loading)
    preview.drawFoliageRayShadows(this.shadowRevision, moving, () => this.chunks.values());

  if (preview) {
    const packets = preview.waterPackets.prepare(
      water,
      useWaterDepthProof,
      rendererReview.waterHeightCoverage,
      this.terrainTextures,
    );
    if (packets.length)
      preview.drawWater(
        packets,
        Boolean(
          !simplifiedWater && ocean && (frameVariables.animateWater || aerialBackdrop) && lighting,
        ),
        aerialBackdrop,
        seaLevel,
        oceanPhase,
        reflectionRequest,
      );
  }
  const nativeUploadPending = preview?.present();
  // Urgent reclamation can remove a surface that supplied opaque depth.
  // Revisit the affected camera and streaming decisions on the next draw.
  if (stockDepth && preview?.objectTextureReclaimFrame !== reclaimFrame) {
    this.opaqueOcclusion = undefined;
    if (!this.solidStreamPlan) this.invalidateStreamingDepth();
  }
  if (this.meshDebugEnabled)
    this.meshDebugFrame = { plan: visibility, occluded: verifiedHidden ?? occluded };
  const nativeColor = Boolean(preview);
  if (preview?.takeShadowRetry()) this.shadowRevision++;
  const nativeReloadDelay = this.requestNativeTextureReloads();
  let depthTexture: WebGLTexture | undefined;
  const readSceneDepth = (rows?: number) => (depthTexture ??= this.sceneDepth?.capture(rows));
  if (!nativeColor && program && lighting && !this.loading)
    this.contactShadows?.paint(
      camera,
      lighting,
      this.shadowRevision,
      moving,
      program,
      readSceneDepth,
    );
  const waterView =
    !nativeColor && (frameVariables.animateWater || nativeOcean) && !moving
      ? [...eye, yaw, pitch, aspect, fov, this.shadowRevision].join(",")
      : "";
  const cacheWater =
    allowWaterReplay &&
    waterView &&
    !this.loading &&
    !settling &&
    !this.pendingBoxes.size &&
    !waterOverlays.some((overlay) => overlay.groundOnly) &&
    this.waterVisibility?.key === waterView &&
    this.waterVisibility.visible;
  const opaqueFrame =
    gl && cacheWater && program
      ? (this.frameSnapshot ??= new StreetFrameSnapshot(gl)).capture(program)
      : undefined;
  if (opaqueFrame) readSceneDepth();
  const drawWaterPass = (replaying = false) => {
    const backdrop = uniform("hasWaterBackdrop");
    const phase =
      replaying && nativeOcean
        ? this.oceanWaves?.update(performance.now(), waveWind!, allowWaterReplay)
        : oceanPhase;
    const hasOceanWaves = Boolean(this.oceanWaves?.bind(phase, uniform));
    legacyGl?.uniform1i(uniform("hasOceanWaves"), Number(hasOceanWaves));
    const reflection = uniform("hasWaterReflection");
    legacyGl?.uniform1f(uniform("waterReflectionPlane"), seaLevel);
    legacyGl?.uniform1i(
      reflection,
      Number(
        Boolean(
          reflectionRequest &&
          lighting &&
          this.waterReflection?.update(
            camera,
            reflectionRequest.revision,
            lighting,
            time,
            moving,
            uniform,
            () => this.paintWaterReflection(reflectionRequest.packets(), uniform),
          ),
        ),
      ),
    );
    let captured = 0;
    // Aerial shallows still need the wet-seabed composite when their water
    // is outside the near animation range.
    if (ocean && (frameVariables.animateWater || aerialBackdrop) && this.lightingMaterials) {
      if (opaqueFrame && this.waterBackdropSupported) {
        legacyGl?.activeTexture(legacyGl.TEXTURE0 + streetWaterBackdropUnit);
        legacyGl?.bindTexture(legacyGl.TEXTURE_2D, opaqueFrame.texture);
        legacyGl?.uniform1i(uniform("waterBackdrop"), streetWaterBackdropUnit);
        legacyGl?.uniform2f(uniform("waterViewport"), opaqueFrame.width, opaqueFrame.height);
        legacyGl?.activeTexture(legacyGl.TEXTURE1);
        captured = opaqueFrame.height;
      } else if (!replaying) captured = this.captureWaterBackdrop(pitch, fov, uniform);
    }
    const depth = captured ? readSceneDepth(captured) : undefined;
    legacyGl?.uniform1i(backdrop, Number(captured > 0 && (!aerialBackdrop || Boolean(depth))));
    legacyGl?.uniform1i(uniform("waterBackdropNeedsBottom"), Number(aerialBackdrop));
    legacyGl?.uniform1i(uniform("hasWaterSceneDepth"), Number(Boolean(depth)));
    if (depth) {
      legacyGl?.activeTexture(legacyGl.TEXTURE5);
      legacyGl?.bindTexture(legacyGl.TEXTURE_2D, depth);
      legacyGl?.activeTexture(legacyGl.TEXTURE1);
    }
    useDetailNormal();
    const waveTexture = uniform("hasWaveTexture");
    const waveMaterials = this.lightingMaterials ? this.waterMaterials : undefined;
    if (this.lightingMaterials) {
      legacyGl?.activeTexture(legacyGl.TEXTURE11);
      if (!waveMaterials?.bump) this.waveTexture ??= gl ? createStreetWaveTexture(gl) : undefined;
      const bump = waveMaterials?.bump ?? this.waveTexture;
      if (bump) legacyGl?.bindTexture(legacyGl.TEXTURE_2D, bump);
      if (waveMaterials?.foam) {
        legacyGl?.activeTexture(legacyGl.TEXTURE4);
        legacyGl?.bindTexture(legacyGl.TEXTURE_2D, waveMaterials.foam);
      }
      legacyGl?.activeTexture(legacyGl.TEXTURE1);
    }
    legacyGl?.uniform1i(
      waveTexture,
      Number(this.lightingMaterials && Boolean(waveMaterials?.bump || this.waveTexture)),
    );
    legacyGl?.uniform1i(uniform("hasAuthoredWaterBump"), Number(Boolean(waveMaterials?.bump)));
    legacyGl?.uniform1i(uniform("hasWaterFoam"), Number(Boolean(waveMaterials?.foam)));
    const optics = this.lightingMaterials ? this.waterOptics : undefined;
    legacyGl?.uniform1i(
      uniform("hasWaterOptics"),
      Number(Boolean(optics?.scattering && optics?.extinction)),
    );
    if (optics?.scattering && optics.extinction) {
      legacyGl?.uniform4fv(uniform("waterOpticsBounds"), optics.source.bounds);
      legacyGl?.activeTexture(legacyGl.TEXTURE2);
      legacyGl?.bindTexture(legacyGl.TEXTURE_2D, optics.scattering);
      legacyGl?.activeTexture(legacyGl.TEXTURE3);
      legacyGl?.bindTexture(legacyGl.TEXTURE_2D, optics.extinction);
      legacyGl?.activeTexture(legacyGl.TEXTURE1);
    }
    const region = optics ? this.waterTileRegion : undefined;
    legacyGl?.uniform1i(
      uniform("hasWaterTileRegion"),
      Number(Boolean(region?.scattering && region?.extinction)),
    );
    if (region?.scattering && region.extinction) {
      legacyGl?.uniform4fv(uniform("waterTileBounds"), region.source.bounds);
      legacyGl?.activeTexture(legacyGl.TEXTURE6);
      legacyGl?.bindTexture(legacyGl.TEXTURE_2D, region.scattering);
      legacyGl?.activeTexture(legacyGl.TEXTURE7);
      legacyGl?.bindTexture(legacyGl.TEXTURE_2D, region.extinction);
      legacyGl?.activeTexture(legacyGl.TEXTURE1);
    }
    legacyGl?.uniform1i(useMaterial, 0);
    legacyGl?.uniform1i(alphaLayer, 0);
    legacyGl?.uniform1i(uniform("frontOnlyDecal"), 0);
    const drawWater = ({ gpu, first, count, ranges, clip }: (typeof water)[number]) => {
      useInteriorClip(clip);
      legacyGl?.bindVertexArray(gpu.vao);
      legacyGl?.uniform1i(instanced, gpu.instanceMode);
      this.drawTriangles(gpu, first, count, ranges);
    };
    // Resolve the closest surface first so overlapping ocean and authored
    // water do not each tint the same background.
    const depthOnly = uniform("waterDepthOnly");
    legacyGl?.uniform1i(depthOnly, 1);
    legacyGl?.colorMask(false, false, false, false);
    for (const entry of water) drawWater(entry);
    legacyGl?.colorMask(true, true, true, true);
    legacyGl?.uniform1i(depthOnly, 0);
    legacyGl?.depthFunc(legacyGl.EQUAL);
    legacyGl?.depthMask(false);
    if (stencil) {
      legacyGl?.enable(legacyGl.STENCIL_TEST);
      legacyGl?.stencilMask(waterStencil);
      legacyGl?.stencilFunc(legacyGl.EQUAL, 0, waterStencil);
      legacyGl?.stencilOp(legacyGl.KEEP, legacyGl.KEEP, legacyGl.INVERT);
    }
    legacyGl?.enable(legacyGl.BLEND);
    legacyGl?.blendFunc(legacyGl.SRC_ALPHA, legacyGl.ONE_MINUS_SRC_ALPHA);
    const checking = this.beginWaterVisibility(waterView);
    const archiveMedium = uniform("archivedInlandMedium");
    const pauseMapOpticalDepth = uniform("pauseMapOpticalDepth");
    for (const entry of water) {
      if (entry.ocean) continue;
      legacyGl?.uniform1i(
        pauseMapOpticalDepth,
        Number(Boolean(entry.mesh.pauseMapWater && entry.mesh.appearance)),
      );
      const { mesh, first, count, clip } = entry,
        parts =
          !clip && !mesh.instances && first === 0 && count === mesh.indices.length
            ? mesh.inlandWater?.parts
            : undefined;
      if (!parts?.some((part) => part.maps?.archiveMedium)) {
        legacyGl?.uniform1i(archiveMedium, 0);
        drawWater(entry);
        continue;
      }
      for (const part of parts) {
        legacyGl?.uniform1i(archiveMedium, Number(Boolean(part.maps?.archiveMedium)));
        drawWater({ ...entry, first: part.first, count: part.count });
      }
    }
    legacyGl?.uniform1i(archiveMedium, 0);
    legacyGl?.uniform1i(pauseMapOpticalDepth, 0);
    for (const entry of water) if (entry.ocean) drawWater(entry);
    useInteriorClip();
    if (legacyGl && checking) legacyGl.endQuery(legacyGl.ANY_SAMPLES_PASSED_CONSERVATIVE);
    legacyGl?.disable(legacyGl.BLEND);
    if (stencil) legacyGl?.disable(legacyGl.STENCIL_TEST);
    legacyGl?.depthMask(true);
    legacyGl?.depthFunc(legacyGl.LESS);
    legacyGl?.uniform1i(backdrop, 0);
    legacyGl?.uniform1i(reflection, 0);
    legacyGl?.uniform1i(uniform("hasOceanWaves"), 0);
  };
  if (fadeEnd) legacyGl?.uniform3f(vegetationRange, 0, 0, 0);
  if (cropFadeEnd) legacyGl?.uniform2f(cropChildRange, 0, 0);
  if (nativeColor) {
    if (this.waterQuery) legacyGl?.deleteQuery(this.waterQuery.query);
    this.waterQuery = undefined;
    this.waterVisibility = undefined;
  } else {
    if (water.length) drawWaterPass();
    drawOverlays(waterOverlays);
  }
  if (opaqueFrame && depthTexture) {
    this.waterFrame = {
      depth: depthTexture,
      draw: () => {
        drawWaterPass(true);
        drawOverlays(waterOverlays, false);
        return this.waterVisibility?.key !== waterView || this.waterVisibility.visible;
      },
    };
  }
  if (!nativeColor) this.paintPending(inView, eye, uniform);
  this.trimMeshCache(visibleCount, visibleBytes);
  // A water chunk can intersect the camera bounds while a building covers
  // every water pixel. Skip the idle animation cost until the view changes.
  const animated = Boolean(
    (frameVariables.animateWater || (nativeOcean && this.oceanWaves?.available)) &&
    (nativeColor
      ? preview?.hasNativeWaterFrame
      : !(waterView && this.waterVisibility?.key === waterView && !this.waterVisibility.visible)),
  );
  const planDelay = this.textureSelectionDirty
    ? Math.max(1, planInterval - (time - (this.textureView?.time ?? time)))
    : Infinity;
  const nextTextureDelay = Math.min(
    nativeUploadPending ? 1 : Infinity,
    planDelay,
    nativeReloadDelay ?? Infinity,
  );
  const textureDelay = Number.isFinite(nextTextureDelay) ? nextTextureDelay : undefined;
  this.collectingLegacyTerrainDraws = false;
  return {
    draws: frameVariables.draws,
    textured: frameVariables.textured,
    groundDraws: frameVariables.groundDraws,
    detailDraws,
    navigationDraws,
    roadDraws: frameVariables.roadDraws,
    roadDecals: frameVariables.roadDecals,
    terrainDraws: frameVariables.terrainDraws,
    vegetationDraws: frameVariables.vegetationDraws,
    settling:
      settling || Boolean(preview?.needsDirectionalAmbientFrame || preview?.needsMaterialFrame),
    textureDelay,
    animateWater: animated,
  };
}
