import type { loadStreetOcean } from "../water/street-ocean";

type Surface = Awaited<ReturnType<typeof loadStreetOcean>>;
type Read = (live: boolean, coarse: boolean) => Promise<Surface | undefined>;
type Point = readonly [number, number];
type Overview = ReturnType<Surface["terrain"]>;

function collect(surface: Surface, point: Point, loaded: Set<string>) {
  const overview = surface.terrain(point, loaded);
  const water = surface.water(point, loaded);
  const seabed = surface.seabed(point, loaded);
  overview.meshes.push(...water.meshes, ...seabed.meshes);
  overview.wanted.push(...water.wanted, ...seabed.wanted);
  return overview;
}

type Opening = { point: Point; surface: Surface; overview: Overview };

// The first region shares the archive read. Only take tiles that are ready,
// and only once because posting them to the view detaches their buffers.
export class StreetEntryOverview {
  private pending?: { ready?: Opening };
  private source?: { live: boolean; coarse: boolean; surface: ReturnType<Read> };

  constructor(private readonly read: Read) {}

  reset() {
    this.pending = this.source = undefined;
  }

  open(live: boolean, coarse: boolean) {
    const source = this.source;
    if (source && source.live === live && source.coarse === coarse) return source.surface;
    const surface = this.read(live, coarse).catch(() => undefined);
    this.source = { live, coarse, surface };
    return surface;
  }

  async prepare(point: Point) {
    const entry: { ready?: Opening } = {};
    this.pending = entry;
    const loading = this.open(true, true);
    const surface = await loading;
    if (!surface) {
      // A failed speculative read must not prevent the region from trying again.
      if (this.source?.surface === loading) this.source = undefined;
      return;
    }
    if (entry !== this.pending || this.source?.surface !== loading) return;
    entry.ready = { point, surface, overview: collect(surface, point, new Set()) };
  }

  take() {
    const opening = this.pending?.ready;
    this.pending = undefined;
    return opening;
  }
}

export function streetRegionOverview(
  surface: Surface,
  point: Point,
  loaded: Set<string>,
  opening?: Opening,
) {
  if (
    opening?.surface === surface &&
    !loaded.size &&
    opening.point[0] === point[0] &&
    opening.point[1] === point[1]
  )
    return opening.overview;
  return collect(surface, point, loaded);
}
