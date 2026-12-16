import {
  streetAffineInstanceLayout,
  streetRigidInstanceLayout,
} from "../world/street-instance-layout";
import { streetFoliageCoverage as coverage } from "../foliage/street-foliage-coverage-constants";
import type { StreetChunk } from "../assets/street-mesh";

type Bounds = readonly [number, number, number, number, number, number];
type Footprint = [x: number, y: number, z: number, rx: number, ry: number, strength: number];

const extent = coverage.side * coverage.texelMeters;
// A snapped window can be half a step away from the eye. Reserve another
// half texel so both bilinear taps stay inside either window during a move.
export const foliageCoverageRadius = (extent - coverage.snapMeters - coverage.texelMeters) / 2;

export function foliageCoverageOrigin(eye: number) {
  return Math.round(eye / coverage.snapMeters) * coverage.snapMeters - extent / 2;
}

const binsPerSide = extent / coverage.tileMeters;
const texelsPerBin = coverage.tileMeters / coverage.texelMeters;
const headerFloats = 4;
const fieldFloats = 2;
const footprintFloats = 8;

const fieldDefinition = `
struct FoliageCoverageField {
  region: vec4f,
  cells: array<vec2f>,
};
`;

export const streetFoliageCoverageShader = `
${fieldDefinition}
@group(0) @binding(${coverage.frameBinding}) var<storage,read> foliageField: FoliageCoverageField;
fn foliageCoverageCell(at: vec2i, z: f32) -> f32 {
  if (any(at < vec2i(0)) || any(at >= vec2i(${coverage.side}))) { return 0.0; }
  let cell = foliageField.cells[u32(at.y * ${coverage.side} + at.x)];
  return cell.x * (1.0 - smoothstep(${coverage.receiverFullWeightHeightMeters}, ${coverage.receiverHeightMeters}, abs(z - cell.y)));
}
fn groundFoliageObscurance(world: vec3f, normal: vec3f) -> f32 {
  if (normal.z <= ${coverage.receiverMinimumNormal}) { return 0.0; }
  let radius = distance(world.xy, frame.eye.xy);
  if (radius >= ${foliageCoverageRadius}) { return 0.0; }
  let fade = 1.0 - smoothstep(${foliageCoverageRadius - coverage.fadeMeters}, ${foliageCoverageRadius}, radius);
  let texel = (world.xy - foliageField.region.xy) / ${coverage.texelMeters} - 0.5;
  let at = vec2i(floor(texel));
  let weight = fract(texel);
  let low = mix(foliageCoverageCell(at, world.z), foliageCoverageCell(at + vec2i(1, 0), world.z), weight.x);
  let high = mix(foliageCoverageCell(at + vec2i(0, 1), world.z), foliageCoverageCell(at + vec2i(1), world.z), weight.x);
  return fade * mix(low, high, weight.y) * smoothstep(${coverage.receiverMinimumNormal}, ${coverage.receiverFullWeightNormal}, normal.z);
}
`;

const computeShader = `
${fieldDefinition}
struct Footprint { centerAndRadius: vec4f, widthAndStrength: vec4f };
@group(0) @binding(0) var<storage,read> bins: array<vec2u>;
@group(0) @binding(1) var<storage,read> footprints: array<Footprint>;
@group(0) @binding(2) var<storage,read_write> field: FoliageCoverageField;
@compute @workgroup_size(${coverage.workgroupSize},${coverage.workgroupSize})
fn stamp(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(${coverage.side}))) { return; }
  let xy = field.region.xy + (vec2f(id.xy) + 0.5) * ${coverage.texelMeters};
  let bin = id.xy / ${texelsPerBin}u;
  let span = bins[bin.y * ${binsPerSide}u + bin.x];
  var result = 0.0;
  var height = 0.0;
  for (var item = span.x; item < span.y; item++) {
    let plant = footprints[item];
    let delta = (xy - plant.centerAndRadius.xy) / vec2f(plant.centerAndRadius.w, plant.widthAndStrength.x);
    let effect = (1.0 - smoothstep(${coverage.footprintFullWeightDistanceSquared}, 1.0, dot(delta, delta))) * plant.widthAndStrength.y;
    if (effect > result) {
      result = effect;
      height = plant.centerAndRadius.z;
    }
  }
  field.cells[id.y * ${coverage.side}u + id.x] = vec2f(min(result, ${coverage.maximumObscurance}), height);
}
`;

function modelExtent(vertices: Float32Array): Bounds {
  let x0 = Infinity,
    y0 = Infinity,
    z0 = Infinity;
  let x1 = -Infinity,
    y1 = -Infinity,
    z1 = -Infinity;
  for (let i = 0; i < vertices.length; i += 4) {
    x0 = Math.min(x0, vertices[i]);
    x1 = Math.max(x1, vertices[i]);
    y0 = Math.min(y0, vertices[i + 1]);
    y1 = Math.max(y1, vertices[i + 1]);
    z0 = Math.min(z0, vertices[i + 2]);
    z1 = Math.max(z1, vertices[i + 2]);
  }
  return [x0, y0, z0, x1, y1, z1];
}

function pushFootprint(
  footprints: Footprint[],
  x: number,
  y: number,
  z: number,
  rx: number,
  ry: number,
  height: number,
  grass: boolean,
) {
  if (!(height > 0 && height <= coverage.maximumHeightMeters)) return;
  if (Math.max(rx, ry) > coverage.maximumRadiusMeters) return;
  const margin = grass ? coverage.minimumRadiusMeters : coverage.foliageMarginMeters;
  footprints.push([
    x,
    y,
    z,
    Math.max(coverage.minimumRadiusMeters, rx + margin),
    Math.max(coverage.minimumRadiusMeters, ry + margin),
    grass ? coverage.grassStrength : coverage.shrubStrength,
  ]);
}

export class StreetWebgpuFoliageCoverage {
  readonly field: GPUBuffer;
  private readonly bins: GPUBuffer;
  private readonly pipeline: GPUComputePipeline;
  private readonly region = new Float32Array(headerFloats);
  private input: GPUBuffer;
  private group?: GPUBindGroup;
  private readonly extents = new WeakMap<Float32Array, Bounds>();
  private readonly chunks = new Map<string, { bounds: Bounds; footprints: Footprint[] }>();
  private dirty = true;
  private cellX = Infinity;
  private cellY = Infinity;

  constructor(private readonly device: GPUDevice) {
    this.field = device.createBuffer({
      label: "Explore foliage ground field",
      size: (headerFloats + coverage.side ** 2 * fieldFloats) * Float32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.bins = device.createBuffer({
      label: "Explore foliage ground bins",
      size: binsPerSide ** 2 * 2 * Uint32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.input = this.createInput(footprintFloats * Float32Array.BYTES_PER_ELEMENT);
    this.pipeline = device.createComputePipeline({
      label: "Explore foliage ground coverage",
      layout: "auto",
      compute: {
        module: device.createShaderModule({ code: computeShader }),
        entryPoint: "stamp",
      },
    });
  }

  install(mesh: StreetChunk, bounds: Bounds) {
    this.remove(mesh.id);
    if (mesh.kind !== "foliage" || mesh.packedSlodCenter || mesh.interior) return;
    const grass = !!mesh.packedVegetationTint;
    const footprints: Footprint[] = [];
    const instances = mesh.instances;
    if (!instances) {
      const [x0, y0, z0, x1, y1, z1] = bounds;
      pushFootprint(
        footprints,
        (x0 + x1) / 2,
        (y0 + y1) / 2,
        z0,
        (x1 - x0) / 2,
        (y1 - y0) / 2,
        z1 - z0,
        grass,
      );
    } else {
      let extent = this.extents.get(mesh.vertices);
      if (!extent) this.extents.set(mesh.vertices, (extent = modelExtent(mesh.vertices)));
      const [x0, y0, z0, x1, y1, z1] = extent;
      const hx = (x1 - x0) / 2,
        hy = (y1 - y0) / 2,
        hz = (z1 - z0) / 2;
      const cx = (x0 + x1) / 2,
        cy = (y0 + y1) / 2,
        cz = (z0 + z1) / 2;
      const { poses } = instances;
      if (instances.affine) {
        for (let at = 0; at < poses.length; at += streetAffineInstanceLayout.strideFloats) {
          const [x, y, z, xx, xy, xz, yx, yy, yz, zx, zy, zz] = poses.subarray(at, at + 12);
          const rx = Math.abs(xx) * hx + Math.abs(xy) * hy + Math.abs(xz) * hz;
          const ry = Math.abs(yx) * hx + Math.abs(yy) * hy + Math.abs(yz) * hz;
          const rz = Math.abs(zx) * hx + Math.abs(zy) * hy + Math.abs(zz) * hz;
          pushFootprint(
            footprints,
            x + xx * cx + xy * cy + xz * cz,
            y + yx * cx + yy * cy + yz * cz,
            z + zx * cx + zy * cy + zz * cz - rz,
            rx,
            ry,
            2 * rz,
            grass,
          );
        }
      } else {
        for (let at = 0; at < poses.length; at += streetRigidInstanceLayout.strideFloats) {
          const scale = Math.abs(poses[at + 7]);
          const vertical = Math.abs(poses[at + 8]);
          const radius = Math.max(hx, hy) * scale;
          pushFootprint(
            footprints,
            poses[at],
            poses[at + 1],
            poses[at + 2] + z0 * vertical,
            radius,
            radius,
            2 * hz * vertical,
            grass,
          );
        }
      }
    }
    if (!footprints.length) return;
    this.chunks.set(mesh.id, { bounds, footprints });
    this.dirty ||= this.overlapsWindow(bounds);
  }

  remove(id: string) {
    const prior = this.chunks.get(id);
    if (!prior) return;
    this.chunks.delete(id);
    this.dirty ||= this.overlapsWindow(prior.bounds);
  }

  prepare(encoder: GPUCommandEncoder, eye: readonly number[]) {
    const x = foliageCoverageOrigin(eye[0]);
    const y = foliageCoverageOrigin(eye[1]);
    if (!this.dirty && x === this.cellX && y === this.cellY) return;
    this.cellX = x;
    this.cellY = y;
    this.region[0] = x;
    this.region[1] = y;
    this.device.queue.writeBuffer(this.field, 0, this.region);
    this.dirty = false;

    const table = Array.from({ length: binsPerSide ** 2 }, () => [] as Footprint[]);
    const toBin = (value: number) => Math.floor(value / coverage.tileMeters);
    for (const { bounds, footprints } of this.chunks.values()) {
      if (!this.overlapsWindow(bounds)) continue;
      for (const plant of footprints) {
        const x0 = Math.max(0, toBin(plant[0] - plant[3] - x));
        const x1 = Math.min(binsPerSide - 1, toBin(plant[0] + plant[3] - x));
        const y0 = Math.max(0, toBin(plant[1] - plant[4] - y));
        const y1 = Math.min(binsPerSide - 1, toBin(plant[1] + plant[4] - y));
        if (x0 > x1 || y0 > y1) continue;
        for (let row = y0; row <= y1; row++)
          for (let col = x0; col <= x1; col++) table[row * binsPerSide + col].push(plant);
      }
    }
    const index = new Uint32Array(table.length * 2);
    const packed = new Float32Array(
      table.reduce((count, bin) => count + bin.length, 0) * footprintFloats,
    );
    let offset = 0;
    for (const [bin, entries] of table.entries()) {
      index[2 * bin] = offset;
      for (const plant of entries) {
        packed.set(plant, offset * footprintFloats);
        offset++;
      }
      index[2 * bin + 1] = offset;
    }
    if (packed.byteLength > this.input.size) {
      this.input.destroy();
      this.input = this.createInput(2 ** Math.ceil(Math.log2(packed.byteLength)));
      this.group = undefined;
    }
    this.device.queue.writeBuffer(this.bins, 0, index);
    if (packed.length) this.device.queue.writeBuffer(this.input, 0, packed);
    const pass = encoder.beginComputePass({ label: "Explore update foliage ground coverage" });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(
      0,
      (this.group ??= this.device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [this.bins, this.input, this.field].map((buffer, binding) => ({
          binding,
          resource: { buffer },
        })),
      })),
    );
    pass.dispatchWorkgroups(
      coverage.side / coverage.workgroupSize,
      coverage.side / coverage.workgroupSize,
    );
    pass.end();
  }

  private overlapsWindow(bounds: Bounds) {
    const margin = coverage.foliageMarginMeters;
    return (
      bounds[0] - margin < this.cellX + extent &&
      bounds[3] + margin >= this.cellX &&
      bounds[1] - margin < this.cellY + extent &&
      bounds[4] + margin >= this.cellY
    );
  }

  private createInput(size: number) {
    return this.device.createBuffer({
      label: "Explore foliage ground footprint input",
      size,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
  }

  dispose() {
    this.field.destroy();
    this.bins.destroy();
    this.input.destroy();
  }
}
