import { streetWebgpuTemporal as settings } from "./street-webgpu-constants";
import { displayTransferShader } from "./street-webgpu-display";
import { streetNearPlane } from "../world/street-grid";

const filter = settings.reconstruction;

export const temporalShader = /* wgsl */ `
${displayTransferShader}
struct Camera {
  current: mat4x4f,
  previous: mat4x4f,
  displacement: vec3f,
  scale: f32,
  weight: f32,
  jitter: vec2f,
}
@group(0) @binding(0) var scene: texture_2d<f32>;
@group(0) @binding(1) var depth: texture_depth_2d;
@group(0) @binding(2) var history: texture_2d<f32>;
@group(0) @binding(3) var linearSampler: sampler;
@group(0) @binding(4) var<uniform> camera: Camera;

@vertex fn fullscreen(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}

// A bilinear resample every frame quickly blurs fine leaves. Collapse the
// middle Catmull-Rom weights into one linear tap per axis and omit the four
// small corner terms. Renormalize so a constant surface stays constant.
fn historyColor(uv: vec2f, size: vec2f) -> vec3f {
  let center = floor(uv*size - 0.5) + 0.5;
  let f = uv*size - center;
  let left = -0.5*f*(vec2f(1)-f)*(vec2f(1)-f);
  let right = -0.5*f*f*(vec2f(1)-f);
  let middle = vec2f(1)-left-right;
  let offset = f*(vec2f(0.5)+f*(vec2f(2)-1.5*f))/middle;
  let mid = (center+offset)/size;
  let lo = (center-vec2f(1))/size;
  let hi = (center+vec2f(2))/size;
  let base = textureSampleLevel(history,linearSampler,mid,0).rgb * middle.x*middle.y;
  let horizontal = textureSampleLevel(history,linearSampler,vec2f(lo.x,mid.y),0).rgb * left.x
    + textureSampleLevel(history,linearSampler,vec2f(hi.x,mid.y),0).rgb * right.x;
  let vertical = textureSampleLevel(history,linearSampler,vec2f(mid.x,lo.y),0).rgb * left.y
    + textureSampleLevel(history,linearSampler,vec2f(mid.x,hi.y),0).rgb * right.y;
  return (base+horizontal*middle.y+vertical*middle.x)/(1-(left.x+right.x)*(left.y+right.y));
}

// Use a wider filter for color than brightness. A filament thinner than a
// pixel can otherwise turn into a saturated dot against dark vegetation.
const luma = vec3f(0.2126, 0.7152, 0.0722);

fn surroundColor(uv: vec2f, size: vec2f) -> vec3f {
  let a = vec2f(${filter.surroundPixels}) / size;
  let b = vec2f(a.x, -a.y);
  return .25 * (
    textureSampleLevel(history,linearSampler,uv+a,0).rgb +
    textureSampleLevel(history,linearSampler,uv-a,0).rgb +
    textureSampleLevel(history,linearSampler,uv+b,0).rgb +
    textureSampleLevel(history,linearSampler,uv-b,0).rgb);
}

struct Result {
  @location(0) display: vec4f,
  @location(1) next: vec4f,
}
@fragment fn resolve(@builtin(position) position: vec4f) -> Result {
  let p = vec2i(position.xy);
  let size = vec2f(textureDimensions(scene));
  let rgb = textureLoad(scene,p,0).rgb;
  let z = 1.0 - textureLoad(depth,p,0);
  let meters = min(${settings.maxHistoryMeters}.0, ${streetNearPlane} / (camera.scale - z));
  let fresh = Result(vec4f(rgb,1),vec4f(rgb,meters));
  if (camera.weight == 0) { return fresh; }

  // Output pixels are centered. Only the incoming raster sample is jittered.
  // Reproject relative to the previous eye to avoid large world coordinates.
  let ndc = (position.xy / size - 0.5) * vec2f(2,-2);
  let rows = transpose(camera.current);
  let x = rows[0].xyz;
  let vertical = rows[1].xyz;
  let ray = rows[3].xyz + x * (ndc.x/dot(x,x)) + vertical * (ndc.y/dot(vertical,vertical));
  let old = camera.previous * vec4f(ray * meters + camera.displacement,0);
  let uv = old.xy / old.w * vec2f(0.5,-0.5) + 0.5;
  if (old.w <= 0 || any(uv < vec2f(0)) || any(uv >= vec2f(1))) { return fresh; }
  let priorDepth = textureLoad(history,vec2i(uv*size),0).a;
  let tolerance = max(${settings.minimumDepthToleranceMeters}, old.w * ${settings.relativeDepthTolerance});
  if (abs(priorDepth-old.w) > tolerance) {
    // A leaf and its background can trade samples even when both project
    // to the same pixel. Reject a depth change only if the two surfaces
    // moved apart enough to uncover a different part of the background.
    let delta = camera.previous * vec4f(camera.displacement,0);
    let separation = (delta.xy - old.xy/old.w * delta.w) * size * 0.5;
    let parallax = length(separation) * abs(1.0/priorDepth - 1.0/old.w);
    if (parallax > ${settings.maxParallaxPixels}) { return fresh; }
  }

  let speed = length(uv * size - position.xy);
  let motion = smoothstep(${filter.motionStartPixels}, ${filter.motionEndPixels}.0, speed);
  let maxHistory = mix(camera.weight, min(camera.weight, ${filter.movingHistoryWeight}), motion);
  var low = rgb;
  var high = rgb;
  var minY = 1.;
  var maxY = 0.;
  var minC = vec3f(1.);
  var maxC = vec3f(-1.);
  var brightness = 0.;
  var color = vec3f(0.);
  var total = vec2f(0.);
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let offset = vec2i(i,j);
      let coord = clamp(p+offset,vec2i(0),vec2i(size)-1);
      let sample = textureLoad(scene,coord,0).rgb;
      // Jitter moves the projected scene. Undo it to measure the distance
      // from each incoming sample to the unjittered pixel center.
      let delta = vec2f(offset) - camera.jitter;
      let weights = exp2(-dot(delta,delta) * vec2f(${filter.lumaFalloff}, ${filter.chromaFalloff}));
      let y = dot(sample,luma);
      let c = sample - y;
      brightness += y * weights.x;
      color += sample * weights.y;
      total += weights;
      minY = min(minY,y);
      maxY = max(maxY,y);
      minC = min(minC,c);
      maxC = max(maxC,c);
      low = min(low,sample);
      high = max(high,sample);
    }
  }

  let y = mix(dot(rgb,luma),brightness / total.x,${filter.lumaBlend});
  let filtered = color / total.y;
  let current = saturate(filtered + (y - dot(filtered,luma)));
  let limited = clamp(historyColor(uv,size), low, high);
  let next = srgbColor(mix(linearColor(current),linearColor(limited),maxHistory));

  // Keep the final spatial filter out of history. Bound both channels by
  // the current neighborhood, and reject the surround at color edges.
  let ring = surroundColor(uv,size);
  let ringY = dot(ring,luma);
  let ringC = ring - ringY;
  let nextY = dot(next,luma);
  let nextC = next - nextY;
  let limit = ${filter.maxLumaDelta};
  let detail = mix(${filter.stationaryDetail},${filter.movingDetail},motion);
  let outY = clamp(nextY + clamp(nextY-ringY,-limit,limit)*detail, minY, maxY);
  let margin = ${filter.chromaMargin} + ${filter.chromaRangeMargin} * (maxC-minC);
  let edge = smoothstep(${filter.edgeStart},${filter.edgeEnd},length(ringC-nextC));
  let outC = mix(nextC,clamp(ringC,minC-margin,maxC+margin),${filter.chromaBlend}*(1.-edge));
  return Result(vec4f(saturate(outC + outY),1),vec4f(next,meters));
}
`;
