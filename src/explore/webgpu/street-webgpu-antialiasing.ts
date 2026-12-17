import { TemporalResolve } from "./street-webgpu-temporal.hot";
import { createTemporalPipeline } from "./street-webgpu-temporal";
import type { StreetWebgpuAntialiasing } from "./street-webgpu-quality";

type EnabledAntialiasing = Exclude<StreetWebgpuAntialiasing, "off">;

const fastFilter = {
  contrastFloor: 0.045,
  relativeContrast: 0.14,
  maxSpanTexels: 5,
  speckStrength: 0.9,
};
const highFilter = {
  contrastFloor: 0.032,
  relativeContrast: 0.11,
  endpointContrast: 0.25,
  searchDistancesTexels: [1, 2, 4, 7, 11],
  subpixelStrength: 0.65,
};

const shader = /* wgsl */ `
@group(0) @binding(0) var sceneColor: texture_2d<f32>;
@group(0) @binding(1) var colorSampler: sampler;

@vertex fn fullscreen(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}

fn color(uv: vec2f) -> vec3f {
  return textureSampleLevel(sceneColor, colorSampler, uv, 0.0).rgb;
}
fn luma(rgb: vec3f) -> f32 {
  return dot(rgb, vec3f(.299, .587, .114));
}

@fragment fn fast(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let texel = 1.0 / vec2f(textureDimensions(sceneColor));
  let uv = pixel.xy * texel;
  let center = color(uv);
  let mid = luma(center);
  let nw = luma(color(uv + texel * vec2f(-1.0, -1.0)));
  let ne = luma(color(uv + texel * vec2f(1.0, -1.0)));
  let sw = luma(color(uv + texel * vec2f(-1.0, 1.0)));
  let se = luma(color(uv + texel * vec2f(1.0, 1.0)));
  let low = min(mid, min(min(nw, ne), min(sw, se)));
  let high = max(mid, max(max(nw, ne), max(sw, se)));
  if (high - low < max(${fastFilter.contrastFloor}, high * ${fastFilter.relativeContrast})) {
    return vec4f(center, 1.0);
  }
  let gradient = vec2f((sw + se) - (nw + ne), (sw + nw) - (se + ne));
  let reduction = max((nw + ne + sw + se) * .03125, .012);
  let span = ${fastFilter.maxSpanTexels}.0;
  let direction = clamp(gradient / (min(abs(gradient.x), abs(gradient.y)) + reduction),
    vec2f(-span), vec2f(span)) * texel;
  let narrow = (color(uv - direction / 6.0) + color(uv + direction / 6.0)) * .5;
  let wide = narrow * .5 + (color(uv - direction * .5) + color(uv + direction * .5)) * .25;
  let filtered = luma(wide);
  let edge = select(wide, narrow, filtered < low || filtered > high);
  // A line thinner than a pixel lands as separate dots, darker or lighter than
  // everything diagonal to them. The edge blend finds no direction there, so
  // soften those specks with a 3x3 tent. Pixels on an ordinary edge stay as is.
  let outlier = max(min(min(nw, ne), min(sw, se)) - mid, mid - max(max(nw, ne), max(sw, se)));
  var speck = clamp(outlier / (high - low), 0.0, 1.0) * ${fastFilter.speckStrength};
  if (speck == 0.0) { return vec4f(edge, 1.0); }
  // A solid horizontal or vertical line also differs from all four diagonals,
  // but it matches its neighbors along the line. Leave those sharp.
  let n = luma(color(uv - vec2f(0.0, texel.y)));
  let s = luma(color(uv + vec2f(0.0, texel.y)));
  let w = luma(color(uv - vec2f(texel.x, 0.0)));
  let e = luma(color(uv + vec2f(texel.x, 0.0)));
  let gap = min(max(abs(w - mid), abs(e - mid)), max(abs(n - mid), abs(s - mid)));
  speck *= clamp(2.0 * gap / (high - low), 0.0, 1.0);
  let half = texel * .5;
  let tent = (color(uv - half) + color(uv + half) + color(uv + vec2f(half.x, -half.y)) +
    color(uv + vec2f(-half.x, half.y))) * .25;
  return vec4f(mix(edge, tent, speck), 1.0);
}

const searchDistances = array<f32, ${highFilter.searchDistancesTexels.length}>(
  ${highFilter.searchDistancesTexels.map((distance) => `${distance}.0`).join(", ")});

fn searchEdge(origin: vec2f, direction: vec2f, edgeLuma: f32, threshold: f32) -> vec2f {
  for (var i = 0u; i < ${highFilter.searchDistancesTexels.length}u; i++) {
    let distance = searchDistances[i];
    let difference = luma(color(origin + direction * distance)) - edgeLuma;
    if (abs(difference) >= threshold) { return vec2f(distance, difference); }
  }
  // Neither an unresolved straight edge nor the texture border is an endpoint.
  return vec2f(searchDistances[${highFilter.searchDistancesTexels.length}u - 1u], 0.0);
}

@fragment fn high(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let texel = 1.0 / vec2f(textureDimensions(sceneColor));
  let uv = pixel.xy * texel;
  let center = color(uv);
  let mid = luma(center);
  let n = luma(color(uv - vec2f(0.0, texel.y)));
  let s = luma(color(uv + vec2f(0.0, texel.y)));
  let w = luma(color(uv - vec2f(texel.x, 0.0)));
  let e = luma(color(uv + vec2f(texel.x, 0.0)));
  let low = min(mid, min(min(n, s), min(w, e)));
  let upper = max(mid, max(max(n, s), max(w, e)));
  let contrast = upper - low;
  if (contrast < max(${highFilter.contrastFloor}, upper * ${highFilter.relativeContrast})) {
    return vec4f(center, 1.0);
  }

  let nw = luma(color(uv + texel * vec2f(-1.0, -1.0)));
  let ne = luma(color(uv + texel * vec2f(1.0, -1.0)));
  let sw = luma(color(uv + texel * vec2f(-1.0, 1.0)));
  let se = luma(color(uv + texel * vec2f(1.0, 1.0)));
  let horizontal = 2.0 * abs(n + s - 2.0 * mid) + abs(nw + sw - 2.0 * w) + abs(ne + se - 2.0 * e);
  let vertical = 2.0 * abs(w + e - 2.0 * mid) + abs(nw + ne - 2.0 * n) + abs(sw + se - 2.0 * s);
  let acrossX = vertical > horizontal;
  let first = select(n, w, acrossX);
  let second = select(s, e, acrossX);
  let useFirst = abs(first - mid) > abs(second - mid);
  let neighbor = select(second, first, useFirst);
  let along = select(vec2f(texel.x, 0.0), vec2f(0.0, texel.y), acrossX);
  let across = select(vec2f(0.0, texel.y), vec2f(texel.x, 0.0), acrossX) *
    select(1.0, -1.0, useFirst);
  let edgeLuma = (mid + neighbor) * .5;
  let origin = uv + across * .5;
  let threshold = abs(neighbor - mid) * ${highFilter.endpointContrast};
  let negative = searchEdge(origin, -along, edgeLuma, threshold);
  let positive = searchEdge(origin, along, edgeLuma, threshold);
  let nearest = select(positive, negative, negative.x <= positive.x);
  var offset = 0.0;
  if (nearest.y * (mid - edgeLuma) < 0.0) {
    offset = .5 - nearest.x / (negative.x + positive.x);
  }
  let neighborhood = (2.0 * (n + s + w + e) + nw + ne + sw + se) / 12.0;
  let subpixel = smoothstep(0.0, 1.0, clamp(abs(neighborhood - mid) / contrast, 0.0, 1.0));
  offset = max(offset, subpixel * subpixel * ${highFilter.subpixelStrength});
  return vec4f(color(uv + across * offset), 1.0);
}
`;

export class StreetWebgpuAntialiasingPass {
  temporal?: TemporalResolve;
  private texture?: GPUTexture;
  private group?: GPUBindGroup;
  private readonly sampler: GPUSampler;

  private constructor(
    private readonly device: GPUDevice,
    private readonly format: GPUTextureFormat,
    private readonly layout: GPUBindGroupLayout,
    private readonly pipelines: Record<EnabledAntialiasing, GPURenderPipeline>,
  ) {
    this.sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  }

  // Only the textures and their bindings depend on the render size.
  static async create(device: GPUDevice, format: GPUTextureFormat) {
    const layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      ],
    });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const module = device.createShaderModule({ label: "Explore antialiasing", code: shader });
    const spatial = (mode: "fast" | "high") =>
      device.createRenderPipelineAsync({
        label: `Explore antialiasing (${mode})`,
        layout: pipelineLayout,
        vertex: { module, entryPoint: "fullscreen" },
        fragment: { module, entryPoint: mode, targets: [{ format }] },
      });
    const [fast, high, temporal] = await Promise.all([
      spatial("fast"),
      spatial("high"),
      createTemporalPipeline(device, format),
    ]);
    return new StreetWebgpuAntialiasingPass(device, format, layout, { fast, high, temporal });
  }

  target(width: number, height: number) {
    if (this.texture?.width === width && this.texture.height === height) return this.texture;
    this.releaseTarget();
    this.texture = this.device.createTexture({
      label: "Explore antialiasing scene color",
      size: [width, height],
      format: this.format,
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT |
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_SRC,
    });
    this.group = this.device.createBindGroup({
      layout: this.layout,
      entries: [
        { binding: 0, resource: this.texture.createView() },
        { binding: 1, resource: this.sampler },
      ],
    });
    return this.texture;
  }

  paint(encoder: GPUCommandEncoder, destination: GPUTexture, mode: EnabledAntialiasing) {
    if (mode === "temporal") return this.temporal!.paint(encoder, destination);
    const pass = encoder.beginRenderPass({
      label: "Setup · Antialiasing resolve",
      colorAttachments: [
        {
          view: destination.createView(),
          loadOp: "clear",
          storeOp: "store",
          clearValue: [0, 0, 0, 1],
        },
      ],
    });
    pass.setPipeline(this.pipelines[mode]);
    pass.setBindGroup(0, this.group!);
    pass.draw(3);
    pass.end();
  }

  setTemporal(enabled: boolean, depth: GPUTexture) {
    if (enabled)
      this.temporal ??= new TemporalResolve(
        this.device,
        this.texture!,
        depth,
        this.pipelines.temporal,
      );
    else if (this.temporal) {
      this.temporal.destroy();
      this.temporal = undefined;
    }
    return this.temporal;
  }

  releaseTarget() {
    this.temporal?.destroy();
    this.temporal = undefined;
    this.texture?.destroy();
    this.texture = undefined;
    this.group = undefined;
  }
}
