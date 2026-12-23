import {
  appendGrassMaterial,
  grassStaticMaterial,
  grassWindMaterial,
} from "./street-grass-material";
import { encodeFacingGrass } from "./street-facing-grass";
import { appendBatchTint, readBatchSurface } from "./street-batch-material";
import { appendLayeredBatch, readLayeredBatch } from "./street-layered-batch";
import { appendTerrainDecal } from "./street-terrain-decal";
import { fitBladeCards } from "../foliage/street-blade-cards";
import {
  readStreetInlandWaterMaps,
  type StreetInlandWaterPart,
} from "../water/street-inland-water";
import { streetInlandWater } from "../water/street-water-constants";
import {
  projectedRoadEffect,
  roomMaterialLayouts,
  streetSkylineMaterial,
  standardDecalEffect,
  layeredGroundEffect,
  staticTwoLayerEffect,
  vehiclePropPaintEffect,
  vehiclePropPaintEffects,
  vehiclePropPaintNormal,
  unresolvedVehiclePaintMaterial,
  emissiveLightmapEffect,
  emissivePaletteEffect,
  windDecalEffect,
  treeWindCutout,
  foliageSpecBindingHash,
  grassBatchWindEffect,
  grassBatchTint,
  grassBatchFacingWindEffect,
  streetBladeAtlas,
  standardPaletteEffect,
  propBatchRegionTint,
  groundSurfaceDecalEffect,
  diffuseBindingHash,
  materialBBindingHash,
  layerOneDiffuseBindingHash,
  layerTwoDiffuseBindingHash,
  opaqueMaterialBTexture,
  neutralSurfaceNormalTexture,
  decalBlendEffect,
  propDecalBlendEffect,
  layeredPropDecalEffect,
  layeredObjectDecalEffect,
  controlledLayeredDecalEffect,
  retroDecalEffect,
  immersedDecalEffect,
  layeredSurfaceDecals,
  standardAlphaEffect,
  exteriorGlassEffects,
  exteriorGlassMaterial,
  luminousSurfaceEffects,
  dirtEffect,
  pxmGroundDirtEffect,
  standardGroundEffect,
  twoSidedDirtEffect,
  clothDirtEffect,
  batchDirtEffect,
  windClothEffect,
  dualLayerPropEffect,
  retroreflectionDirtEffect,
  layeredPavementEffect,
  staticPropMaterialLayout,
  signBackingEffect,
  signGlyphEffect,
  layeredSignGlyphEffect,
  layeredRoadSignEffect,
  propSignGlyphEffect,
  runtimeSignEffect,
  tintedClothEffect,
  reflectedDiffuseEffects,
  groundBlendDecalEffect,
  terrainGroundDecalEffect,
  surfaceOpacityEffects,
  objectDecalEffects,
  objectDirtEffects,
  layeredGroundEffects,
  uv3LandscapeEffect,
  spxUV3LandscapeEffect,
  fixedUVLandscapeEffect,
  terrainLodTwoLayerDiffuse,
  singleSidedLandscapeEffects,
  uberGroundEffect,
  uberGroundEffects,
  unrecognizedPackedGroundEffect,
  reflectedGroundDecals,
  roadDiffuseDecals,
  vertexBlendedGroundEffect,
  vertexBlendedUv3GroundEffect,
  parallaxUv3GroundEffect,
  terrainSectorWeightChannel,
  terrainParallaxControls,
  terrainSurfaceNormal,
  sectorBlendedGroundEffect,
  dpmUberGroundEffect,
  standaloneDpmGroundEffects,
  layerOneMaterialABindingHash,
  layerTwoMaterialABindingHash,
  normalBindingHash,
  signGlyphBindingHash,
  waterCausticsTexture,
  groundBlendDecalLayout,
} from "../materials/street-material-constants";
import { view } from "../../archives/archive";
import type { Bounds } from "../../map/native-spatial";
import { roadBridgeDrawable } from "../world/street-lod";
import {
  signGlyphPrefix,
  standardPaletteMaterial,
  terrainTexturePrefix,
  type TerrainLayers,
} from "../terrain/street-terrain-material";
import { packLocalDpmTriangles, sectorTerrainPage } from "../terrain/street-dynamic-terrain";
import type { Placement } from "./street-placement";
import { treeWindLayout } from "../foliage/street-wind-constants";
import { appendRuntimeSign } from "./street-drawable-sign";
import { nativePaletteMaterial, nativeRegionTintMaterial } from "../foliage/street-vegetation";
import { drawableBlocks } from "./street-drawable-resource.disk";
import { streetTerrainMaterial } from "./street-drawable-constants";
import {
  type DrawableName,
  drawableNameReference,
  indexedRootShape,
  type IndexedPartGroup,
  indexedPartGroup,
  descriptorParts,
  materialOrdinals,
  implicitMaterialOrdinals,
  partStreamReferences,
  authoredWaterEffects,
} from "./street-drawable-format";
import type { Vec3, AppearanceBuilder, StreetPlantSurface } from "./street-mesh-types";
import {
  colorBinding,
  reflectedColorBinding,
  sharedDecalDiffuse,
  dpmUv3WeightMask,
  terrainLayers,
  twoLayerDecal,
  structureDecals,
  readTreeWindCutout,
  readGrassCoverageGain,
  readGrassNormalParameters,
  roadLayers,
  elevatedRoadDrawable,
  readTreeWindBumpStrength,
  readTreeGrazingRoughness,
} from "./street-mesh-layer-materials";
import { pointer, system, graphics, systemReference } from "./street-drawable-pointers";
import {
  appendGeometry,
  materialUVCoordinates,
  normalStream,
  placedNormalWords,
  terrainTangentStream,
  materialVertexChannels,
  hasTerrainSectorWeight,
  dynamicTangentStream,
  readVehiclePropPaintNormalStrength,
} from "./street-drawable-vertices";
import {
  appendSectorTerrainPage,
  appendDynamicTerrain,
  roadControlOrigin,
  fullTerrainSectorProjection,
} from "./street-drawable-terrain";
import {
  appendTerrainLodDiffuse,
  vertexPaletteColors,
  colorChannel,
  readStaticPropMaterial,
  staticMaterialLayers,
  readLayeredRoadSign,
  readSurfacePalette,
  readInstanceSurfacePalette,
  readRoomMaterial,
  propMaterialLayers,
  propDecalPaletteIsOpaque,
  readSurfaceDecalBlend,
  standardDecalTint,
  terrainDecalTint,
  hasZeroDecalColorOpacity,
} from "./street-drawable-materials";
import { uvStream, packedVertexColor } from "./street-drawable-vertices";
import { readSpxUv3Static, spxUv3SharedLayers } from "./street-spx-uv3-static";

export function appendDrawable(
  { metadata, gpu }: Awaited<ReturnType<typeof drawableBlocks>>,
  drawable: DrawableName,
  expectedCount: number,
  pieceCount: number,
  placement: Placement,
  origin: Vec3,
  material: number,
  vertices: number[],
  indices: number[],
  singleMaterial = false,
  appearance?: AppearanceBuilder,
  geometry?: number[] | IndexedPartGroup,
  geometryDescriptor?: number,
  ground?: boolean,
  withColors = true,
  groundFallback?: string,
  inlandWater?: { parts: StreetInlandWaterPart[]; uv: number[] },
) {
  const data = view(metadata);
  const ref = drawableNameReference(metadata, drawable);
  if (ref < 0) throw new Error("Tunnel drawable name reference is missing.");
  const model = pointer(data, ref - 0x98, system, 28),
    count = data.getUint16(model + 24, true);
  // The LOD list can hold several material-bearing models at one detail
  // level. The first descriptor alone describes only one piece of the group.
  const group = Array.isArray(geometry) ? undefined : geometry;
  let geometryParts = Array.isArray(geometry) ? geometry : undefined;
  const firstIndex = indices.length;
  const authored =
    group ??
    (!geometryParts &&
    (appearance?.coarseGeometry ||
      indexedRootShape(drawable) ||
      (typeof drawable !== "string" && drawable.drawable !== undefined))
      ? indexedPartGroup(
          data,
          ref,
          appearance?.coarseGeometry,
          material === streetTerrainMaterial ? "all" : "camera",
        )
      : undefined);
  if (authored) geometryParts = authored.parts;
  else if (!geometryParts && geometryDescriptor !== undefined)
    geometryParts = descriptorParts(data, geometryDescriptor, count);
  if (!pieceCount) pieceCount = geometryParts?.length ?? data.getUint16(model + 26, true);
  if (!count || count > 512 || !pieceCount || pieceCount > 512)
    throw new Error("Invalid street drawable part count.");
  const rows = pointer(data, model + 16, system, (count + (geometryParts ? 0 : pieceCount)) * 8);
  const pieces = rows + count * 8;
  const ordinals =
    !appearance && !inlandWater
      ? []
      : authored
        ? authored.ordinals
        : geometryParts
          ? geometryDescriptor === undefined
            ? []
            : materialOrdinals(data, geometryDescriptor, geometryParts, count)
          : implicitMaterialOrdinals(data, ref, pieces, pieceCount, count);
  if (expectedCount && count !== expectedCount)
    throw new Error("Unexpected street drawable part count.");
  const hasRoadMaterials = ground === undefined && Boolean(appearance?.road);
  for (let piece = 0; piece < pieceCount; piece++) {
    const entry = pieces + 8 * piece;
    if (!geometryParts && data.getBigUint64(entry, true) === 0n) continue;
    const part = geometryParts?.[piece] ?? pointer(data, entry, system, 0x48);
    const [vertexRef, indexRef] = partStreamReferences(data, part);
    const v = pointer(data, vertexRef, graphics, 0x80, gpu.byteLength);
    const i = pointer(data, indexRef, graphics, 12, gpu.byteLength);
    const first = indices.length,
      base = vertices.length / 4;
    const ordinal = ordinals[piece] ?? (geometryParts ? undefined : piece);
    const binding =
      !appearance || ordinal === undefined || ordinal >= count
        ? -1
        : systemReference(data, rows + ordinal * 8, 61);
    const effect = binding < 0 ? 0 : data.getUint32(binding, true);
    const bucket = binding < 0 ? 0 : data.getUint8(binding + 57);
    // This deferred light projection samples the screen normal and contributes
    // to lighting. Drawing its proxy as opaque color hides the receiver.
    if (effect === emissiveLightmapEffect && bucket === 1) continue; // standard_emissive_lightmap_v2
    if (effect === runtimeSignEffect && bucket === 2) {
      const table = systemReference(data, binding + 8, 8),
        constants = systemReference(data, table, 0x44);
      // The local slot is a mask. With the mask disabled, the deferred pass
      // uses its runtime glyph layout for all visible color and coverage.
      if (constants >= 0 && data.getFloat32(constants + 0x40, true) === 0) {
        if (
          withColors &&
          appearance?.signFont &&
          placement.signLabel &&
          data.getUint32(constants + 0x3c, true) === 0
        )
          appendRuntimeSign(
            gpu,
            v,
            i,
            placement,
            origin,
            material,
            vertices,
            indices,
            appearance,
            appearance.signFont,
          );
        continue;
      }
    }
    const waterPart = appearance?.mixedWater && authoredWaterEffects.has(effect);
    const roomLayout =
      appearance &&
      withColors &&
      singleMaterial &&
      ground === undefined &&
      bucket === 0 &&
      (material === 66 || material === streetSkylineMaterial.aggregate)
        ? roomMaterialLayouts.get(effect)
        : undefined;
    const surface =
      roomLayout !== undefined ||
      (material === 66 && ground === undefined && exteriorGlassEffects.has(effect))
        ? exteriorGlassMaterial
        : material === 66 && ground === undefined && luminousSurfaceEffects.has(effect)
          ? 78
          : material + (singleMaterial ? 0 : piece);
    appendGeometry(gpu, v, i, waterPart ? 67 : surface, placement, origin, vertices, indices);
    if (inlandWater) {
      const waterOrdinal = ordinals[piece] ?? (count === 1 ? 0 : undefined);
      const waterBinding =
        waterOrdinal === undefined ? -1 : systemReference(data, rows + waterOrdinal * 8, 8);
      const maps =
        waterBinding >= 0 && data.getUint32(waterBinding, true) === streetInlandWater.effect
          ? readStreetInlandWaterMaps(
              data,
              waterBinding,
              (at, size) => systemReference(data, at, size),
              (slot) => colorBinding(data, waterBinding, slot),
            )
          : undefined;
      const vertexCount = vertices.length / 4 - base;
      const uv =
        maps?.height.enabled && maps.height.texture
          ? materialUVCoordinates(gpu, v, vertexCount, streetInlandWater.reflection.uv0Descriptor)
          : undefined;
      inlandWater.parts.push({
        first,
        count: indices.length - first,
        maps,
        hasHeightUV: uv ? true : undefined,
      });
      for (let j = 0; j < vertexCount * 2; j++) inlandWater.uv.push(uv?.[j] ?? 0);
    }
    if (appearance) {
      const vertexCount = vertices.length / 4 - base;
      if (waterPart) {
        for (let j = 0; j < vertexCount; j++) appearance.uv.push(0, 0);
        appearance.spans.push({ first, count: indices.length - first, texture: null, water: true });
        continue;
      }
      if (appearance.waterScum) {
        // These authored scum meshes use slot one's RGBA texture to fade
        // across the footprint. Drawing the whole footprint creates pools.
        const coordinates = materialUVCoordinates(gpu, v, vertexCount, 0x0c);
        for (let j = 0; j < vertexCount * 2; j++) appearance.uv.push(coordinates?.[j] ?? 0);
        appearance.spans.push({
          first,
          count: indices.length - first,
          texture: coordinates ? appearance.waterScum : null,
          overlay: true,
        });
        continue;
      }
      // Room projection, grass and terrain need signed normals while resolving
      // materials. Ordinary prop frames only need their presence here.
      const words =
        appearance.placedNormals &&
        !appearance.authoredTreeNormals &&
        !appearance.foliage &&
        ground === undefined &&
        !hasRoadMaterials &&
        effect !== projectedRoadEffect &&
        roomLayout === undefined &&
        effect !== uv3LandscapeEffect &&
        !standaloneDpmGroundEffects.has(effect) &&
        !layeredGroundEffects.has(effect)
          ? placedNormalWords(gpu, v, vertexCount, placement)
          : undefined;
      const normals = words
        ? undefined
        : appearance.normals &&
          normalStream(
            gpu,
            v,
            vertexCount,
            placement,
            material === streetSkylineMaterial.distant ||
              material === streetSkylineMaterial.aggregate,
          );
      if (words) appearance.placedNormals!.push({ first: base, words });
      if (normals) appearance.normals?.push({ first: base, values: normals });
      const hasNormals = Boolean(words || normals);
      if (
        withColors &&
        ground === false &&
        effect === fixedUVLandscapeEffect &&
        bucket === 0 &&
        ordinal !== undefined &&
        groundFallback &&
        normals
      ) {
        const name = typeof drawable === "string" ? drawable : drawable.name;
        if (
          appendSectorTerrainPage(
            data,
            gpu,
            binding,
            v,
            base,
            vertexCount,
            origin,
            vertices,
            indices,
            first,
            appearance,
            name,
            ordinal,
            part,
            groundFallback,
            normals,
            placement,
          )
        )
          continue;
      }
      if (
        withColors &&
        ground === false &&
        effect === vertexBlendedGroundEffect &&
        bucket === 0 &&
        ordinal !== undefined
      ) {
        const name = typeof drawable === "string" ? drawable : drawable.name;
        const flatNormals =
          !placement.linear && placement.scale[0] === placement.scale[1] ? normals : undefined;
        if (
          appendDynamicTerrain(
            data,
            gpu,
            binding,
            v,
            base,
            vertexCount,
            origin,
            vertices,
            indices,
            first,
            appearance,
            name,
            ordinal,
            part,
            groundFallback,
            flatNormals,
            placement,
          )
        )
          continue;
      }
      let uv = uvStream(gpu, v, vertexCount);
      // The region-tint variant reads its base color from each woody instance.
      if (
        withColors &&
        appearance.foliage &&
        !uv &&
        effect === propBatchRegionTint.effect &&
        bucket === propBatchRegionTint.bucket
      ) {
        for (let j = 0; j < vertexCount; j++) {
          vertices[(base + j) * 4 + 3] = nativeRegionTintMaterial;
          appearance.uv.push(0, 0);
        }
        appearance.instanceBaseColor ??= true;
        appearance.spans.push({
          first,
          count: indices.length - first,
          texture: null,
          vertexPalette: true,
        });
        continue;
      }
      // prop_batch_slod can resolve opaque diffuse entirely from COLOR0.
      if (withColors && appearance.foliage && !uv && effect === 0x6585e65d && bucket === 128) {
        const palette = vertexPaletteColors(data, gpu, model, binding, v, vertexCount);
        if (palette) {
          for (let j = 0; j < vertexCount; j++) {
            vertices[(base + j) * 4 + 3] = nativePaletteMaterial;
            appearance.uv.push(0, 0);
          }
          (appearance.terrainColors ??= []).push({ first: base, values: palette });
          appearance.spans.push({
            first,
            count: indices.length - first,
            texture: null,
            vertexPalette: true,
          });
          continue;
        }
      }
      const reflectedDiffuse =
        binding >= 0 && (appearance.foliage || reflectedDiffuseEffects.has(effect));
      let texture =
        withColors && uv
          ? reflectedDiffuse
            ? reflectedColorBinding(data, binding, diffuseBindingHash, 0)
            : colorBinding(data, binding)
          : null;
      const windGrass = appearance.authoredTreeNormals
        ? grassWindMaterial(effect)
        : effect === grassBatchWindEffect;
      const staticGrass = appearance.authoredTreeNormals
        ? grassStaticMaterial(effect)
        : effect === grassBatchTint.staticEffect;
      if (
        texture &&
        appearance.foliage &&
        bucket === grassBatchTint.bucket &&
        (windGrass || staticGrass)
      )
        appendGrassMaterial(data, gpu, binding, effect, v, vertexCount, base, vertices, appearance);
      // The caustics-only variant shares a neutral placeholder between its
      // layers. Its animated detail maps are not the receiver's paint.
      const causticsOnly =
        bucket === 2 &&
        effect === 0x617b869f &&
        texture === waterCausticsTexture &&
        reflectedColorBinding(data, binding, layerOneMaterialABindingHash) === texture;
      if (causticsOnly) texture = null;
      const primaryUV = uvStream(gpu, v, vertexCount, 0x0c);
      const staticParallax = effect === 0xb217b263;
      const layeredPavement = ground === false && effect === layeredPavementEffect;
      const layeredGround = ground === false && effect === layeredGroundEffect; // standard_2lyr_ground
      const bridgePalette =
        ground === undefined &&
        effect === staticTwoLayerEffect &&
        roadBridgeDrawable(typeof drawable === "string" ? drawable : drawable.name);
      const staticMaterial =
        (withColors &&
          !appearance.ordinaryPropLayers &&
          !appearance.foliage &&
          ground === undefined &&
          texture &&
          effect === dualLayerPropEffect &&
          bucket === staticPropMaterialLayout.opaqueBucket &&
          primaryUV &&
          uv?.offset === primaryUV.offset &&
          uv.stride === primaryUV.stride &&
          readStaticPropMaterial(
            data,
            gpu,
            model,
            binding,
            v,
            vertexCount,
            base,
            appearance,
            placement,
            primaryUV,
          )) ||
        (withColors &&
          singleMaterial &&
          texture &&
          bucket === 0 &&
          ((material === 66 &&
            ground === undefined &&
            (effect === staticTwoLayerEffect || staticParallax)) ||
            bridgePalette ||
            layeredPavement ||
            layeredGround) &&
          staticMaterialLayers(
            data,
            gpu,
            model,
            binding,
            v,
            vertexCount,
            base,
            appearance,
            placement,
            staticParallax,
            layeredPavement,
            layeredGround,
          )) ||
        (withColors &&
          material === 66 &&
          ground === undefined &&
          texture &&
          bucket === 128 &&
          effect === layeredRoadSignEffect &&
          readLayeredRoadSign(
            data,
            gpu,
            model,
            binding,
            v,
            vertexCount,
            base,
            appearance,
            placement,
          )) ||
        undefined;
      const staticLayers = staticMaterial?.layers;
      if (staticLayers && bridgePalette) staticLayers.bridgePalette = true;
      if (staticMaterial) uv = staticMaterial.uv;
      if (staticLayers?.normals && hasNormals) {
        const tangent = terrainTangentStream(gpu, v, vertexCount, placement);
        if (tangent) (appearance.terrainTangents ??= []).push({ first: base, values: tangent });
        else if (staticLayers.groundedNormalFrame) {
          delete staticLayers.normals;
          delete staticLayers.groundedNormalFrame;
        }
      }
      const windCloth = effect === windClothEffect && bucket === 128;
      const batchPalette =
        ((effect === batchDirtEffect && bucket === 128) || windCloth) &&
        reflectedColorBinding(data, binding, diffuseBindingHash) === texture;
      const primaryPropPalette =
        effect === dualLayerPropEffect &&
        bucket === 128 &&
        reflectedColorBinding(data, binding, layerOneDiffuseBindingHash) === texture;
      const groundPalette =
        material === streetTerrainMaterial &&
        ground === false &&
        bucket === 0 &&
        effect === pxmGroundDirtEffect &&
        reflectedColorBinding(data, binding, diffuseBindingHash) === texture;
      const objectPalette =
        material === 66 &&
        ground === undefined &&
        (batchPalette ||
          primaryPropPalette ||
          (bucket === 0 &&
            (effect === dirtEffect ||
              effect === clothDirtEffect ||
              effect === twoSidedDirtEffect) &&
            reflectedColorBinding(data, binding, diffuseBindingHash) === texture));
      const dirtPalette =
        (withColors &&
          texture &&
          primaryUV &&
          (groundPalette || objectPalette) &&
          readSurfacePalette(
            data,
            gpu,
            model,
            binding,
            v,
            vertexCount,
            base,
            appearance,
            placement,
            effect,
          )) ||
        undefined;
      let surfacePalette = dirtPalette?.mask;
      let surfacePaletteAlternate = dirtPalette?.alternate;
      let instancePalette = dirtPalette?.instancePalette;
      let pairedSignBacking: true | undefined;
      if (
        withColors &&
        material === 66 &&
        ground === undefined &&
        texture &&
        primaryUV &&
        bucket === 0 &&
        effect === retroreflectionDirtEffect &&
        reflectedColorBinding(data, binding, diffuseBindingHash) === texture &&
        reflectedColorBinding(data, binding, materialBBindingHash) === opaqueMaterialBTexture
      ) {
        const table = systemReference(data, binding + 8, 8),
          constants = systemReference(data, table, 0xf0);
        // The neutral mask has full alpha and the alternate dirt blend is disabled.
        if (
          constants >= 0 &&
          data.getFloat32(constants + 0x18, true) === 1 &&
          data.getFloat32(constants + 0xec, true) === 0
        ) {
          const selector = appearance.mixedTintSelectors
            ? undefined
            : (placement.tintSelector ?? 0);
          const colors = vertexPaletteColors(data, gpu, model, binding, v, vertexCount, selector);
          if (
            colors?.every((value, i) => i % 4 !== 3 || value === 255) &&
            colors.some((value) => value !== 255)
          ) {
            (appearance.terrainColors ??= []).push({ first: base, values: colors });
            surfacePalette = true;
            if (
              ordinals.some((index) => {
                const other = systemReference(data, rows + index * 8, 61);
                return (
                  other >= 0 &&
                  data.getUint32(other, true) === runtimeSignEffect &&
                  data.getUint8(other + 57) === 2
                );
              })
            )
              pairedSignBacking = true;
          }
        }
      }
      const standardDecal = effect === standardDecalEffect && bucket === 2;
      const groundBlendDecal =
        ground === false && bucket === 2 && effect === groundBlendDecalEffect;
      const standardGround =
        withColors &&
        material === streetTerrainMaterial &&
        ground === false &&
        bucket === 0 &&
        effect === standardGroundEffect;
      const groundPaletteDecal =
        withColors &&
        material === streetTerrainMaterial &&
        ground === false &&
        (standardDecal || groundBlendDecal) &&
        reflectedColorBinding(data, binding, materialBBindingHash) === opaqueMaterialBTexture;
      let groundDecalOpacity: Uint8Array | undefined;
      const emissivePalette = effect === emissivePaletteEffect && bucket === 0; // standard_emissive_layer
      const windDecal = effect === windDecalEffect && bucket === 130; // prop_batch_decal_um_wind
      const standardPalette = effect === standardPaletteEffect && bucket === 0;
      const placedPalette =
        standardPalette && appearance.ordinaryPropLayers && appearance.mixedTintSelectors;
      if (
        texture &&
        primaryUV &&
        ((material === 66 && ground === undefined) || standardGround || groundPaletteDecal) &&
        !appearance.foliage &&
        (!appearance.mixedTintSelectors || placedPalette) &&
        (standardPalette ||
          standardGround ||
          standardDecal ||
          groundBlendDecal ||
          emissivePalette ||
          windCloth ||
          windDecal) &&
        reflectedColorBinding(data, binding, diffuseBindingHash) === texture
      ) {
        const table = systemReference(data, binding + 8, 8);
        const offset = windCloth
          ? 0xd0
          : windDecal
            ? 0xcc
            : emissivePalette
              ? 0xd4
              : standardDecal || groundBlendDecal
                ? groundBlendDecalLayout.primaryTintWeight
                : standardGround
                  ? 0x94
                  : 0x98;
        const constants =
          table < 0
            ? -1
            : systemReference(
                data,
                table,
                groundBlendDecal ? groundBlendDecalLayout.byteLength : offset + 8,
              );
        const maskWeight = constants < 0 ? -1 : data.getFloat32(constants + offset, true);
        const alternateWeight =
          constants < 0
            ? -1
            : data.getFloat32(
                constants +
                  (groundBlendDecal ? groundBlendDecalLayout.alternateTintWeight : offset + 4),
                true,
              );
        const detailSlicesDisabled =
          groundBlendDecal &&
          constants >= 0 &&
          data.getFloat32(constants + groundBlendDecalLayout.primaryDetailSlice, true) ===
            groundBlendDecalLayout.disabledDetailSlice &&
          data.getFloat32(constants + groundBlendDecalLayout.secondaryDetailSlice, true) ===
            groundBlendDecalLayout.disabledDetailSlice;
        const solidGroundDecalMask = groundPaletteDecal && maskWeight === 1 && detailSlicesDisabled;
        // Primary tint weight is one minus the mask weight times one minus alpha.
        if (solidGroundDecalMask && alternateWeight === 1) {
          const alternate: [number, number, number, number] = [
            data.getFloat32(constants + groundBlendDecalLayout.alternateTintRed, true),
            data.getFloat32(constants + groundBlendDecalLayout.alternateTintGreen, true),
            data.getFloat32(constants + groundBlendDecalLayout.alternateTintBlue, true),
            alternateWeight,
          ];
          if (alternate.every((value) => value >= 0 && value <= 1)) {
            surfacePaletteAlternate = alternate;
            groundDecalOpacity = colorChannel(gpu, v, vertexCount, 4, 3);
            uv = primaryUV;
          }
        } else if (
          (maskWeight === 0 ||
            solidGroundDecalMask ||
            (maskWeight === 1 && standardPalette && placement.tintSelector !== undefined)) &&
          alternateWeight === 0 &&
          (!groundBlendDecal || detailSlicesDisabled) &&
          (!(windCloth || windDecal) ||
            data.getFloat32(constants + 0x4c, true) === (windCloth ? -1 : 0))
        ) {
          if (groundPaletteDecal) {
            // Preserve authored coverage when the diffuse or its tint is opaque.
            groundDecalOpacity = colorChannel(gpu, v, vertexCount, 4, 3);
            if (groundDecalOpacity) uv = primaryUV;
          }
          if (placedPalette) {
            instancePalette = readInstanceSurfacePalette(
              data,
              gpu,
              model,
              binding,
              v,
              vertexCount,
              base,
              appearance,
            );
            if (instancePalette) surfacePalette = true;
          } else {
            const values = vertexPaletteColors(
              data,
              gpu,
              model,
              binding,
              v,
              vertexCount,
              placement.tintSelector ?? 0,
            );
            if (
              values?.every((value, i) => i % 4 !== 3 || value === 255) &&
              values.some((value) => value !== 255)
            ) {
              (appearance.terrainColors ??= []).push({ first: base, values });
              if (maskWeight === 0 || solidGroundDecalMask) surfacePalette = true;
              else
                for (let j = 0; j < vertexCount; j++)
                  vertices[(base + j) * 4 + 3] = standardPaletteMaterial;
            }
          }
        }
      }
      if (
        withColors &&
        material === 66 &&
        ground === undefined &&
        texture &&
        primaryUV &&
        ((effect === signBackingEffect && bucket === 0) ||
          (effect === tintedClothEffect && bucket === 3))
      ) {
        const table = systemReference(data, binding + 8, 8),
          constants = table < 0 ? -1 : systemReference(data, table, 0xe0);
        if (
          constants >= 0 &&
          data.getFloat32(constants + 0x14, true) === 1 &&
          data.getFloat32(constants + 0x18, true) === (effect === tintedClothEffect ? 1 : 0)
        ) {
          const values = vertexPaletteColors(
            data,
            gpu,
            model,
            binding,
            v,
            vertexCount,
            effect === signBackingEffect ? (placement.tintSelector ?? 0) : placement.tintSelector,
          );
          if (
            values?.every((value, i) => i % 4 !== 3 || value === 255) &&
            values.some((value) => value !== 255)
          ) {
            (appearance.terrainColors ??= []).push({ first: base, values });
            surfacePalette = true;
          }
        }
      }
      if (surfacePalette || (windDecal && primaryUV)) uv = primaryUV;
      const room =
        (roomLayout !== undefined &&
          material === 66 &&
          texture &&
          normals &&
          readRoomMaterial(
            data,
            gpu,
            model,
            binding,
            v,
            vertexCount,
            base,
            appearance,
            placement,
            normals,
            roomLayout,
          )) ||
        undefined;
      if (room?.optics && primaryUV) uv = primaryUV;
      const layeredPropDecal = effect === layeredPropDecalEffect && bucket === 130;
      const parallax = effect === 0xf4e49239 && bucket === 128;
      const parallaxTangent =
        parallax && hasNormals ? terrainTangentStream(gpu, v, vertexCount, placement) : undefined;
      const propLayers =
        (appearance.ordinaryPropLayers &&
          primaryUV &&
          ((effect === dualLayerPropEffect && bucket === 128) ||
            layeredPropDecal ||
            parallaxTangent) &&
          propMaterialLayers(
            data,
            gpu,
            model,
            binding,
            v,
            vertexCount,
            base,
            appearance,
            layeredPropDecal,
            parallax,
          )) ||
        undefined;
      if (propLayers) {
        uv = primaryUV;
        if (parallaxTangent)
          (appearance.terrainTangents ??= []).push({ first: base, values: parallaxTangent });
      }
      const propDecal =
        appearance.ordinaryPropLayers &&
        effect === propDecalBlendEffect &&
        bucket === 130 &&
        primaryUV &&
        texture &&
        texture === reflectedColorBinding(data, binding, diffuseBindingHash) &&
        propDecalPaletteIsOpaque(data, gpu, model, binding, v, vertexCount);
      // This permutation starts with Layer 1's packed material, which cannot
      // supply the visible decal color while the full blend is unavailable.
      const propDecalDiffuse =
        appearance.ordinaryPropLayers &&
        layeredPropDecal &&
        primaryUV &&
        reflectedColorBinding(data, binding, layerOneDiffuseBindingHash);
      if (propDecalDiffuse) texture = propDecalDiffuse;
      if (propDecal || propDecalDiffuse) uv = primaryUV;
      const immersedColor =
        bucket === 2 &&
        effect === immersedDecalEffect &&
        texture === waterCausticsTexture &&
        reflectedColorBinding(data, binding, layerOneDiffuseBindingHash);
      const immersedDecal = Boolean(
        immersedColor &&
        primaryUV &&
        reflectedColorBinding(data, binding, layerTwoDiffuseBindingHash) === immersedColor,
      );
      const surfaceDecalBlend =
        immersedDecal && material === 66 && ground === undefined && !appearance.ordinaryPropLayers
          ? readSurfaceDecalBlend(data, gpu, binding, v, vertexCount, base, appearance, placement)
          : undefined;
      if (immersedDecal && immersedColor && primaryUV) {
        // The two color inputs alias the same translucent wear layer. Slot
        // zero is a neutral material input, not the base receiver's paint.
        texture = immersedColor;
        uv = primaryUV;
      }
      // This default diffuse aliases a 4×4 black texture. The actual dirt
      // detail is the second diffuse input and has separate coordinates.
      if (effect === dirtEffect && texture === "0xb2ea5adfc7f6634f") {
        const detail = reflectedColorBinding(data, binding, 0x0df47048);
        const detailUV = detail && uvStream(gpu, v, vertexCount, 0x10);
        if (detailUV) {
          texture = detail;
          uv = detailUV;
        }
      }
      const shared =
        appearance.decalOpacity && bucket === 2
          ? sharedDecalDiffuse(data, binding, texture)
          : undefined;
      // Slot zero in this decal is a packed layer input. Its BodyTex is the
      // color source when present, while the opaque base draws underneath.
      if (texture && ground === undefined && bucket === 2 && effect === layeredObjectDecalEffect)
        texture = reflectedColorBinding(data, binding, layerOneDiffuseBindingHash);
      const sharedUV = shared ? uvStream(gpu, v, vertexCount, 0x0c) : null;
      const localDpm = ground === false && effect === vertexBlendedUv3GroundEffect;
      const localPxm =
        ground === false && (effect === parallaxUv3GroundEffect || effect === uberGroundEffect);
      const standaloneDpm = ground === undefined && standaloneDpmGroundEffects.has(effect);
      let localDpmCount: number | undefined;
      let mixedDpmCount = 0;
      let sectorBlendWeights: Uint8Array | undefined;
      let terrain =
        withColors && bucket === 0 && primaryUV && ground !== true
          ? terrainLayers(
              data,
              binding,
              localDpm || (ground === undefined && effect !== uv3LandscapeEffect && !standaloneDpm),
              Boolean(groundFallback),
              placement,
              localDpm ? "local-dpm" : standaloneDpm ? "standalone-dpm" : undefined,
            )
          : undefined;
      let spxStreams:
        | {
            weights: NonNullable<ReturnType<typeof materialVertexChannels>>;
            uv3: Float32Array;
            primary: Int16Array;
            secondary: Int16Array;
          }
        | undefined;
      if (
        !terrain &&
        (effect === spxUV3LandscapeEffect || effect === projectedRoadEffect) &&
        withColors &&
        ground === false &&
        bucket === 0 &&
        primaryUV &&
        groundFallback
      ) {
        const candidate = readSpxUv3Static(data, binding, placement);
        if (candidate?.tintSampler === "base") {
          const { vertexDescriptor, packedColorBytes, blueByte, nibbleShift, fullWeight } =
            terrainSectorWeightChannel;
          const extra = packedVertexColor(gpu, v, vertexCount, vertexDescriptor);
          const weightChannels = materialVertexChannels(gpu, v, vertexCount);
          const uv3 = materialUVCoordinates(gpu, v, vertexCount, 0x38);
          const primaryFrame = normals && terrainTangentStream(gpu, v, vertexCount, placement);
          const secondaryFrame = normals && dynamicTangentStream(gpu, v, vertexCount, placement);
          if (
            extra !== undefined &&
            weightChannels &&
            uv3 &&
            primaryFrame &&
            secondaryFrame &&
            packedVertexColor(gpu, v, vertexCount, 4) !== undefined &&
            (candidate.projected || !hasTerrainSectorWeight(gpu, v, vertexCount))
          ) {
            spxStreams = {
              weights: weightChannels,
              uv3,
              primary: primaryFrame,
              secondary: secondaryFrame,
            };
            terrain = spxUv3SharedLayers(candidate);
            const canDisplace = candidate.displacementRefine.some((value) => value !== 0);
            // Projected color already includes the sector contribution. Use its
            // weight to fade local detail where that fifth layer takes over.
            const eligibility = Uint8Array.from({ length: vertexCount }, (_, i) => {
              const at = extra + i * packedColorBytes;
              if (candidate.projected)
                return ((gpu.getUint8(at + blueByte) >>> nibbleShift) * 255) / fullWeight;
              return canDisplace ? 255 - gpu.getUint8(at) : 0;
            });
            (appearance.decalBlend ??= []).push({ first: base, values: eligibility });
          }
        }
      }
      const terrainChannels =
        spxStreams?.weights ??
        (terrain?.vertexWeightUV || terrain?.vertexBlend
          ? materialVertexChannels(gpu, v, vertexCount)
          : undefined);
      const localDpmMask =
        localDpm && terrain?.vertexWeightUV ? dpmUv3WeightMask(data, binding) : undefined;
      const tintCoordinates =
        spxStreams?.uv3 ??
        (terrain?.tint?.uv === 3 ||
        terrain?.maskUV === 3 ||
        terrain?.surfaceNormal?.uv === 3 ||
        localDpmMask
          ? materialUVCoordinates(gpu, v, vertexCount, 0x38)
          : undefined);
      if (
        terrain?.sectorHeightBlend &&
        groundFallback &&
        !appearance.terrainSectorFallbacks?.has(groundFallback) &&
        hasTerrainSectorWeight(gpu, v, vertexCount)
      ) {
        // The auxiliary layer can supply broad color across material boundaries.
        // Preserve that continuity with the shared atlas and each span's local detail.
        (appearance.terrainSectorFallbacks ??= new Set()).add(groundFallback);
      }
      if (terrain?.vertexBlend && (!terrainChannels || (terrain.maskUV === 3 && !tintCoordinates)))
        terrain = undefined;
      // Only displace a local SPX surface. The projected fallback for a
      // painted fifth layer has its own UVs, without a local control map.
      if (
        terrain?.spxLocal &&
        terrain.parallax &&
        (!normals || hasTerrainSectorWeight(gpu, v, vertexCount))
      )
        terrain.parallax = undefined;
      if (terrain?.parallax && terrainChannels) {
        const { vertexDescriptor, packedColorBytes, blueByte, nibbleShift, fullWeight } =
          terrainSectorWeightChannel;
        const extra = packedVertexColor(gpu, v, vertexCount, vertexDescriptor);
        if (
          (!localPxm && !terrain.spxLocal && !terrain.parallax.fixedPrimary) ||
          extra === undefined ||
          packedVertexColor(gpu, v, vertexCount, 4) === undefined ||
          (terrain.parallax.fixedPrimary && hasTerrainSectorWeight(gpu, v, vertexCount))
        ) {
          if (terrain.spxLocal) terrain.parallax = undefined;
          else terrain = undefined;
        } else {
          const auxiliary = Uint8Array.from(
            { length: vertexCount },
            (_, i) =>
              ((gpu.getUint8(extra + i * packedColorBytes + blueByte) >>> nibbleShift) * 255) /
              fullWeight,
          );
          const coverage = Uint8Array.from({ length: vertexCount }, (_, i) =>
            gpu.getUint8(extra + i * packedColorBytes + terrainParallaxControls.fadeComponent),
          );
          (appearance.decalBlend ??= []).push({ first: base, values: auxiliary });
          (appearance.decalOpacity ??= []).push({ first: base, values: coverage });
        }
      }
      if (terrain?.nativeLocalBlend) {
        const auxiliary = packedVertexColor(gpu, v, vertexCount, 0x34);
        if (
          !terrainChannels ||
          auxiliary === undefined ||
          packedVertexColor(gpu, v, vertexCount, 4) === undefined ||
          // SPX and PXM pass the sector weight through to the fragment. A single
          // painted vertex need not discard the local layers for the entire mesh.
          (!spxStreams &&
            !terrain.parallax &&
            terrainChannels.weights.some(
              (_, i) => i % 4 === 2 && gpu.getUint8(auxiliary + i) >= 16,
            ))
        ) {
          terrain.nativeLocalBlend = undefined;
          terrain.projectedDetail = true;
          terrain.tint = undefined;
          terrain.vertexTint = undefined;
          terrain.detail = undefined;
        }
      }
      if (terrain?.standaloneDpm) {
        const transform = terrain.secondaryTransform;
        if (
          !terrainChannels ||
          !transform ||
          packedVertexColor(gpu, v, vertexCount, terrainSectorWeightChannel.vertexDescriptor) ===
            undefined ||
          hasTerrainSectorWeight(gpu, v, vertexCount)
        )
          terrain = undefined;
        else {
          const [sx, sy, ox, oy] = transform;
          for (let i = 0; i < terrainChannels.coordinates.length; i += 2) {
            terrainChannels.coordinates[i] = terrainChannels.coordinates[i] * sx + ox;
            terrainChannels.coordinates[i + 1] = terrainChannels.coordinates[i + 1] * sy + oy;
          }
        }
      }
      if (terrain?.vertexBlend && effect === vertexBlendedGroundEffect) {
        // This local layout blends COLOR1 with the mask. A nonzero auxiliary
        // weight would introduce another layer that the four local bindings lack.
        const extra = packedVertexColor(gpu, v, vertexCount, 0x34);
        if (
          !terrainChannels ||
          extra === undefined ||
          packedVertexColor(gpu, v, vertexCount, 4) === undefined ||
          terrainChannels.weights.some((_, i) => i % 4 === 2 && gpu.getUint8(extra + i) >= 16)
        )
          terrain = undefined;
      }
      if (terrain?.vertexWeightUV) {
        const extra = packedVertexColor(gpu, v, vertexCount, 0x34);
        // Opaque COLOR1 makes the texture mask inert. Auxiliary projection uses the high blue nibble.
        if (
          !terrainChannels ||
          extra === undefined ||
          packedVertexColor(gpu, v, vertexCount, 4) === undefined ||
          (terrain.tint?.uv === 3 && !tintCoordinates) ||
          (!localDpm &&
            terrainChannels.weights.some(
              (alpha, i) =>
                (i % 4 === 3 && alpha !== 255) || (i % 4 === 2 && gpu.getUint8(extra + i) >= 16),
            ))
        )
          terrain = undefined;
        else if (terrain.secondaryTransform) {
          const [sx, sy, ox, oy] = terrain.secondaryTransform;
          const { blueByte, packedColorBytes, nibbleShift, fullWeight } =
            terrainSectorWeightChannel;
          const auxiliary = Uint8Array.from(
            { length: vertexCount },
            (_, i) => gpu.getUint8(extra + i * packedColorBytes + blueByte) >>> nibbleShift,
          );
          // The four-layer pass can drop slot 2 only at full COLOR1 coverage.
          // Nonzero COLOR2.B auxiliary weight also needs the sector layer.
          const local = Uint8Array.from({ length: vertexCount }, (_, i) =>
            Number(terrainChannels.weights[i * 4 + 3] === 255 && auxiliary[i] === 0),
          );
          localDpmCount = packLocalDpmTriangles(indices, first, base, local);
          if (
            localDpmCount < indices.length - first &&
            auxiliary.some(Boolean) &&
            terrainChannels.weights.every((value, i) => i % 4 !== 3 || value === 255)
          )
            sectorBlendWeights = auxiliary.map((value) => (value * 255) / fullWeight);
          // Keep fully opaque triangles on the original mask-free path.
          // A partial mask is independent of the sector page only when all corners
          // have zero auxiliary weight.
          if (localDpmMask && tintCoordinates && localDpmCount < indices.length - first)
            mixedDpmCount = packLocalDpmTriangles(
              indices,
              first + localDpmCount,
              base,
              auxiliary.map((weight) => Number(weight === 0)),
            );
          if (!localDpmCount && !mixedDpmCount && !sectorBlendWeights) terrain = undefined;
          else
            for (let i = 0; i < terrainChannels.coordinates.length; i += 2) {
              terrainChannels.coordinates[i] = terrainChannels.coordinates[i] * sx + ox;
              terrainChannels.coordinates[i + 1] = terrainChannels.coordinates[i + 1] * sy + oy;
            }
        }
      }
      if (terrain?.nativeLocalBlend) {
        for (let i = 1; i < 5; i++)
          terrain.textures[i] = terrain.textures[i].replace(":color:", ":native-color:");
      }
      if (terrain) {
        uv = primaryUV;
      }
      // A rejected layer layout can still use the authored coarse terrain atlas.
      // Slot zero is a height channel on these effects.
      if (
        ground !== true &&
        bucket === 0 &&
        (layeredGroundEffects.has(effect) || terrain?.projectedDetail)
      )
        texture = null;
      // The uber blend has a different parameter layout and a packed slot zero.
      // The unrecognized ground pass also keeps packed data there.
      if (
        bucket === 0 &&
        ((ground === false &&
          (uberGroundEffects.has(effect) || effect === unrecognizedPackedGroundEffect)) ||
          (ground === undefined && (effect === uv3LandscapeEffect || standaloneDpm)))
      )
        texture = null;
      // Slot zero is Lyr1MaterialATex in these passes. The packed
      // roughness and cavity data must never cover the receiver as color.
      const layeredSurface =
        ground === undefined &&
        bucket === 2 &&
        layeredSurfaceDecals.has(effect) &&
        texture !== null &&
        reflectedColorBinding(data, binding, layerTwoMaterialABindingHash) === texture;
      // Controlled decals need their diffuse blend before they can contribute color.
      const controlledSurfaceDecal =
        ground === undefined &&
        bucket === 2 &&
        effect === controlledLayeredDecalEffect &&
        texture !== null &&
        reflectedColorBinding(data, binding, layerTwoMaterialABindingHash) === texture;
      const reflectedDecal =
        bucket === 2 &&
        (reflectedGroundDecals.has(effect) ||
          effect === retroDecalEffect ||
          layeredSurface ||
          controlledSurfaceDecal);
      const layered =
        bucket === 2 &&
        texture &&
        primaryUV &&
        (reflectedDecal || (appearance.decalBlend && !layeredSurfaceDecals.has(effect)))
          ? twoLayerDecal(data, binding, texture, ground === false)
          : undefined;
      const retroChannels =
        layered?.retroBlend && (hasRoadMaterials || ground === false)
          ? materialVertexChannels(gpu, v, vertexCount)
          : undefined;
      const two = layered?.retroBlend ? (retroChannels ? layered : undefined) : layered;
      const blend = two ? colorChannel(gpu, v, vertexCount, 0x30, 0) : undefined;
      const single =
        hasRoadMaterials &&
        bucket === 2 &&
        texture !== null &&
        roadDiffuseDecals.get(texture) === effect;
      const glyph =
        withColors &&
        ground === undefined &&
        material === 66 &&
        ((bucket === 2 && (effect === signGlyphEffect || effect === layeredSignGlyphEffect)) ||
          (bucket === 130 && effect === propSignGlyphEffect))
          ? reflectedColorBinding(data, binding, signGlyphBindingHash)
          : undefined;
      const glyphUV = glyph && uvStream(gpu, v, vertexCount, 0x38);
      const glyphSelector =
        effect === propSignGlyphEffect && appearance.mixedTintSelectors
          ? undefined
          : (placement.tintSelector ?? 0);
      const glyphColors =
        glyphUV && vertexPaletteColors(data, gpu, model, binding, v, vertexCount, glyphSelector);
      if (glyph && glyphUV && glyphColors) {
        texture = signGlyphPrefix + glyph;
        uv = glyphUV;
        (appearance.terrainColors ??= []).push({ first: base, values: glyphColors });
        surfacePalette = true;
      }
      const surfaceOpacity =
        (bucket === 2 &&
          ((ground === undefined &&
            (surfaceOpacityEffects.has(effect) || (standardDecal && surfacePalette === true))) ||
            groundBlendDecal)) ||
        (ground === undefined && windDecal && Boolean(primaryUV && texture));
      // Wind-prop lettering uses diffuse alpha and COLOR0.A over opaque cloth.
      const surfaceDecal =
        Boolean(glyphColors) ||
        (ground === undefined &&
          (surfaceOpacity ||
            (bucket === 2 && (objectDecalEffects.has(effect) || reflectedDecal || immersedDecal))));
      const frontOnlyDecal = material === 66 && surfaceDecal;
      const decalTintMask =
        frontOnlyDecal &&
        effect === decalBlendEffect &&
        texture &&
        primaryUV &&
        !appearance.ordinaryPropLayers
          ? standardDecalTint(
              data,
              gpu,
              model,
              binding,
              v,
              vertexCount,
              base,
              placement.tintSelector ?? 0,
              appearance,
            )
          : undefined;
      if (decalTintMask) uv = primaryUV;
      const objectDecal =
        surfaceDecal || (ground === undefined && bucket === 3 && objectDirtEffects.has(effect));
      // The native alpha pass transmits the surface behind it. Use its
      // diffuse and vertex alpha in the viewer's translucent pass.
      const alphaSurfaceOpacity =
        bucket === 1 &&
        effect === standardAlphaEffect &&
        material === 66 &&
        ground === undefined &&
        texture &&
        primaryUV &&
        reflectedColorBinding(data, binding, diffuseBindingHash) === texture
          ? colorChannel(gpu, v, vertexCount, 4, 3)
          : undefined;
      if (alphaSurfaceOpacity) uv = primaryUV;
      const vertexDecal = single || blend || sharedUV || groundDecalOpacity || alphaSurfaceOpacity;
      // The layered hull decal exports COLOR0.A and multiplies it by the
      // blended diffuse alpha before the deferred pass writes its opacity.
      let alpha =
        groundDecalOpacity ??
        alphaSurfaceOpacity ??
        (vertexDecal ||
        surfaceOpacity ||
        immersedDecal ||
        (objectDecal && effect === decalBlendEffect)
          ? colorChannel(gpu, v, vertexCount, 4, 3)
          : undefined);
      if (groundBlendDecal) {
        const table = systemReference(data, binding + 8, 8);
        const constants =
          table < 0
            ? -1
            : systemReference(
                data,
                table,
                groundBlendDecalLayout.opacityExponent + Float32Array.BYTES_PER_ELEMENT,
              );
        if (
          constants >= 0 &&
          data.getFloat32(constants + groundBlendDecalLayout.opacityExponent, true) === 1
        ) {
          const scale = data.getFloat32(constants + groundBlendDecalLayout.opacityScale, true);
          // Apply the authored color-coverage scale in the forward decal blend.
          if (scale >= 0 && scale < 1) {
            alpha ??= new Uint8Array(vertexCount).fill(255);
            for (let j = 0; j < alpha.length; j++) alpha[j] = Math.round(alpha[j] * scale);
          }
        }
      }
      const decal = propLayers?.dirt
        ? colorChannel(gpu, v, vertexCount, 4, 3)
        : propDecal || propDecalDiffuse
          ? new Uint8Array(vertexCount).fill(255)
          : vertexDecal || alpha?.some((value) => value !== 255)
            ? alpha
            : undefined;
      const terrainDecal =
        ground === false &&
        bucket === 2 &&
        effect === terrainGroundDecalEffect &&
        texture &&
        primaryUV
          ? appendTerrainDecal(
              data,
              gpu,
              model,
              binding,
              v,
              vertexCount,
              base,
              placement,
              appearance,
            )
          : undefined;
      if (terrainDecal) uv = primaryUV;
      const decalLayers = terrainDecal?.layers ?? (two && blend && decal ? two.layers : undefined);
      const decalTintMasks =
        ground === false && two?.retroBlend && decalLayers && retroChannels
          ? terrainDecalTint(
              data,
              gpu,
              model,
              binding,
              v,
              vertexCount,
              base,
              retroChannels.weights,
              appearance,
            )
          : undefined;
      const unsupportedControlledDecal = controlledSurfaceDecal && !decalLayers;
      if (two && !unsupportedControlledDecal && (decalLayers || reflectedDecal)) {
        texture = two.primary;
        uv = primaryUV;
      } else if (reflectedDecal) texture = null;
      if (shared && sharedUV && decal) {
        texture = shared;
        uv = sharedUV;
      }
      const vertexOpacity = Boolean(decal);
      const overlay =
        causticsOnly ||
        (ground === false && (bucket === 2 || bucket === 3)) ||
        objectDecal ||
        vertexOpacity ||
        (ground === undefined && bucket === 2 && texture !== null && structureDecals.has(texture));
      const noDecalColor =
        unsupportedControlledDecal ||
        (overlay &&
          bucket === 2 &&
          effect === decalBlendEffect &&
          hasZeroDecalColorOpacity(data, binding))
          ? true
          : undefined;
      const cutout =
        withColors &&
        ground === undefined &&
        !overlay &&
        binding >= 0 &&
        (data.getUint8(binding + 0x3c) & 8) !== 0;
      const diffuseCutout =
        cutout && appearance.foliage && effect === treeWindCutout.effect
          ? readTreeWindCutout(data, binding)
          : undefined;
      if (diffuseCutout && appearance.windLinks && !vertexOpacity && texture) {
        const color = packedVertexColor(gpu, v, vertexCount, treeWindLayout.colorDescriptor);
        if (color !== undefined) {
          const indices = new Uint8Array(vertexCount);
          const phase = new Uint8Array(vertexCount * 2);
          for (let j = 0; j < vertexCount; j++) {
            const at = color + j * treeWindLayout.colorBytes;
            indices[j] = gpu.getUint8(at);
            phase[j * 2] = gpu.getUint8(at + 1);
            phase[j * 2 + 1] = gpu.getUint8(at + 2);
          }
          appearance.windLinks.push({ first: base, indices, phase });
        }
      }
      const softFoliageEdges =
        cutout &&
        appearance.foliage &&
        !appearance.coarseGeometry &&
        (windGrass || (staticGrass && appearance.authoredTreeNormals))
          ? true
          : undefined;
      const grassCoverageGain = softFoliageEdges
        ? readGrassCoverageGain(data, binding, windGrass)
        : undefined;
      // These effects explicitly blend into the ground. Their surface is
      // useful where neither recovered ground LOD covers the same pixels.
      const groundBlend =
        groundBlendDecal ||
        (ground === false && bucket === 2 && effect === groundSurfaceDecalEffect);
      const fallback = !overlay || groundBlend ? groundFallback : undefined;
      const roadMaterial =
        hasRoadMaterials && uv && uv.offset === primaryUV?.offset
          ? roadLayers(data, binding)
          : undefined;
      const roadEffect = effect === projectedRoadEffect || effect === spxUV3LandscapeEffect;
      const groundRoad =
        withColors && ground === false && bucket === 0 && primaryUV && roadEffect && !terrain;
      const drawableName = typeof drawable === "string" ? drawable : drawable.name;
      const elevatedRoad =
        withColors &&
        ground === undefined &&
        material === 66 &&
        bucket === 0 &&
        primaryUV &&
        effect === projectedRoadEffect &&
        (elevatedRoadDrawable.test(drawableName) || roadBridgeDrawable(drawableName));
      const channels =
        roadMaterial || groundRoad || elevatedRoad
          ? materialVertexChannels(gpu, v, vertexCount)
          : undefined;
      // With opaque vertex weights the source's texture-mask branch contributes zero.
      let road =
        channels &&
        (groundRoad || elevatedRoad
          ? roadLayers(
              data,
              binding,
              true,
              channels.weights.every((value, j) => j % 4 !== 3 || value === 255),
              Boolean(elevatedRoad),
              () => {
                const auxiliary = packedVertexColor(gpu, v, vertexCount, 0x34);
                if (auxiliary === undefined) return false;
                for (let j = 0; j < vertexCount; j++)
                  if (gpu.getUint8(auxiliary + j * 4 + 2) >>> 4) return false;
                return true;
              },
              Boolean(groundFallback),
              placement,
            )
          : roadMaterial);
      if (elevatedRoad && road?.useProjectedColor) road = undefined;
      const roadMaskUV =
        road?.maskUV === 3 ? materialUVCoordinates(gpu, v, vertexCount, 0x38) : undefined;
      if (road?.maskUV === 3 && !roadMaskUV) road = undefined;
      if (ground !== true && bucket === 0 && roadEffect) {
        // Slot zero is a height channel even if this material variant is unsupported.
        texture = null;
        if (road || terrain?.spxStatic) uv = primaryUV;
      }
      const twoLayerGroundLod =
        ground === true && bucket === 0 && effect === terrainLodTwoLayerDiffuse.effect;
      if (twoLayerGroundLod && primaryUV) uv = primaryUV;
      const uvStart = appearance.uv.length;
      for (let j = 0; j < vertexCount; j++) {
        if (!uv || (!texture && !road && !terrain)) {
          appearance.uv.push(0, 0);
          continue;
        }
        const at = uv.offset + j * uv.stride;
        const u = uv.stride === 4 ? gpu.getInt16(at, true) * uv.scale : gpu.getFloat32(at, true);
        const w =
          uv.stride === 4 ? gpu.getInt16(at + 2, true) * uv.scale : gpu.getFloat32(at + 4, true);
        if (!Number.isFinite(u) || !Number.isFinite(w)) {
          texture = null;
          break;
        }
        appearance.uv.push(u, w);
      }
      if (appearance.uv.length !== uvStart + vertexCount * 2) {
        road = undefined;
        terrain = undefined;
        appearance.uv.length = uvStart;
        for (let j = 0; j < vertexCount; j++) appearance.uv.push(0, 0);
      }
      if (
        !appearance.authoredTreeNormals &&
        softFoliageEdges &&
        texture === streetBladeAtlas.texture
      ) {
        fitBladeCards(appearance.uv, uvStart, indices, first, base);
      }
      const terrainLodDiffuse =
        twoLayerGroundLod && texture && primaryUV
          ? appendTerrainLodDiffuse(data, binding, gpu, v, vertexCount, base, appearance)
          : undefined;
      if (decal && texture) (appearance.decalOpacity ??= []).push({ first: base, values: decal });
      if (
        terrain &&
        (terrain.tint?.uv === 3 || terrain.maskUV === 3 || mixedDpmCount) &&
        tintCoordinates
      )
        (appearance.terrainTintUV ??= []).push({ first: base, values: tintCoordinates });
      if (road && roadMaskUV)
        (appearance.terrainTintUV ??= []).push({ first: base, values: roadMaskUV });
      if (terrain?.vertexTint || road?.tint?.surfaceAlpha || road?.localVertexColor) {
        const offset = packedVertexColor(gpu, v, vertexCount, 4);
        if (offset === undefined) {
          if (terrain) terrain.vertexTint = undefined;
          if (road?.tint?.surfaceAlpha) road.tint = undefined;
          if (road?.localVertexColor) {
            road.localVertexColor = undefined;
            road.height = undefined;
            road.detail = undefined;
          }
        } else
          (appearance.terrainColors ??= []).push({
            first: base,
            values: new Uint8Array(gpu.buffer, gpu.byteOffset + offset, vertexCount * 4).slice(),
          });
      }
      const roadDetail = road?.detail;
      const roadUsesSecondaryFrame = road?.primaryLayers?.some((value) => value === 0);
      const roadNormals = roadDetail?.normalStrength || road?.normals;
      const roadSecondaryFrame =
        normals && (road?.parallax || (roadNormals && roadUsesSecondaryFrame))
          ? dynamicTangentStream(gpu, v, vertexCount, placement)
          : undefined;
      if (road && roadNormals) {
        const roadPrimaryFrame = normals && terrainTangentStream(gpu, v, vertexCount, placement);
        if (roadPrimaryFrame && (!roadUsesSecondaryFrame || roadSecondaryFrame)) {
          (appearance.terrainTangents ??= []).push({ first: base, values: roadPrimaryFrame });
        } else {
          if (roadDetail) roadDetail.normalStrength = undefined;
          road.normals = undefined;
        }
      }
      if (road?.parallax) {
        const fade = colorChannel(gpu, v, vertexCount, 0x34, 0);
        const sector = roadControlOrigin(
          vertices,
          base,
          vertexCount,
          origin,
          appearance.uv,
          uvStart,
        );
        if (road.localVertexColor && roadSecondaryFrame && fade && sector) {
          road.parallax.origin = sector;
          // Opaque road geometry uses the otherwise idle overlay opacity attribute.
          (appearance.decalOpacity ??= []).push({ first: base, values: fade });
        } else road.parallax = undefined;
      }
      if (roadSecondaryFrame && (road?.parallax || roadDetail?.normalStrength || road?.normals)) {
        (appearance.terrainSecondaryTangents ??= []).push({
          first: base,
          values: roadSecondaryFrame,
        });
      }
      if (terrain?.surfaceNormal || terrain?.parallax) {
        const { vertexDescriptor, packedColorBytes } = terrainSectorWeightChannel;
        const stream = packedVertexColor(gpu, v, vertexCount, vertexDescriptor);
        if (stream === undefined) terrain.surfaceNormal = undefined;
        else {
          // Keep the authored water coverage and normal suppression in distinct
          // bytes. These share a transfer buffer, but never a shading control.
          const controls = Uint16Array.from({ length: vertexCount }, (_, i) => {
            const at = stream + i * packedColorBytes;
            const water = gpu.getUint8(at + terrainParallaxControls.wetnessComponent);
            const mask = gpu.getUint8(at + terrainSurfaceNormal.suppressionComponent);
            return water | (mask << terrainSurfaceNormal.suppressionShift);
          });
          (appearance.terrainControls ??= []).push({ first: base, values: controls });
        }
      }
      if (terrain?.normals || terrain?.parallax) {
        const primaryTangent =
          spxStreams?.primary ?? terrainTangentStream(gpu, v, vertexCount, placement);
        const usesSecondary = (terrain.vertexWeightUV ?? terrain.layerUV)?.some(Boolean);
        const overlay = terrain.surfaceNormal;
        const needsOverlayFrame = overlay && !overlay.usePrimary;
        // UV3 has its own packed tangent. Reuse the second frame when the
        // four local layers only use UV0. Preserve both layer frames otherwise.
        const thirdFrame = needsOverlayFrame && overlay.uv === 3;
        const secondaryTangent =
          thirdFrame && !usesSecondary
            ? dynamicTangentStream(
                gpu,
                v,
                vertexCount,
                placement,
                terrainSurfaceNormal.thirdTangent,
              )
            : (spxStreams?.secondary ??
              ((usesSecondary || needsOverlayFrame) && primaryTangent && normals
                ? dynamicTangentStream(gpu, v, vertexCount, placement)
                : undefined));
        if (
          (thirdFrame && (usesSecondary || !tintCoordinates)) ||
          (needsOverlayFrame && !secondaryTangent)
        )
          terrain.surfaceNormal = undefined;
        if (
          primaryTangent &&
          ((!terrain.vertexWeightUV && !usesSecondary) ||
            (normals && (!usesSecondary || secondaryTangent)))
        ) {
          (appearance.terrainTangents ??= []).push({ first: base, values: primaryTangent });
          if (secondaryTangent)
            (appearance.terrainSecondaryTangents ??= []).push({
              first: base,
              values: secondaryTangent,
            });
        } else {
          terrain.normals = undefined;
          terrain.surfaceNormal = undefined;
          if (terrain.spxLocal) terrain.parallax = undefined;
          else if (terrain.parallax) terrain = undefined;
        }
      }
      const unresolvedVehiclePaint =
        material === 66 &&
        ground === undefined &&
        !overlay &&
        !cutout &&
        effect === vehiclePropPaintEffect;
      const treeWindBump =
        appearance.authoredTreeNormals && cutout && effect === treeWindCutout.effect;
      const grassBump = appearance.authoredTreeNormals && cutout && (windGrass || staticGrass);
      const batch =
        appearance.authoredTreeNormals && appearance.foliage
          ? readBatchSurface(data, binding, effect, bucket)
          : undefined;
      const layeredBatch =
        appearance.authoredTreeNormals &&
        appearance.foliage &&
        !appearance.coarseGeometry &&
        effect === dualLayerPropEffect &&
        bucket === staticPropMaterialLayout.opaqueBucket &&
        texture &&
        primaryUV &&
        uv?.offset === primaryUV.offset &&
        uv.stride === primaryUV.stride
          ? readLayeredBatch(data, binding, gpu, v, vertexCount, texture)
          : undefined;
      const foliageBump = treeWindBump || grassBump || !!batch || !!layeredBatch;
      let plantSurface: StreetPlantSurface | undefined;
      let bump: string | undefined;
      let bumpStrength: number | undefined;
      if (
        material === 66 &&
        ground === undefined &&
        (!appearance.foliage || foliageBump) &&
        hasNormals &&
        (texture || unresolvedVehiclePaint) &&
        !overlay &&
        !terrain &&
        !road &&
        !room &&
        !propLayers?.parallax &&
        uv?.offset === primaryUV?.offset
      ) {
        const vehicleNormalStrength = unresolvedVehiclePaint
          ? readVehiclePropPaintNormalStrength(data, binding)
          : undefined;
        const normal =
          layeredBatch?.normal ??
          reflectedColorBinding(
            data,
            binding,
            unresolvedVehiclePaint ? vehiclePropPaintNormal.bindingHash : normalBindingHash,
          );
        if (
          normal &&
          normal !== neutralSurfaceNormalTexture &&
          normal !== texture &&
          (!unresolvedVehiclePaint || vehicleNormalStrength !== undefined)
        ) {
          const tangent = terrainTangentStream(gpu, v, vertexCount, placement);
          if (tangent) {
            (appearance.terrainTangents ??= []).push({ first: base, values: tangent });
            if (grassBump && normals && effect === grassBatchFacingWindEffect)
              encodeFacingGrass(gpu, v, base, vertexCount, vertices, normals, tangent);
            bump = layeredBatch?.bump ?? terrainTexturePrefix + "normal:" + normal;
            if (unresolvedVehiclePaint) bumpStrength = vehicleNormalStrength;
            if (layeredBatch) {
              appendLayeredBatch(layeredBatch, vertexCount, base, vertices, appearance);
              bumpStrength = layeredBatch.normalGain;
              plantSurface = layeredBatch.material;
            } else if (batch) {
              appendBatchTint(batch, vertexCount, base, vertices, appearance);
              bumpStrength = batch.normalGain;
              plantSurface = batch.material;
            } else if (foliageBump) {
              const grass = grassBump
                ? readGrassNormalParameters(data, binding, windGrass)
                : undefined;
              bumpStrength = treeWindBump
                ? readTreeWindBumpStrength(data, binding)
                : (grass?.scale ?? 1);
              const spec = reflectedColorBinding(data, binding, foliageSpecBindingHash);
              if (spec && spec !== normal && spec !== texture) {
                plantSurface = {
                  spec: terrainTexturePrefix + "normal:" + spec,
                  grazing: treeWindBump
                    ? readTreeGrazingRoughness(data, binding)
                    : (grass?.grazing ?? 0),
                  terrainNormalBlend: grassBump ? (grass?.mix ?? 0) : undefined,
                };
              }
            }
            if (effect === standardPaletteEffect) {
              // Standard's first material buffer stores reflected Bumpiness at +0x6c.
              bumpStrength = 1;
              const table = systemReference(data, binding + 8, 8);
              const constants = table < 0 ? -1 : systemReference(data, table, 0x70);
              if (constants >= 0) {
                const strength = data.getFloat32(constants + 0x6c, true);
                if (Number.isFinite(strength)) bumpStrength = strength;
              }
            }
          }
        }
      }
      if (unresolvedVehiclePaint) {
        // The paint shader treats the reflected images as data inputs to
        // a runtime color expression. None can stand in for its paint output.
        texture = null;
        for (let j = 0; j < vertexCount; j++)
          vertices[(base + j) * 4 + 3] = unresolvedVehiclePaintMaterial;
      }
      if (decalLayers && texture && blend)
        (appearance.decalBlend ??= []).push({ first: base, values: blend });
      if (retroChannels && decalLayers && texture)
        (appearance.road ??= []).push({ first: base, ...retroChannels });
      else if ((terrain?.vertexWeightUV || terrain?.vertexBlend) && terrainChannels)
        (appearance.road ??= []).push({ first: base, ...terrainChannels });
      else if (road && channels) (appearance.road ??= []).push({ first: base, ...channels });
      let textureBounds: Bounds | undefined;
      if (
        ground === false ||
        terrain ||
        road ||
        (ground === undefined && (texture || bump) && !overlay)
      ) {
        let left = Infinity,
          bottom = Infinity,
          low = Infinity,
          right = -Infinity,
          top = -Infinity,
          high = -Infinity;
        for (let j = first; j < indices.length; j++) {
          const at = indices[j] * 4;
          const x = vertices[at],
            y = vertices[at + 1],
            z = vertices[at + 2];
          left = Math.min(left, x);
          bottom = Math.min(bottom, y);
          low = Math.min(low, z);
          right = Math.max(right, x);
          top = Math.max(top, y);
          high = Math.max(high, z);
        }
        textureBounds = [left, bottom, low, right, top, high];
        if (terrain?.parallax) {
          const page =
            ordinal === undefined
              ? undefined
              : sectorTerrainPage(
                  drawableName,
                  ordinal,
                  part,
                  [left + origin[0], bottom + origin[1], right + origin[0], top + origin[1]],
                  "blend",
                );
          if (page) {
            terrain.parallax.origin = page.control.sector.origin;
            if (
              terrain.parallax.fixedPrimary ||
              !hasTerrainSectorWeight(gpu, v, vertexCount, terrain.sectorReroute)
            ) {
              // Keep the fifth term in the height normalization. With no
              // routed or painted contribution, its color page is unused.
              terrain.sectorHeightBlend = true;
            } else {
              terrain.sectorBlendPage = page.control.id;
              (appearance.dynamic ??= []).push(page);
            }
          } else if (terrain.spxLocal) terrain.parallax = undefined;
          else terrain = undefined;
        }
        if (
          terrain &&
          ground === false &&
          (effect === dpmUberGroundEffect ||
            effect === sectorBlendedGroundEffect ||
            effect === fixedUVLandscapeEffect ||
            effect === vertexBlendedGroundEffect) &&
          ordinal !== undefined &&
          normals &&
          fullTerrainSectorProjection(data, gpu, binding, v, vertexCount, normals)
        ) {
          const name = typeof drawable === "string" ? drawable : drawable.name;
          const source = sectorTerrainPage(
            name,
            ordinal,
            part,
            [left + origin[0], bottom + origin[1], right + origin[0], top + origin[1]],
            "close",
          );
          if (source) {
            const pages = (appearance.dynamic ??= []);
            const existing = pages.find(
              (page) =>
                page.sectorOnly &&
                page.localDetail &&
                page.bounds.every((value, axis) => value === source.bounds[axis]),
            );
            if (!existing) pages.push(source);
            terrain.sectorPage = (existing ?? source).control.id;
          }
        }
      }
      // Open landscape surfaces can cross the skyline through their backs.
      // Paired translucent faces need just one contribution at each pixel.
      const singleSided =
        (ground === undefined &&
          material === 66 &&
          bucket === 0 &&
          singleSidedLandscapeEffects.has(effect)) ||
        Boolean(
          alphaSurfaceOpacity &&
          texture &&
          opposingSurfaceFaces(vertices, indices, first, base, appearance.uv, alphaSurfaceOpacity),
        );
      const span = appearance.spans.at(-1);
      // Vehicle prop paint needs the frame's remapped paint records. A loaded
      // slot-zero image is still only a fallback for this material.
      const unsupportedEffect = vehiclePropPaintEffects.has(effect) ? effect : undefined;
      if (
        localDpmCount === undefined &&
        !road &&
        !terrain &&
        !decalLayers &&
        !surfaceDecalBlend &&
        !propLayers &&
        !instancePalette &&
        !staticLayers &&
        !room &&
        span &&
        // Adjacent levels often reuse the same shader and atlas. Their
        // independent index ranges must survive material run merging.
        (!group || span.first >= firstIndex) &&
        !span.road &&
        !span.terrain &&
        !span.decalLayers &&
        !span.surfaceDecalBlend &&
        !span.propLayers &&
        !span.instancePalette &&
        !span.staticLayers &&
        !span.room &&
        span.texture === texture &&
        span.terrainLodDiffuse?.secondary === terrainLodDiffuse?.secondary &&
        span.unsupportedEffect === unsupportedEffect &&
        span.decalTintMask === decalTintMask &&
        span.surfacePalette === surfacePalette &&
        span.surfacePaletteMaskScale === dirtPalette?.scale &&
        span.surfacePaletteBackBlend === dirtPalette?.backBlend &&
        !span.surfacePaletteAlternate &&
        !surfacePaletteAlternate &&
        span.pairedSignBacking === pairedSignBacking &&
        span.bump === bump &&
        span.bumpStrength === bumpStrength &&
        span.plantSurface?.spec === plantSurface?.spec &&
        span.plantSurface?.terrainNormalBlend === plantSurface?.terrainNormalBlend &&
        span.plantSurface?.grazing === plantSurface?.grazing &&
        span.plantSurface?.reliefScale === plantSurface?.reliefScale &&
        span.plantSurface?.reliefBias === plantSurface?.reliefBias &&
        span.ground === ground &&
        span.cutout === cutout &&
        span.softFoliageEdges === softFoliageEdges &&
        span.grassCoverageGain === grassCoverageGain &&
        (diffuseCutout
          ? diffuseCutout.length === span.diffuseCutout?.length &&
            diffuseCutout.every((value, lane) => value === span.diffuseCutout?.[lane])
          : !span.diffuseCutout) &&
        span.overlay === overlay &&
        span.frontOnlyDecal === frontOnlyDecal &&
        Boolean(span.singleSided) === singleSided &&
        span.groundBlend === groundBlend &&
        span.vertexOpacity === vertexOpacity &&
        span.noDecalColor === noDecalColor &&
        span.fallback === fallback
      ) {
        span.count += indices.length - first;
        if (textureBounds && span.textureBounds)
          for (let axis = 0; axis < 3; axis++) {
            span.textureBounds[axis] = Math.min(span.textureBounds[axis], textureBounds[axis]);
            span.textureBounds[axis + 3] = Math.max(
              span.textureBounds[axis + 3],
              textureBounds[axis + 3],
            );
          }
      } else if (localDpmCount !== 0)
        appearance.spans.push({
          first,
          count: localDpmCount ?? indices.length - first,
          texture,
          unsupportedEffect,
          bump,
          bumpStrength,
          plantSurface,
          ground,
          cutout,
          softFoliageEdges,
          grassCoverageGain,
          diffuseCutout,
          overlay,
          frontOnlyDecal,
          singleSided: singleSided || undefined,
          groundBlend,
          vertexOpacity,
          noDecalColor,
          fallback,
          textureBounds,
          road,
          terrain,
          terrainLodDiffuse,
          decalLayers,
          terrainDecal: terrainDecal?.material,
          retroBlend: decalLayers ? two?.retroBlend : undefined,
          retroPrimaryUV0: decalLayers ? two?.retroPrimaryUV0 : undefined,
          decalTintMasks,
          decalTintMask,
          surfacePalette,
          surfacePaletteMaskScale: dirtPalette?.scale,
          surfacePaletteBackBlend: dirtPalette?.backBlend,
          surfacePaletteAlternate,
          instancePalette,
          pairedSignBacking,
          surfaceDecalBlend,
          propLayers,
          staticLayers,
          room,
        });
      if (localDpmCount !== undefined) {
        const mixedFirst = first + localDpmCount;
        if (mixedDpmCount && terrain && localDpmMask) {
          const mixed: TerrainLayers = {
            ...terrain,
            textures: [localDpmMask, ...terrain.textures],
            layerUV: terrain.vertexWeightUV,
            vertexWeightUV: undefined,
            vertexBlend: true,
            nativeLocalBlend: true,
            maskUV: 3,
          };
          appearance.spans.push({
            first: mixedFirst,
            count: mixedDpmCount,
            texture: null,
            ground,
            singleSided: singleSided || undefined,
            fallback,
            textureBounds,
            terrain: mixed,
          });
        } else mixedDpmCount = 0;
      }
      if (localDpmCount !== undefined && first + localDpmCount + mixedDpmCount < indices.length) {
        const tail = first + localDpmCount + mixedDpmCount;
        const flatNormals =
          !placement.linear && placement.scale[0] === placement.scale[1] ? normals : undefined;
        const composed =
          ordinal !== undefined &&
          flatNormals &&
          appendDynamicTerrain(
            data,
            gpu,
            binding,
            v,
            base,
            vertexCount,
            origin,
            vertices,
            indices,
            tail,
            appearance,
            drawableName,
            ordinal,
            part,
            fallback,
            flatNormals,
            placement,
            true,
          );
        if (!composed)
          appearance.spans.push({
            first: tail,
            count: indices.length - tail,
            texture: null,
            ground,
            fallback,
            textureBounds,
          });
        const residual = appearance.spans.at(-1)!;
        if (
          terrain &&
          sectorBlendWeights &&
          ordinal !== undefined &&
          residual.first >= tail &&
          !residual.texture &&
          textureBounds
        ) {
          const [left, bottom, , right, top] = textureBounds;
          const page = sectorTerrainPage(
            drawableName,
            ordinal,
            part,
            [left + origin[0], bottom + origin[1], right + origin[0], top + origin[1]],
            "blend",
          );
          if (page) {
            (appearance.dynamic ??= []).push(page);
            // The decal blend attribute is idle on this opaque terrain draw.
            (appearance.decalBlend ??= []).push({ first: base, values: sectorBlendWeights });
            residual.textureBounds = textureBounds;
            residual.terrain = { ...terrain, sectorBlendPage: page.control.id };
          }
        }
      }
    }
  }
}

function opposingSurfaceFaces(
  vertices: number[],
  indices: number[],
  first: number,
  base: number,
  uv: number[],
  opacity: Uint8Array,
) {
  const count = indices.length - first;
  if (!count || count % 6 !== 0) return false;
  const corners = Array.from(opacity, (alpha, offset) => {
    const index = base + offset,
      position = index * 4,
      texel = index * 2;
    return `${vertices[position]},${vertices[position + 1]},${vertices[position + 2]},${uv[texel]},${uv[texel + 1]},${alpha}`;
  });
  const pairs = new Map<string, number>();
  for (let index = first; index < indices.length; index += 3) {
    const a = corners[indices[index] - base],
      b = corners[indices[index + 1] - base],
      c = corners[indices[index + 2] - base];
    if (a === undefined || b === undefined || c === undefined || a === b || b === c || a === c)
      return false;
    const key = [a, b, c].sort().join("|");
    const winding = Number(a > b) + Number(a > c) + Number(b > c);
    const side = winding % 2 === 0 ? 1 : -1;
    const previous = pairs.get(key);
    if (previous === undefined) pairs.set(key, side);
    else if (previous === -side) pairs.set(key, 0);
    else return false;
  }
  return pairs.size * 6 === count;
}
