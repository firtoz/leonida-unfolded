import {
  streetFoliageIrradiance as probe,
  streetWebgpuPlantSurface as surface,
  streetOutdoorContrast as outdoor,
} from "./street-webgpu-constants";

export const foliageLightingShader = `
// Use accumulated wetness as the local rain history. The same mask
// attenuates directional transmission on grass and trees. It does not
// change the texture, alpha coverage or the diffuse sky estimate.
fn leafTransmission(transmission: f32) -> f32 {
  let mask = round(${surface.rainMaskMaxCode} * saturate(frame.skyLight.w)) / 255.;
  return transmission * (1. - mask);
}

fn foliageRadiance(lit: vec3f, albedo: vec3f, ambient: vec3f, direct: vec3f,
                   nearby: vec3f, facing: f32, grass: bool, sunHeight: f32,
                   transmission: f32, reflected: vec3f) -> vec3f {
  // The material already accounts for through-light. Adjust the incident
  // diffuse sky separately so a back-facing card retains its direct lobe.
  let luma = vec3f(.2126, .7152, .0722);
  let value = dot(albedo, luma);
  let openness = saturate(facing * ${probe.canopyGain});
  let canopy = mix(select(0., ${probe.grassSkyFloor}, grass), 1., openness);
  let indirect = ambient * albedo;
  let irradiance = lit - indirect + indirect * (canopy * ${probe.indirectGain});
  // Use neighbouring leaves of similar albedo for the missing multibounce
  // term. Pale leaves scatter more. Direct visibility is already in direct.
  let tint = mix(vec3f(${probe.darkTint.join(", ")}), vec3f(${probe.lightTint.join(", ")}),
    smoothstep(${probe.darkAlbedo}, ${probe.lightAlbedo}, value));
  let bounce = direct * ${probe.directScatter} + nearby * (openness * ${probe.nearbyScatter})
    + ambient * ${probe.diffuseScatter}.0;
  let scattered = albedo * (value * value) * bounce * vec3f(${probe.scatterTint.join(", ")});
  var result = (irradiance + scattered) * tint;
  if (grass) {
    result = mix(result, vec3f(dot(result, luma)), ${probe.grassDesaturation}) * vec3f(${probe.grassTint.join(", ")});
  }
  // Preserve the incident light on opaque stems. Only the diffuse bounce
  // picks up the leaf colour. Reflected sky stays visible on shaded petals.
  let leaf = smoothstep(0., ${probe.leafTransmission}, transmission);
  let weight = select(${probe.leafScatterWeight}, ${probe.grassScatterWeight}, grass);
  let diffuseBounce = select(${probe.leafBounce}, ${probe.grassBounce}, grass);
  result = mix(lit, result, leaf * weight) + indirect * (leaf * openness * diffuseBounce);
  result += reflected * openness;
  return mix(lit, result, smoothstep(0., ${outdoor.sunriseEnd}, sunHeight));
}

struct PlantMaterial {
  transmission: f32,
  roughness: f32,
  tintMask: f32,
  resolved: bool,
}
const unresolvedPlant = PlantMaterial(0., 0., 0., false);

fn foliageMaterial(spec: vec3f, normal: vec3f, view: vec3f, grazing: f32) -> PlantMaterial {
  let roughness = spec.g * (1. + grazing * pow(1. - saturate(dot(normal, view)), 10.));
  return PlantMaterial(saturate(1. - spec.r), filteredRoughness(normal, roughness), spec.b, true);
}

fn grassTint(base: vec3f, tint: vec4f, material: PlantMaterial) -> vec3f {
  let diffuse = linearColor(base);
  if (!material.resolved) {
    // Before the material map arrives, only the packed instance tint is known.
    return srgbColor(diffuse * mix(vec3f(1.), tint.rgb, tint.a));
  }
  // The packed tint is already linear. The material's blue channel controls
  // replacement, while the authored strength controls the luminance ramp.
  let luminance = dot(diffuse, vec3f(.2125, .7154, .0721));
  let weight = saturate(${surface.tintLuminanceScale}. * tint.a * luminance);
  return srgbColor(mix(diffuse, tint.rgb * weight, material.tintMask));
}
`;
