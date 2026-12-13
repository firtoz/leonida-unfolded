import {
  terrainAuxiliaryBlend,
  terrainParallaxControls as pxm,
  terrainVegetationNoise as field,
} from "../materials/street-material-constants";
import { streetWetGround as wet, streetTerrainNoise } from "./street-webgpu-constants";

const shape = 1 - Math.sqrt(Math.abs(wet.reliefCurve));
const bend = wet.reliefCurve > 0 ? 1 / shape : shape;

// The lighting code also serves unlayered surfaces. Keep the weather
// resource in the terrain shader so the other pipelines need no sample.
export const terrainWaterLightShader = /* wgsl */ `
struct SurfaceWater {
  film: f32,
  damp: f32,
  retention: f32,
  coverage: f32,
  depth: f32,
}
const drySurface = SurfaceWater(0., 0., 0., 0., 0.);

fn wetAlbedo(base: vec3f, water: SurfaceWater) -> vec3f {
  let sigma = ${wet.absorption + wet.scattering}. * (1. - base);
  let transmittance = exp(-sigma * (water.coverage * water.depth));
  let scatter = water.coverage * ${wet.scattering}. / max(sigma, vec3f(${wet.minimumExtinction}));
  let submerged = base * (transmittance + scatter * (1. - transmittance));
  return mix(base, submerged, saturate(frame.skyLight.w * ${wet.saturationRate}.));
}

fn waterLight(base: vec3f, n: vec3f, view: vec3f, sun: vec3f, sky: vec3f,
    direct: vec3f, roughness: f32, weight: f32) -> vec3f {
  let l = reflectedSunDirection(n, view, sun);
  let h = safeNormalize(view + l);
  let nv = max(.0001, abs(dot(n, view)));
  let lh = saturate(dot(l, h));
  let f0 = ${wet.reflectance};
  let fresnel = mix(f0, 1., pow(1. - lh, 5.));
  let skyFresnel = mix(f0, 1., pow(1. - saturate(nv), 5.));
  let spec = sunSpecular(roughness * roughness, saturate(dot(n, l)), nv, saturate(dot(n, h)), lh, f0);
  return base + saturate(weight) * (direct * (fresnel * spec) + (sky - base) * skyFresnel);
}

fn wetReflections(base: vec3f, water: SurfaceWater, surface: vec3f, n: vec3f,
    roughness: f32, view: vec3f, sun: vec3f, direct: vec3f) -> vec3f {
  let sky = linearColor(mix(frame.horizon.xyz, frame.zenith.xyz, saturate(view.z)));
  let strength = frame.skyLight.w;
  var result = base;
  if (water.damp > 0.) {
    // A damp patch follows the rock relief and loses coherence as it dries.
    let damp = safeNormalize(mix(surface, n, .5));
    let coherence = water.damp * sqrt(water.damp);
    result = waterLight(result, damp, view, sun, sky, direct, ${wet.dampRoughness},
      coherence * strength * ${wet.dampReflection});
  }
  if (water.film > 0.) {
    // Estimate a level film with a tilt from the coarse surface. On thin
    // patches the exposed grain broadens the highlight on rough stone.
    let tilt = ${wet.filmSlopeFraction} * sqrt(water.retention);
    let film = safeNormalize(mix(vec3f(0., 0., 1.), surface, tilt));
    let grain = smoothstep(${wet.roughStoneStart}, ${wet.roughStoneEnd}, roughness);
    let spread = ${wet.filmRoughnessSpread} * grain * (1. - water.retention);
    result = waterLight(result, film, view, sun, sky, direct, ${wet.filmRoughness} + spread,
      water.film * strength * ${wet.filmReflection});
  }
  return result;
}
`;

// The height march is independent of both water coverage and plant LOD.
export const terrainWaterShader = /* wgsl */ `
@group(0) @binding(${streetTerrainNoise.frameBinding}) var<storage, read> terrainNoise: array<u32>;

fn terrainNoiseAt(p: vec2i) -> f32 {
  let wrapped = vec2u(p) & vec2u(${field.side - 1}u);
  return unpack4x8unorm(terrainNoise[wrapped.y * ${field.side}u + wrapped.x]).r;
}

// Rebase the hit to world space before sampling. Moving or rolling the
// camera must not move the control map against the rock.
fn terrainRainControl(position: vec2f) -> f32 {
  let uv = (position + frame.cloudSpace.xy - vec2f(${field.west}., ${field.north}.))
    / vec2f(${field.widthMeters}., -${field.heightMeters}.);
  let p = fract(uv) * ${field.side}. - .5;
  let a = vec2i(floor(p));
  let f = fract(p);
  let row0 = mix(terrainNoiseAt(a), terrainNoiseAt(a + vec2i(1, 0)), f.x);
  let row1 = mix(terrainNoiseAt(a + vec2i(0, 1)), terrainNoiseAt(a + vec2i(1)), f.x);
  return mix(row0, row1, f.y);
}

fn terrainReliefRange(depth: f32) -> f32 {
  let t = saturate((depth - ${wet.nearMeters}.) / ${wet.farMeters - wet.nearMeters}.);
  let knee = ${wet.reliefKnee};
  let offset = (knee - t) * ${bend};
  var amount: f32;
  if (t < knee) {
    amount = knee * t / (t + offset);
  } else {
    amount = 1. - (1. - knee) * (1. - t) / (1. - t - offset);
  }
  return mix(${wet.nearRelief}, ${wet.farRelief}., saturate(amount));
}

fn waterLevel(q: f32) -> f32 {
  return ${wet.nearRelief} * (saturate((q - ${wet.heightMin}) / ${wet.heightMax - wet.heightMin}) - .5);
}

fn retainedWater(q: f32, projectedHeight: f32) -> f32 {
  let filled = saturate((${wet.heightFade} + waterLevel(q) - projectedHeight) / ${2 * wet.heightFade});
  return saturate(${wet.supportScale}. * q) * filled;
}

fn terrainWaterCoverage(v: Vertex, n: vec3f, weights: vec4f,
  initialHeight: vec4f, height: vec4f, scale: vec4f, bias: vec4f) -> SurfaceWater {
  let g = v.normal;
  let eligible = saturate(${wet.upScale}. * (abs(g.z) - ${wet.minUp}));
  let flat = saturate(1. + ${wet.flatnessScale}. * (n.z - 1.));
  let paint = v.decalBlendAndPlantLight.w;
  let exposed = saturate((paint - ${wet.paintStart}) * ${wet.paintScale}.);
  if (eligible * exposed == 0.) { return drySurface; }

  let surface = safeNormalize(g);
  let up = surface.z;
  let reliefWeight = 1. - v.decalBlendAndPlantLight.z;
  let high = reliefWeight * dot(weights, initialHeight - .5);
  let retention = 1. - ${wet.layerHeightLoss} * reliefWeight * saturate(high);
  let film = saturate(${wet.thinFilmGain} * (1. - ${pxm.layerWeightScale} * high));
  let slope = saturate(1. + ${wet.slopeScale}. * (up - 1.));
  let pool = saturate((slope - ${wet.slopeStart}) / ${1 - wet.slopeStart});
  let thin = film * saturate((up - ${wet.thinFilmStart}) / ${1 - wet.thinFilmStart});
  let amount = saturate((paint - ${wet.saturationStart}) / ${1 - wet.saturationStart});
  let gain = ${wet.saturationGain} * amount;
  let relief = saturate(${wet.paintRemapGain} * saturate((amount - ${wet.paintRemapStart}) / ${1 - wet.paintRemapStart}));
  let threshold = ${wet.creviceThreshold};
  let local = max(pool, thin) * (gain * gain + threshold * relief * (1. - gain));

  // With no vehicle stamps the ripple source is zero. Use a uniform
  // rain history, modulated by the authored control and painted exposure.
  let control = terrainRainControl(v.world.xy);
  let erosion = mix(${wet.erosionMin}, ${wet.erosionMax}., control) - ${wet.erosionWeight}.;
  let supply = saturate(erosion + ${wet.rainInfluence}. * max(0., 2. * exposed - 1.));
  let rainSlope = max(saturate((up - ${wet.rainSlopeStart}) / ${1 - wet.rainSlopeStart}),
    film * saturate((up - ${wet.rainFilmStart}) / ${1 - wet.rainFilmStart}));
  let rain = saturate(control * ${wet.erosionSupport}.) * supply * rainSlope;
  let deposited = retention * max(local, rain);
  let q = saturate((deposited - threshold) / (1. - threshold));
  let signedHeight = dot(weights, (height - ${terrainAuxiliaryBlend.heightMidpoint}) * scale + bias);
  let direction = frame.eye.xyz - v.world;
  let view = safeNormalize(direction);
  let meshIncidence = max(${wet.minimumIncidence}, dot(surface, view));
  let range = terrainReliefRange(1. / v.position.w);
  let meshDepth = signedHeight * range / meshIncidence;
  let limit = ${wet.farRelief * 0.5}.;
  let projected = clamp(meshDepth * dot(g, view), -limit, limit);
  let puddle = retainedWater(q, projected) * exposed;

  // The weather pass reads the ordinary material's wetness, separately
  // from puddle detection. Painted rock can remain wet after water drains.
  let floorWeight = saturate(${wet.paintRemapGain} * saturate((paint - ${wet.paintRemapStart}) / ${1 - wet.paintRemapStart}));
  let moisture = max(max(up, n.z) * floorWeight, deposited);
  let wetness = saturate((moisture - threshold) / (1. - threshold));
  let radial = length(direction);
  let normalIncidence = dot(n, view);
  let layerDepth = signedHeight * terrainReliefRange(radial) / max(${wet.minimumIncidence}, normalIncidence);
  let receiverDepth = mix(meshDepth, layerDepth, saturate(radial / ${wet.vegetationRangeMeters}.));
  let head = clamp(receiverDepth * normalIncidence, -limit, limit);
  let coverage = select(0., retainedWater(wetness, head), wetness > ${wet.coverageStart})
    * saturate(${wet.upScale}. * (abs(n.z) - ${wet.minUp}));
  let depth = max(${wet.minimumThickness}, waterLevel(wetness) - head);
  let glaze = saturate((1. - puddle) * retention * local * ${wet.dampCoverage});
  return SurfaceWater(eligible * coverage * flat, eligible * exposed * glaze, puddle, coverage,
    select(0., depth, coverage > 0.));
}
`;
