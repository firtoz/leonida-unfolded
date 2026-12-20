import { streetGeometryStreaming } from "../streaming/street-streaming-constants";
import type { StreetArchiveMember } from "./street-rpf9";

// Near, interior and vegetation requests overlap. Keep one ordered subset
// of the registered maps and run the original exact test on every query.
// A streaming box can be narrower than the entity box. Use it only when
// the entity bounds are missing, just as in the full distance test.
export class StreetCatalogMapWindow {
  private area?: {
    x: number;
    y: number;
    extent: number;
    count: number;
    members: StreetArchiveMember[];
  };

  constructor(private readonly maps: readonly StreetArchiveMember[]) {}

  filter(
    point: readonly [number, number] | readonly [number, number, number],
    radius: number,
    include: (map: StreetArchiveMember) => boolean,
  ) {
    const [x, y] = point;
    // Keep the direct path when a squared distance can underflow or
    // overflow. Even points outside the square may pass that comparison.
    const squared = radius * radius;
    if (
      radius <= 0 ||
      squared === 0 ||
      !Number.isFinite(squared) ||
      !Number.isFinite(x) ||
      !Number.isFinite(y)
    )
      return this.maps.filter(include);

    const area = this.area;
    // Refresh before any edge of the requested square escapes the cache.
    if (
      !area ||
      this.maps.length !== area.count ||
      Math.abs(x - area.x) + radius >= area.extent ||
      Math.abs(y - area.y) + radius >= area.extent
    ) {
      const extent = radius * streetGeometryStreaming.catalogWindowScale;
      const members = this.maps.filter((map) => {
        const box = map.entityBounds ?? map.streamingBounds!;
        return (
          box[0] - x <= extent &&
          x - box[3] <= extent &&
          box[1] - y <= extent &&
          y - box[4] <= extent
        );
      });
      this.area = { x, y, extent, count: this.maps.length, members };
      return members.filter(include);
    }
    return area.members.filter(include);
  }
}
