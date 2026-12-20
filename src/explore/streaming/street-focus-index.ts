import type { streetCenterSurface } from "./street-priority";
import { writeStreetTriangleBounds } from "./street-local-geometry";
import { streetStreamingFocus } from "./street-streaming-constants";

type Ray = Pick<ReturnType<typeof streetCenterSurface>, "boundsEntry" | "depth">;
const leafIndices = streetStreamingFocus.triangleLeafSize * 3;
const minimumIndices = streetStreamingFocus.minimumIndexedTriangles * 3;
const stride = streetStreamingFocus.triangleBoundsStride;

export class StreetFocusTriangleRange {
  private bounds?: Float64Array;
  private queried = false;
  private readonly leaves: number;

  constructor(
    private readonly vertices: Float32Array,
    private readonly indices: Uint16Array | Uint32Array,
    private readonly first: number,
    private readonly count: number,
  ) {
    this.leaves = Math.ceil((count - (count % 3)) / leafIndices);
  }

  depth(ray: Ray, limit: number, minimum?: number) {
    if (this.count < minimumIndices || !this.queried) {
      this.queried = true;
      return ray.depth(this.vertices, this.indices, this.first, this.count, limit, minimum);
    }
    // Keep the first query cheap. On repeat visits, build one contiguous
    // tree instead of allocating objects for every group of triangles.
    const bounds = (this.bounds ??= this.build());
    if (ray.boundsEntry(bounds, limit, minimum, stride) === undefined) return limit;
    return this.visit(bounds, 1, ray, limit, minimum);
  }

  private build() {
    const { vertices, indices, leaves } = this;
    // Node 1 is the root. Nodes [leaves, 2 * leaves) correspond to the
    // original meshlet ranges, including a potentially shorter final leaf.
    const bounds = new Float64Array(2 * leaves * stride);
    const end = this.first + this.count - (this.count % 3);
    for (let leaf = 0; leaf < leaves; leaf++) {
      const first = this.first + leaf * leafIndices;
      const stop = Math.min(first + leafIndices, end);
      const offset = (leaves + leaf) * stride;
      writeStreetTriangleBounds(vertices, indices, first, stop, bounds, offset);
      // Expand for the rounding error of an intersection on a shared edge.
      for (let i = offset; i < offset + 3; i++) {
        const padding =
          streetStreamingFocus.triangleBoundsRoundoff *
          Math.max(1, Math.abs(bounds[i]), Math.abs(bounds[i + 3]));
        bounds[i] -= padding;
        bounds[i + 3] += padding;
      }
    }
    for (let node = leaves - 1; node > 0; node--) {
      const offset = node * stride;
      for (let axis = 0; axis < 3; axis++) {
        const a = offset * 2 + axis,
          b = a + stride;
        bounds[offset + axis] = Math.min(bounds[a], bounds[b]);
        bounds[offset + axis + 3] = Math.max(bounds[a + 3], bounds[b + 3]);
      }
    }
    return bounds;
  }

  private visit(
    bounds: Float64Array,
    node: number,
    ray: Ray,
    limit: number,
    minimum?: number,
  ): number {
    if (node >= this.leaves) {
      const offset = (node - this.leaves) * leafIndices;
      return ray.depth(
        this.vertices,
        this.indices,
        this.first + offset,
        Math.min(leafIndices, this.count - offset),
        limit,
        minimum,
      );
    }
    const a = node * 2,
      b = a + 1;
    const first = ray.boundsEntry(bounds, limit, minimum, a * stride);
    const second = ray.boundsEntry(bounds, limit, minimum, b * stride);
    if (first === undefined)
      return second === undefined ? limit : this.visit(bounds, b, ray, limit, minimum);
    if (second === undefined) return this.visit(bounds, a, ray, limit, minimum);
    if (first <= second) {
      const depth = this.visit(bounds, a, ray, limit, minimum);
      return second <= depth ? this.visit(bounds, b, ray, depth, minimum) : depth;
    }
    const depth = this.visit(bounds, b, ray, limit, minimum);
    return first <= depth ? this.visit(bounds, a, ray, depth, minimum) : depth;
  }
}
