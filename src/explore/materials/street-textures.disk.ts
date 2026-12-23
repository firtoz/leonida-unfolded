import { batchInputs, batchImage, batchBlocks } from "./street-batch-textures";
import {
  neutralSurfaceNormalTexture,
  streetTerrainBlocks,
  opaqueMaterialBTexture,
  streetTextureAlphaCutout,
} from "./street-material-constants";
import { terrainBaseLayout } from "./street-color-block-layout";
import type { Archive } from "../../archives/archive.disk";
import { inflate, view } from "../../archives/archive";
import { decodeBcpackBc1 } from "../../textures/bcpack";
import {
  readableRoadMasks,
  retroDecalControls,
  roadDecalControl,
  roadWeightPrefix,
  elevatedRoadWeightPrefix,
  projectedRoadWeightPrefix,
  roadHeightPrefix,
  roadControlPrefix,
  roadSurfacePrefix,
  roadTintPrefix,
  roadSurfaceTintPrefix,
  roadHeightBlueAlpha,
  type RoadHeightMip,
} from "./street-road-material";
import { streetSignFontPack, streetSignFontTexture } from "./street-sign-font";
import {
  authoredDiffusePrefix,
  detailAtlasSlicePrefix,
  materialMaskChainPrefix,
  roomGlassTexturePrefix,
  signGlyphPrefix,
  terrainHeightPrefix,
  isTerrainColorChain,
  terrainNormalPrefix,
  batchReliefPrefix,
  batchSurfacePrefix,
  layeredBatchPrefix,
  terrainParallaxControlPrefix,
  terrainTexturePrefix,
  terrainWeightPrefix,
  terrainRgbWeightPrefix,
  waterScumTexturePrefix,
  type StreetBlockTexture,
  type StreetTextureImage,
} from "../terrain/street-terrain-material";
import {
  closeMaterialPrefix,
  compressedMaterialFormats,
  compressedRoadColorFormats,
  streetBudgets,
} from "../streaming/street-capacity";
import { bc1, textureChunkSize, type Image, type Pack, type Texture } from "../../textures/texture";
import { loadPack, readMip, readTextureChunk } from "../../textures/texture-pack.disk";
import {
  decodeInlandWaterHeightCoverage,
  inlandWaterHeightBytes,
} from "../water/street-inland-water";
import {
  detailAtlasPackPath,
  imposterAtlasPackPath,
  poolBlockFormat,
  readImposterBc1Mips,
  readImposterBc7Mips,
  readPoolBc1,
  readPoolBc1BlockChain,
  readPoolColorChain,
  readPoolBc1Chain,
  readPoolBc4Top,
  readPoolBc16,
  readPoolBc7ArraySlice,
  readPoolBc7Chain,
} from "../../textures/texture-pool-blocks";
import { readStreetCube } from "../environment/street-cube-texture";
import {
  readCompressedCloseColor,
  readCompressedWideWeights,
  readCompressedBaseColor,
  readColor,
  readPackedBc1,
  readSignGlyph,
  readCloseColor,
  readTerrainLayerInput,
  isRectangularAlphaMask,
  readRectangularAlphaMask,
  readRoadMask,
  authoredTerrainMips,
  combineBatchSurface,
  groundColor,
  readDecalControl,
} from "./street-texture-inputs.disk";
import {
  findTexture,
  supportedColor,
  decodeBc7Level,
  decodePoolColor,
  hasCutoutAlpha,
  readWitnessedBc7,
  decodePoolBcChannels,
  packedWideWeights,
  decodeMaterialBlocks,
  bc1Tiles64K,
  halfStreetColor,
} from "./street-texture-decode-memory";
import { isStreetTexturePack, isVehicleTexturePack } from "./street-texture-pack-path";

const compactMaskPackPath = "data/ttdb/weapons/ttdb_weapons.ttpf";
const alphaOnlyDxgiFormat = 65;
const srgbBc1DxgiFormat = 72;
const terrainTintMipSide = 512;
const compactMaskKeys = new Set([
  "0x3fb347dace547ef9",
  "0xa73870c6f65968be",
  "0xbdd5994b03e7048d", // Constant-opacity room projection.
  opaqueMaterialBTexture,
]);

// Five consecutive zlib pages of the EDUP texture alias table in the optional archive.
const duplicateTexturePages = [
  [0xb6ca000, 0xd1cf],
  [0xb6d71d0, 0xd26d],
  [0xb6e4440, 0xd1ad],
  [0xb6f15f0, 0xd076],
  [0xb6fe670, 0xf753],
] as const;
async function textureAliases(archive: Archive) {
  const [base] = duplicateTexturePages[0],
    [end, length] = duplicateTexturePages.at(-1)!;
  const raw = await archive.read(base, end + length - base);
  const table = new Uint8Array(duplicateTexturePages.length * 65536);
  for (const [page, [offset, stored]] of duplicateTexturePages.entries()) {
    const content = inflate(raw.subarray(offset - base, offset - base + stored), 65536);
    if (content.length !== 65536) return;
    table.set(content, page * 65536);
  }
  const meta = view(table),
    count = meta.getUint32(4, true);
  if (meta.getUint32(0, false) !== 0x45445550 || count !== 17431 || 8 + 16 * count > table.length)
    return;
  const aliases = new Map<string, string>();
  let previous = 0n;
  const id = (key: bigint) => "0x" + key.toString(16).padStart(16, "0");
  for (let i = 0; i < count; i++) {
    const at = 8 + i * 16,
      alias = meta.getBigUint64(at, true),
      target = meta.getBigUint64(at + 8, true);
    if (alias <= previous || !target) return;
    aliases.set(id(alias), id(target));
    previous = alias;
  }
  return aliases;
}

export class StreetTextures {
  private readonly sourcePacks = new Map<Archive, Promise<Pack | null>>();
  private readonly routes = new Map<Archive, { shard: number; mask: number }>();
  private readonly materialSources: Archive[];
  private readonly terrainSources: Archive[];
  private readonly vehicleSources: Archive[];
  private aliases?: ReturnType<typeof textureAliases>;
  constructor(
    private readonly archives: Map<string, Archive>,
    terrainPacks: Map<string, Pack>,
    profiled?: ReadonlySet<Archive>,
    private readonly verify?: (archive: Archive) => Promise<void>,
  ) {
    const sources = [...archives.values()];
    this.terrainSources = [
      ...Array.from(terrainPacks.values(), (pack) => pack.source),
      ...sources.filter(
        (archive) =>
          archive.path.startsWith("data/ttdb/terrain/") && !terrainPacks.has(archive.path),
      ),
    ];
    this.materialSources = [
      ...sources.filter(
        (archive) => isStreetTexturePack(archive.path) && !isVehicleTexturePack(archive.path),
      ),
      ...this.terrainSources,
    ];
    this.vehicleSources = sources.filter((archive) => isVehicleTexturePack(archive.path));
    for (const pack of terrainPacks.values())
      this.sourcePacks.set(pack.source, Promise.resolve(pack));
    // The build's fingerprinted numbered packs follow the native ID mask.
    // Additional user-supplied packs keep the ordinary catalog lookup.
    for (const source of profiled ?? []) {
      const suffix = /_(\d+)_(\d+)\.ttpf$/.exec(source.path);
      if (!suffix) continue;
      const shard = Number(suffix[1]),
        mask = Number(suffix[2]);
      if (mask > 0 && mask <= 255 && shard <= mask && (mask & (mask + 1)) === 0)
        this.routes.set(source, { shard, mask });
    }
  }

  private async aliasFor(key: string) {
    const archive = this.archives.get("textures.rpf");
    if (!archive) return;
    this.aliases ??= (async () => {
      await this.verify?.(archive);
      return textureAliases(archive);
    })().catch(() => undefined);
    return (await this.aliases)?.get(key);
  }

  private pack(source: Archive) {
    let pack = this.sourcePacks.get(source);
    if (!pack) {
      pack = (async () => {
        await this.verify?.(source);
        return loadPack(source);
      })().catch(() => null);
      this.sourcePacks.set(source, pack);
    }
    return pack;
  }

  private candidatePackLoads(key: string, sources = this.materialSources) {
    const lowByte = /^0x[0-9a-f]{16}$/.test(key) ? Number.parseInt(key.slice(-2), 16) : undefined;
    const candidates = sources.filter((source) => {
      const route = this.routes.get(source);
      return !route || lowByte === undefined || (lowByte & route.mask) === route.shard;
    });
    return candidates.map((source) => this.pack(source));
  }

  private candidatePacks(key: string, sources = this.materialSources) {
    return Promise.all(this.candidatePackLoads(key, sources));
  }

  private async findSource(key: string) {
    return (
      (await this.findSourceInPacks(key, this.materialSources)) ??
      this.findSourceInPacks(key, this.vehicleSources)
    );
  }

  private async findSourceInPacks(key: string, sources: Archive[]) {
    let fallback: { pack: Pack; texture: Texture } | undefined;
    // Pack reads overlap. Check them in precedence order so an early match
    // can return while lower-precedence catalogs are still opening.
    for (const load of this.candidatePackLoads(key, sources)) {
      const pack = await load;
      if (!pack) continue;
      const texture = findTexture(pack, key);
      if (!texture) continue;
      if (supportedColor(texture.mode) || key === roadDecalControl) return { pack, texture };
      if (
        !fallback &&
        (readableRoadMasks.has(key) ||
          (texture.surface?.dimension === 1 &&
            texture.surface.depth === 1 &&
            (poolBlockFormat(texture) !== undefined ||
              isRectangularAlphaMask(texture) ||
              (texture.surface.format === alphaOnlyDxgiFormat &&
                texture.width === 4 &&
                texture.height === 4) ||
              texture.surface.format === 98 ||
              texture.surface.format === 99)) ||
          [0x239, 0x311, 0x313, 0xe0, 0xe1, 0xe3].includes(texture.mode))
      )
        fallback = { pack, texture };
    }
    return fallback;
  }

  async waterHeightCoverage(key: string) {
    for (const pack of await this.candidatePacks(key)) {
      if (!pack) continue;
      const texture = findTexture(pack, key);
      if (!texture) continue;
      const size = inlandWaterHeightBytes(texture);
      if (size === undefined || textureChunkSize(pack, texture.start) !== size) continue;
      const bytes = await readTextureChunk(pack, texture.start, size);
      const coverage = bytes && decodeInlandWaterHeightCoverage(texture, bytes);
      if (coverage) return coverage;
    }
    return null;
  }

  async interiorCube(key: string) {
    const read = async (id: string) => {
      for (const pack of await this.candidatePacks(id)) {
        if (!pack) continue;
        const texture = findTexture(pack, id);
        if (texture?.surface?.dimension !== 2) continue;
        const cube = await readStreetCube(pack, texture);
        if (cube) return cube;
      }
      return null;
    };
    const direct = await read(key);
    if (direct) return direct;
    const alias = await this.aliasFor(key);
    return alias && alias !== key ? read(alias) : null;
  }

  private async findSourceWithAlias(key: string) {
    const direct = await this.findSource(key);
    if (direct) return direct;
    const alias = await this.aliasFor(key);
    return alias ? this.findSource(alias) : undefined;
  }

  private async closeColorSource(id: string) {
    const key = id.slice(closeMaterialPrefix.length);
    return this.findSourceWithAlias(
      key.startsWith(roadSurfacePrefix) ? key.slice(roadSurfacePrefix.length) : key,
    );
  }

  async compressedCloseColor(id: string, supported: number) {
    const source = await this.closeColorSource(id);
    return source ? readCompressedCloseColor(source.pack, source.texture, supported) : null;
  }

  async compressedRoadColor(id: string, supported: number): Promise<StreetBlockTexture | null> {
    const source = await this.closeColorSource(id);
    if (!source) return null;
    const { pack, texture } = source;
    if (Math.max(texture.width, texture.height) <= 512) return null;
    const format =
      texture.surface?.format === 72 ? "bc1" : texture.surface?.format === 99 ? "bc7" : undefined;
    if (!format || !(supported & compressedRoadColorFormats[format])) return null;
    let levels: StreetBlockTexture["levels"], tail: Image;
    if (format === "bc1") {
      const chain = await readPoolBc1BlockChain(pack, texture, srgbBc1DxgiFormat, true);
      if (!chain?.tail) return null;
      levels = chain.levels;
      tail = chain.tail;
    } else {
      const chain = await readPoolBc7Chain(pack, texture);
      if (!chain?.length) return null;
      levels = chain;
      tail = await decodeBc7Level(chain.at(-1)!);
    }
    const sums = [0, 0, 0];
    for (let at = 0; at < tail.rgba.length; at += 4) {
      sums[0] += tail.rgba[at];
      sums[1] += tail.rgba[at + 1];
      sums[2] += tail.rgba[at + 2];
    }
    // The browser's projected-road approximation needs a constant reference.
    const flux = sums.map((sum) => {
      const srgb = sum / (255 * tail.width * tail.height);
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    });
    return {
      format,
      levels,
      roadColorLuminance: 0.2126 * flux[0] + 0.7152 * flux[1] + 0.0722 * flux[2],
    };
  }

  async compressedRoomGlass(id: string): Promise<StreetBlockTexture | null> {
    const source = await this.findSourceWithAlias(id.slice(roomGlassTexturePrefix.length));
    if (!source) return null;
    const levels = await readPoolBc7Chain(source.pack, source.texture);
    return levels ? { format: "bc7", levels } : null;
  }

  async terrainBlockChain(id: string, supported: number): Promise<StreetBlockTexture | null> {
    if (id.startsWith(layeredBatchPrefix)) {
      const batch = batchInputs(id);
      if (!batch) return null;
      // Array planes use linear blocks, including the largest mip.
      const codec = supported & compressedMaterialFormats[batch.format];
      if (!codec) return null;
      const inputs = await Promise.all(
        batch.sources.map((source) => this.terrainBlockChain(source, codec)),
      );
      return batchBlocks(inputs, batch.format);
    }
    const diffuse = id.startsWith(authoredDiffusePrefix);
    const authoredColor = isTerrainColorChain(id);
    const normal = id.startsWith(terrainNormalPrefix);
    const height = id.startsWith(terrainHeightPrefix);
    const weights = id.startsWith(terrainWeightPrefix);
    const surfaceChain = height || normal || diffuse || authoredColor;
    const prefix = diffuse
      ? authoredDiffusePrefix
      : normal
        ? terrainNormalPrefix
        : weights
          ? id.startsWith(terrainRgbWeightPrefix)
            ? terrainRgbWeightPrefix
            : terrainWeightPrefix
          : height
            ? terrainHeightPrefix
            : materialMaskChainPrefix;
    const key = authoredColor
      ? id.slice(terrainTexturePrefix.length).split(":")[1]
      : id.slice(prefix.length);
    const source =
      !height && compactMaskKeys.has(key)
        ? await this.findSource(key)
        : await this.findSourceWithAlias(key);
    if (!source) return null;
    const { pack, texture } = source,
      { surface } = texture;
    if (surface?.dimension !== 1 || surface.depth !== 1) return null;
    // GPU block textures require aligned base dimensions. Single diffuse
    // levels rely on generated mips and still need a decoded image.
    if (
      surfaceChain &&
      (texture.width % streetTerrainBlocks.side || texture.height % streetTerrainBlocks.side)
    )
      return null;
    if (diffuse && surface.mipLevels === 1) return null;
    if (weights)
      return supported & compressedMaterialFormats.bc1
        ? readCompressedWideWeights(pack, texture)
        : null;
    const color = surface.format;
    const bc7 = diffuse ? 99 : 98;
    // Only the full BC1 chain shares the authoredTerrainMips decode and mip policy.
    if (
      authoredColor &&
      (surface.mipLevels <= 1 ||
        texture.width * texture.height < streetTerrainBlocks.minimumColorUploadTexels)
    )
      return null;
    const codec =
      (color === 72 && (diffuse || normal || authoredColor)) ||
      (color === 71 && (normal || authoredColor))
        ? color
        : !authoredColor && color === bc7
          ? bc7
          : undefined;
    if (!codec) return null;
    const format = codec === bc7 ? "bc7" : "bc1";
    if (!(supported & compressedMaterialFormats[format])) return null;
    const tileLayout =
      surfaceChain && supported & compressedMaterialFormats.tiled
        ? terrainBaseLayout(format, texture.tileMode === 0, texture.width, texture.height)
        : undefined;
    const chain = await readPoolColorChain(pack, texture, codec, { keepBaseTiles: !!tileLayout });
    if (!chain) return null;
    const levels: StreetBlockTexture["levels"] = chain.levels;
    if (tileLayout) levels[0].tileLayout = tileLayout;
    return { format, levels };
  }

  async compressedRoadHeight(id: string, supported: number): Promise<StreetBlockTexture | null> {
    const source = await this.findSourceWithAlias(id.slice(roadHeightPrefix.length));
    if (!source) return null;
    const { pack, texture } = source;
    if (texture.surface?.format === 71 && supported & compressedMaterialFormats.bc1) {
      const chain = await readPoolBc1BlockChain(pack, texture, 71);
      return chain ? { format: "bc1", levels: chain.levels } : null;
    }
    if (!(supported & compressedMaterialFormats.bc7)) return null;
    const levels = await readPoolBc7Chain(pack, texture, 98, true);
    return levels?.length ? { format: "bc7", levels } : null;
  }

  async roadHeightMips(id: string): Promise<RoadHeightMip[] | null> {
    const source = await this.findSourceWithAlias(id.slice(roadHeightPrefix.length));
    if (!source) return null;
    const { pack, texture } = source;
    if (texture.surface?.format === 71) {
      const levels = await readPoolBc1Chain(pack, texture);
      return (
        levels?.map(({ width, height, rgba }) => ({
          width,
          height,
          channels: roadHeightBlueAlpha(rgba),
        })) ?? null
      );
    }
    const chain = await readPoolBc7Chain(pack, texture, 98, true);
    if (!chain?.length) return null;
    // The blend uses blue for height and alpha for tint coverage.
    const levels: RoadHeightMip[] = [];
    for (const mip of chain) {
      const { width, height, rgba } = await decodeBc7Level(mip);
      levels.push({ width, height, channels: roadHeightBlueAlpha(rgba) });
    }
    return levels;
  }

  async compressedBaseColor(id: string) {
    if (id.startsWith(roadWeightPrefix)) {
      const key = id.slice(roadWeightPrefix.length);
      if (!/^0x[0-9a-f]{16}$/.test(key)) return null;
      const source = await this.findSourceWithAlias(key);
      if (!source) return null;
      return readCompressedWideWeights(source.pack, source.texture);
    }
    if (
      !/^0x[0-9a-f]{16}$/.test(id) ||
      readableRoadMasks.has(id) ||
      id === roadDecalControl ||
      retroDecalControls.has(id)
    )
      return null;
    const source = await this.findSourceWithAlias(id);
    return source ? readCompressedBaseColor(source.pack, source.texture) : null;
  }

  async imposterMips(key: bigint, minimum: number) {
    const archive = this.archives.get(imposterAtlasPackPath);
    const pack = archive && (await this.pack(archive));
    if (!pack) return [];
    const texture = findTexture(pack, "0x" + key.toString(16).padStart(16, "0"));
    if (!texture) return [];
    const target = streetBudgets.materialSide;
    const images = await readImposterBc1Mips(pack, texture, target, minimum);
    for await (const level of readImposterBc7Mips(pack, texture, target, minimum))
      images.push(await decodeBc7Level(level));
    if (images.length) return images;
    const image = await readColor(pack, texture);
    return image ? [image] : [];
  }

  async screenColor(id: string, target: number) {
    if (
      !/^0x[0-9a-f]{16}$/.test(id) ||
      readableRoadMasks.has(id) ||
      id === roadDecalControl ||
      retroDecalControls.has(id)
    )
      return null;
    const source = await this.findSourceWithAlias(id);
    if (!source) return null;
    const { pack, texture } = source;
    const format = poolBlockFormat(texture);
    if (format === 1)
      return (
        (await readPoolBc1(pack, texture, target, true)) ??
        (texture.mode >> 3 === 72 ? readPackedBc1(pack, texture, target) : null)
      );
    if (format === 3 || format === 7) {
      const mip = await readPoolBc16(pack, texture, target, format);
      return mip ? decodePoolColor(mip, format) : null;
    }
    return texture.mode >> 3 === 72 ? readPackedBc1(pack, texture, target) : null;
  }

  async nativeBaseColor(id: string): Promise<StreetTextureImage | StreetBlockTexture | null> {
    if (id === roadDecalControl || retroDecalControls.has(id) || readableRoadMasks.has(id))
      return this.image(id, false);
    const source = await this.findSourceWithAlias(id);
    if (!source) return null;
    const { pack, texture } = source;
    const base: StreetTextureImage | StreetBlockTexture | null = await readColor(
      pack,
      texture,
      false,
      readWitnessedBc7,
    );
    if (!base || texture.surface?.format !== 99 || texture.surface.mipLevels < 2) return base;
    const block = streetTextureAlphaCutout.bcBlockSide;
    const { width, height } = "format" in base ? base.levels[0] : base;
    if (width % block || height % block) return base;
    if ("rgba" in base) base.alphaCutout ??= hasCutoutAlpha(base);
    if (!base.alphaCutout) return base;

    // Minified cutouts can carry extra coverage in the authored levels.
    // Preserve the admitted base size and fall back on incomplete chains.
    const levels = await readPoolBc7Chain(
      pack,
      texture,
      texture.surface.format,
      false,
      Math.max(width, height),
    ).catch(() => null);
    if (!levels || levels.length < 2 || levels[0].width !== width || levels[0].height !== height)
      return base;
    return { format: "bc7", levels, alphaCutout: true };
  }

  async image(
    id: string,
    ground: boolean,
    terrainMips = true,
    terrainBaseOnly = false,
  ): Promise<StreetTextureImage | null> {
    if (id.startsWith(layeredBatchPrefix)) {
      const batch = batchInputs(id);
      if (!batch) return null;
      return batchImage(await Promise.all(batch.sources.map((source) => this.image(source, true))));
    }
    if (id.startsWith(batchSurfacePrefix)) {
      const prefix = id.startsWith(batchReliefPrefix) ? batchReliefPrefix : batchSurfacePrefix;
      const [maskId, specId, extra] = id.slice(prefix.length).split(":");
      if (!maskId || !specId || extra !== undefined) return null;
      const [packed, spec] = await Promise.all([
        this.findSourceWithAlias(maskId),
        this.findSourceWithAlias(specId),
      ]);
      if (!packed || !spec) return null;
      const [mask, roughness] = await Promise.all([
        authoredTerrainMips(packed.pack, packed.texture),
        authoredTerrainMips(spec.pack, spec.texture),
      ]);
      return mask && roughness ? combineBatchSurface(mask, roughness) : null;
    }
    if (id.startsWith(signGlyphPrefix)) {
      const key = id.slice(signGlyphPrefix.length);
      if (key === streetSignFontTexture) {
        const archive = this.archives.get(streetSignFontPack),
          pack = archive && (await this.pack(archive));
        const texture = pack && findTexture(pack, key);
        return pack && texture ? readSignGlyph(pack, texture) : null;
      }
      const source = await this.findSourceWithAlias(key);
      return source ? readSignGlyph(source.pack, source.texture) : null;
    }
    if (id.startsWith(detailAtlasSlicePrefix)) {
      const index = id.slice(detailAtlasSlicePrefix.length);
      const archive = this.archives.get(detailAtlasPackPath);
      if (!archive || !/^\d{1,2}$/.test(index)) return null;
      const pack = await this.pack(archive);
      if (!pack) return null;
      const descriptor = findTexture(pack, "0x682239aa6044d0fa");
      const blocks = descriptor && (await readPoolBc7ArraySlice(pack, descriptor, Number(index)));
      if (!blocks) return null;
      const levels = [];
      for (const level of blocks) levels.push(await decodeBc7Level(level));
      const [base, ...authoredMips] = levels;
      return { ...base, authoredMips };
    }
    if (id.startsWith(closeMaterialPrefix)) {
      const source = await this.closeColorSource(id);
      if (!source) return null;
      const { pack, texture } = source;
      if (ground || id.startsWith(closeMaterialPrefix + roadSurfacePrefix)) {
        const target = Math.max(texture.width, texture.height);
        if (target <= 512) return null;
        if (id.startsWith(closeMaterialPrefix + roadSurfacePrefix)) {
          let levels: Image[] | null = null;
          if (texture.surface?.format === 72) levels = await readPoolBc1Chain(pack, texture);
          else if (texture.surface?.format === 99) {
            const blocks = await readPoolBc7Chain(pack, texture);
            if (blocks) {
              levels = [];
              for (const level of blocks) levels.push(await decodeBc7Level(level));
            }
          }
          if (levels?.length) {
            const [base, ...authoredMips] = levels;
            return { ...base, authoredMips };
          }
        }
        if (poolBlockFormat(texture) === 1) {
          const image = await readPoolBc1(pack, texture, target, true);
          if (image && Math.max(image.width, image.height) === target) return image;
        }
      }
      return readCloseColor(pack, texture);
    }
    if (id.startsWith(waterScumTexturePrefix)) {
      const source = await this.findSourceWithAlias(id.slice(waterScumTexturePrefix.length));
      if (!source) return null;
      const { pack, texture } = source;
      // BC7 water decal images use the same packed mip layout as terrain inputs.
      return texture.mode === 0x313
        ? readTerrainLayerInput(pack, texture, "height")
        : readColor(pack, texture);
    }
    const roadWeight = id.startsWith(roadWeightPrefix);
    const elevatedWeight = id.startsWith(elevatedRoadWeightPrefix);
    const projectedWeight = id.startsWith(projectedRoadWeightPrefix);
    if (id.startsWith(roadControlPrefix) || id.startsWith(terrainParallaxControlPrefix)) {
      const prefix = id.startsWith(roadControlPrefix)
        ? roadControlPrefix
        : terrainParallaxControlPrefix;
      const key = id.slice(prefix.length);
      for (const pack of await this.candidatePacks(key)) {
        if (!pack) continue;
        const texture = findTexture(pack, key);
        if (!texture) continue;
        const level = await readPoolBc4Top(pack, texture);
        if (level) return { ...decodePoolBcChannels(level, 1), baseLevelOnly: true };
      }
      return null;
    }
    if (id.startsWith(roadHeightPrefix))
      return this.image(
        terrainTexturePrefix + "height:" + id.slice(roadHeightPrefix.length),
        false,
        false,
      );
    if (id.startsWith(roadTintPrefix))
      return this.image(terrainTexturePrefix + "tint:" + id.slice(roadTintPrefix.length), false);
    if (id.startsWith(roadSurfaceTintPrefix)) {
      const source = await this.findSourceWithAlias(id.slice(roadSurfaceTintPrefix.length));
      if (!source) return null;
      const { pack, texture } = source,
        { width, height, surface } = texture;
      if (surface?.format !== 72 || surface.dimension !== 1 || surface.depth !== 1) return null;
      const levels = await readPoolBc1Chain(pack, texture);
      if (!levels?.length || levels[0].width !== width || levels[0].height !== height) return null;
      const [base, ...authoredMips] = levels;
      return authoredMips.length ? { ...base, authoredMips } : { ...base, baseLevelOnly: true };
    }
    const surface = id.startsWith(roadSurfacePrefix);
    if (surface) id = id.slice(roadSurfacePrefix.length);
    if (roadWeight || id.startsWith(terrainTexturePrefix)) {
      const weightPrefix = elevatedWeight
        ? elevatedRoadWeightPrefix
        : projectedWeight
          ? projectedRoadWeightPrefix
          : roadWeightPrefix;
      const rgbWeights = id.startsWith(terrainRgbWeightPrefix);
      const [role, key] = roadWeight
        ? ["weights", id.slice(weightPrefix.length)]
        : rgbWeights
          ? ["weights", id.slice(terrainRgbWeightPrefix.length)]
          : id.slice(terrainTexturePrefix.length).split(":");
      const maskChain = role === "material-mask-chain";
      const materialMask = maskChain || role === "material-mask";
      const direct = this.findSource(key);
      const fallback = compactMaskKeys.has(key)
        ? undefined
        : this.aliasFor(key).then(async (alias) =>
            alias ? { key: alias, source: await this.findSource(alias) } : undefined,
          );
      void fallback?.catch(() => {});
      let source = await direct;
      let resolvedKey = key;
      if (!source) {
        const alias = await fallback;
        if (alias) {
          resolvedKey = alias.key;
          source = alias.source;
        }
      }
      if (
        !source &&
        (((role === "weights" ||
          materialMask ||
          role === "layer-control" ||
          role === "tint" ||
          role === "diffuse-chain") &&
          compactMaskKeys.has(resolvedKey)) ||
          (role === "normal" && resolvedKey === neutralSurfaceNormalTexture))
      ) {
        const archive = this.archives.get(compactMaskPackPath);
        if (archive) {
          const pack = await this.pack(archive);
          const texture = pack && findTexture(pack, resolvedKey);
          if (pack && texture) source = { pack, texture };
        }
      }
      if (!source) return null;
      // Packed rectangular BC1 weights also occur on locally colored roads.
      if (
        roadWeight &&
        !elevatedWeight &&
        !projectedWeight &&
        source.texture.width !== source.texture.height &&
        !packedWideWeights(source.texture)
      )
        return null;
      if (elevatedWeight) {
        const { texture, pack } = source;
        const { width, height, mode, tileMode, mipCount, start, end } = texture,
          row = start + 2;
        if (
          mode === 0x23b &&
          tileMode === 2 &&
          width === 512 &&
          height === 1024 &&
          mipCount === 6 &&
          end === start + 4 &&
          pack.addresses[row] - pack.addresses[start] === 28672 &&
          textureChunkSize(pack, row) === 65536
        ) {
          const data = await readTextureChunk(pack, row, 65536, decodeBcpackBc1);
          return data ? bc1(data, 256, 512) : null;
        }
        // Some elevated decks bind the same complete rectangular mask as
        // standalone road materials.
        if (readableRoadMasks.has(resolvedKey)) {
          const image = await readRoadMask(pack, texture);
          if (image) return image;
        }
      }
      if (
        role === "layer-control" ||
        ((role === "tint" || role === "diffuse-chain" || maskChain || rgbWeights) &&
          source.texture.surface?.format === alphaOnlyDxgiFormat)
      ) {
        const { pack, texture } = source;
        if (texture.surface?.format !== alphaOnlyDxgiFormat) return readColor(pack, texture);
        if (maskChain && isRectangularAlphaMask(texture))
          return readRectangularAlphaMask(pack, texture);
        const image = await readTerrainLayerInput(pack, texture, "weights");
        if (!image) return null;
        // An A8 view exposes zero in RGB and the authored byte in alpha.
        for (let i = 0; i < image.rgba.length; i += 4) {
          image.rgba[i + 3] = image.rgba[i];
          image.rgba[i] = 0;
        }
        return role === "layer-control" ? image : { ...image, baseLevelOnly: true };
      }
      if (role === "color" || role === "native-color") {
        const { pack, texture } = source;
        return (
          (await authoredTerrainMips(pack, texture, terrainBaseOnly)) ?? readColor(pack, texture)
        );
      }
      if (role === "material-a" || role === "control-chain" || role === "diffuse-chain") {
        const { pack, texture } = source;
        let chain: Image[] | null = null;
        if (role === "diffuse-chain" && texture.surface?.format === 99) {
          const levels = await readPoolBc7Chain(pack, texture);
          if (levels) {
            chain = [];
            for (const level of levels) chain.push(await decodeBc7Level(level));
          }
        } else if (texture.surface?.format === (role === "diffuse-chain" ? 72 : 71)) {
          chain = await readPoolBc1Chain(pack, texture);
        }
        if (!chain) return readColor(pack, texture);
        const [base, ...authoredMips] = chain;
        return { ...base, authoredMips };
      }
      if (role === "room-glass") {
        const { pack, texture } = source;
        const chain = await readPoolBc7Chain(pack, texture);
        if (!chain) return null;
        const levels = [];
        for (const level of chain) levels.push(await decodeBc7Level(level));
        const [base, ...authoredMips] = levels;
        return base ? { ...base, authoredMips } : null;
      }
      if (materialMask) {
        const { pack, texture } = source;
        const { mode, tileMode, width, height, start, end, surface } = texture;
        if (surface?.dimension !== 1 || surface.depth !== 1) return null;
        if (
          ((surface.format === 71 && mode === 0x238) ||
            // Some tint masks bind a constant white BC1 tile. Its alpha is linear.
            (maskChain && surface.format === srgbBc1DxgiFormat && mode === 0x240)) &&
          tileMode === 1 &&
          width === 4 &&
          height === 4 &&
          end === start + 1 &&
          textureChunkSize(pack, start) === 4096
        ) {
          const bytes = await readTextureChunk(pack, start, 4096);
          return bytes ? bc1(bytes, width, height, true) : null;
        }
        if (surface.format === 71) return readColor(pack, texture);
        if (surface.format !== 98) return null;
        const size = width * height;
        const legacyPagedMask =
          mode === 0x313 &&
          tileMode === 2 &&
          [512, 1024].includes(width) &&
          [512, 1024].includes(height) &&
          end === start + 4 &&
          textureChunkSize(pack, start + 1) === size / 16 &&
          textureChunkSize(pack, start + 2) === size / 4 &&
          textureChunkSize(pack, start + 3) === size;
        if (maskChain || (legacyPagedMask && width !== height && surface.mipLevels === 8)) {
          const chain = await readPoolBc7Chain(pack, texture, 98);
          if (chain) {
            const levels = [];
            for (const level of chain) levels.push(await decodeBc7Level(level));
            const [base, ...authoredMips] = levels;
            return { ...base, authoredMips };
          }
        }
        if (legacyPagedMask) {
          const bytes = await readTextureChunk(pack, start + 2, size / 4);
          if (bytes) return decodeMaterialBlocks(bytes, width / 2, height / 2, mode, true);
        }
        if (mode === 0x313) {
          const image = await readTerrainLayerInput(pack, texture, "height");
          if (image) return image;
        }
        // Linear BC7 masks also use the standard packed mip layout.
        const blocks = await readPoolBc16(pack, texture, 512, 7);
        return blocks ? decodePoolColor(blocks, 7) : null;
      }
      if (role === "diffuse") {
        const { pack, texture } = source;
        const image = await readColor(pack, texture);
        if (image) return image;
        // Some BC1 assets use BCPack for every lower level but store the top mip separately.
        if (
          texture.mode === 0x243 &&
          texture.tileMode === 2 &&
          texture.width === 1024 &&
          texture.height === 1024 &&
          texture.mipCount === 7
        ) {
          const mip = await readMip(pack, texture, 1024);
          if (mip?.side === 1024) return bc1(mip.data, 1024, 1024, true);
        }
        return null;
      }
      if (role === "tint") {
        const { mode, tileMode, width, height, mipCount } = source.texture;
        if (
          mode === 0x241 &&
          tileMode === 0 &&
          mipCount === 1 &&
          [width, height].every((side) => side === terrainTintMipSide || side === 1024) &&
          (width === height || source.texture.surface?.format === srgbBc1DxgiFormat)
        ) {
          const { start, end } = source.texture,
            size = (width * height) / 2;
          if (end !== start + 1 || textureChunkSize(source.pack, start) !== size) return null;
          const packed =
            source.texture.surface?.format === srgbBc1DxgiFormat ? decodeBcpackBc1 : undefined;
          const bytes = await readTextureChunk(source.pack, start, size, packed);
          if (!bytes) return null;
          const image = bc1Tiles64K(bytes, width, height, true);
          if (width !== height) return { ...image, baseLevelOnly: true };
          return width === terrainTintMipSide ? image : halfStreetColor(image);
        }
        if (
          mode === 0x243 &&
          tileMode === 2 &&
          width === 1024 &&
          height === 1024 &&
          mipCount === 7
        ) {
          const mip = await readMip(source.pack, source.texture, terrainTintMipSide);
          if (mip?.side === terrainTintMipSide)
            return bc1(mip.data, terrainTintMipSide, terrainTintMipSide, true);
        }
        if (
          mode === 0x243 &&
          tileMode === 2 &&
          mipCount === 6 &&
          Math.min(width, height) === terrainTintMipSide &&
          Math.max(width, height) === 1024
        )
          return readPoolBc1(source.pack, source.texture, terrainTintMipSide, true);
        // Other BC1 sRGB layouts, including small authored tints, use the same
        // pool decoder. Select the largest authored mip within the tint size.
        const { surface } = source.texture;
        if (surface?.format !== srgbBc1DxgiFormat) return null;
        const image = await readPoolBc1(source.pack, source.texture, terrainTintMipSide, true);
        return image && surface.mipLevels === 1 ? { ...image, baseLevelOnly: true } : image;
      }
      if (role === "tint-correction") {
        const { mode, tileMode, width, height, mipCount, start, end } = source.texture;
        if (
          mode !== 0x243 ||
          tileMode !== 3 ||
          width !== 512 ||
          height !== 512 ||
          mipCount !== 6 ||
          end !== start + 4 ||
          textureChunkSize(source.pack, start) !== 4096
        )
          return null;
        const mip = await readMip(source.pack, source.texture, 512);
        if (mip) return bc1(mip.data, mip.side, mip.side, true);
        const tail = await readTextureChunk(source.pack, start, 4096);
        // The 64² level occupies the right half of the first 128×64 BC1 tile.
        return tail ? bc1(tail, 64, 64, true, 16, 0) : null;
      }
      if (role === "normal")
        return (
          (await authoredTerrainMips(source.pack, source.texture, terrainBaseOnly)) ??
          readTerrainLayerInput(source.pack, source.texture, "normal")
        );
      if (role === "weights" || role === "height" || role === "indices") {
        const { pack, texture } = source;
        const mips =
          terrainMips && (role === "height" || (role === "weights" && !roadWeight))
            ? await authoredTerrainMips(pack, texture, terrainBaseOnly)
            : null;
        if (mips) return mips;
        const image = await readTerrainLayerInput(pack, texture, role, terrainBaseOnly);
        if (
          role === "weights" &&
          image &&
          texture.surface?.mipLevels === 1 &&
          image.width === texture.width &&
          image.height === texture.height
        )
          return { ...image, baseLevelOnly: true };
        return image;
      }
      return null;
    }
    if (ground) {
      for (const pack of await this.candidatePacks(id, this.terrainSources)) {
        if (!pack) continue;
        const texture = findTexture(pack, id);
        if (!texture) continue;
        const image =
          (await authoredTerrainMips(pack, texture)) ?? (await groundColor(pack, texture));
        if (image) return image;
      }
      return null;
    }
    const decal = id === roadDecalControl || retroDecalControls.has(id),
      mask = readableRoadMasks.has(id);
    const current = await (decal || mask ? this.findSource(id) : this.findSourceWithAlias(id));
    if (!current) return null;
    if (decal) return readDecalControl(current.pack, current.texture);
    if (mask) return readRoadMask(current.pack, current.texture);
    return readColor(current.pack, current.texture, surface);
  }
}
