import type { Bounds } from "../../map/native-spatial";
import type { streetCenterSurface } from "./street-priority";
import { streetStreamingFocus } from "./street-streaming-constants";

type Ray = Pick<ReturnType<typeof streetCenterSurface>, "boundsEntry" | "depth">;
type TriangleNode = {
  bounds: Bounds;
  first: number;
  count: number;
  children?: readonly [TriangleNode, TriangleNode];
};

const leafIndices = streetStreamingFocus.triangleLeafSize * 3;
const minimumIndices = streetStreamingFocus.minimumIndexedTriangles * 3;

export class StreetFocusTriangleRange {
  private root?: TriangleNode;
  private queried = false;

  constructor(
    private readonly vertices: Float32Array,
    private readonly indices: Uint16Array | Uint32Array,
    private readonly first: number,
    private readonly count: number,
  ) {}

  depth(ray: Ray, limit: number, minimum?: number) {
    if (this.count < minimumIndices || !this.queried) {
      this.queried = true;
      return ray.depth(this.vertices, this.indices, this.first, this.count, limit, minimum);
    }
    // Use the first visit to find the surface without making initial texture
    // selection wait for index construction. Later views reuse this tree.
    const root = (this.root ??= this.build(this.first, this.count - (this.count % 3)));
    const entry = ray.boundsEntry(root.bounds, limit, minimum);
    if (entry === undefined) return limit;
    return this.visit(root, ray, limit, minimum);
  }

  private build(first: number, count: number): TriangleNode {
    if (count <= leafIndices) {
      const bounds: Bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (let at = first; at < first + count; at++) {
        const v = this.indices[at] * 4;
        for (let axis = 0; axis < 3; axis++) {
          const position = this.vertices[v + axis];
          bounds[axis] = Math.min(bounds[axis], position);
          bounds[axis + 3] = Math.max(bounds[axis + 3], position);
        }
      }
      // Expand for the rounding error of an intersection on a shared edge.
      for (let axis = 0; axis < 3; axis++) {
        const padding =
          streetStreamingFocus.triangleBoundsRoundoff *
          Math.max(1, Math.abs(bounds[axis]), Math.abs(bounds[axis + 3]));
        bounds[axis] -= padding;
        bounds[axis + 3] += padding;
      }
      return { bounds, first, count };
    }
    // Mesh indices already group adjacent triangles into meshlets. Keep those
    // ranges intact and build bounds in linear time without sorting vertices.
    const split = Math.floor(count / (2 * leafIndices)) * leafIndices || leafIndices;
    const a = this.build(first, split);
    const b = this.build(first + split, count - split);
    const bounds = a.bounds.slice() as Bounds;
    for (let axis = 0; axis < 3; axis++) {
      bounds[axis] = Math.min(bounds[axis], b.bounds[axis]);
      bounds[axis + 3] = Math.max(bounds[axis + 3], b.bounds[axis + 3]);
    }
    return { bounds, first, count, children: [a, b] };
  }

  private visit(node: TriangleNode, ray: Ray, limit: number, minimum?: number): number {
    const children = node.children;
    if (!children)
      return ray.depth(this.vertices, this.indices, node.first, node.count, limit, minimum);
    const [a, b] = children;
    const first = ray.boundsEntry(a.bounds, limit, minimum);
    const second = ray.boundsEntry(b.bounds, limit, minimum);
    if (first === undefined)
      return second === undefined ? limit : this.visit(b, ray, limit, minimum);
    if (second === undefined) return this.visit(a, ray, limit, minimum);
    if (first <= second) {
      const depth = this.visit(a, ray, limit, minimum);
      return second <= depth ? this.visit(b, ray, depth, minimum) : depth;
    }
    const depth = this.visit(b, ray, limit, minimum);
    return first <= depth ? this.visit(a, ray, depth, minimum) : depth;
  }
}
