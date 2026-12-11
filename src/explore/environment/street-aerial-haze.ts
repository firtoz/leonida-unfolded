import { streetAerialHaze } from "./street-sky-constants";

export function streetAerialHazeShader(language: "wgsl" | "glsl") {
  const wgsl = language === "wgsl";
  const signature = wgsl
    ? "fn aerialHaze(distance: f32, cameraZ: f32, surfaceZ: f32, profile: vec3<f32>, air: vec4<f32>) -> f32"
    : "float aerialHaze(float distance, float cameraZ, float surfaceZ, vec3 profile, vec4 air)";
  const densitySignature = wgsl
    ? "fn meanAerialDensity(cameraZ: f32, surfaceZ: f32, base: f32, falloff: f32) -> f32"
    : "float meanAerialDensity(float cameraZ, float surfaceZ, float base, float falloff)";
  const localDensitySignature = wgsl
    ? "fn meanLocalFogDensity(cameraZ: f32, surfaceZ: f32, base: f32, width: f32) -> f32"
    : "float meanLocalFogDensity(float cameraZ, float surfaceZ, float base, float width)";
  const immutable = wgsl ? "let" : "float";
  const mutable = wgsl ? "var" : "float";
  return `
${densitySignature} {
  ${immutable} inverseFalloff = 1.0 / max(1.0, falloff);
  ${immutable} lower = min(cameraZ, surfaceZ) - base;
  ${immutable} upper = max(cameraZ, surfaceZ) - base;
  ${immutable} span = upper - lower;
  // Integrate an exponential above the base and a constant density below it.
  ${mutable} mean = exp(-max(0.0, lower) * inverseFalloff);
  if (span > 0.0) {
    ${immutable} below = clamp(-lower / span, 0.0, 1.0);
    ${immutable} thickness = (max(0.0, upper) - max(0.0, lower)) * inverseFalloff;
    // Taylor expansion avoids cancellation for nearly horizontal rays.
    ${mutable} ratio = 1.0 - thickness * (0.5 - thickness / 6.0);
    if (thickness >= ${streetAerialHaze.thinLayerLimit}) {
      ratio = (1.0 - exp(-thickness)) / thickness;
    }
    mean = below + (1.0 - below) * mean * ratio;
  }
  return mean;
}
${localDensitySignature} {
  ${immutable} falloff = max(${streetAerialHaze.minimumLocalFalloffMeters}, width);
  ${immutable} lower = min(cameraZ, surfaceZ) - base;
  ${immutable} upper = max(cameraZ, surfaceZ) - base;
  ${immutable} span = upper - lower;
  ${immutable} local = 1.0 - clamp(lower / falloff, 0.0, 1.0);
  ${mutable} mean = local * local * local;
  if (span > 0.0) {
    ${immutable} below = min(0.0, upper) - min(0.0, lower);
    ${immutable} clampedLower = clamp(lower, 0.0, falloff);
    ${immutable} clampedUpper = clamp(upper, 0.0, falloff);
    ${immutable} a = 1.0 - clampedLower / falloff;
    ${immutable} b = 1.0 - clampedUpper / falloff;
    // The mean of a cubic density over the portion inside the fog layer.
    ${immutable} within = 0.25 * (a + b) * (a * a + b * b);
    mean = (below + (clampedUpper - clampedLower) * within) / span;
  }
  return mean;
}

${signature} {
  if (air.y <= 0.0) {
    ${immutable} local = profile.x * meanAerialDensity(cameraZ, surfaceZ, max(0.0, profile.y), profile.z);
    return 1.0 - exp(-distance * (local + ${streetAerialHaze.fallbackAirExtinctionPerMeter}));
  }
  ${immutable} local = profile.x * meanLocalFogDensity(cameraZ, surfaceZ, profile.y, profile.z);
  ${immutable} background = air.x * meanAerialDensity(cameraZ, surfaceZ, 0.0, air.y)
    + air.z * meanAerialDensity(cameraZ, surfaceZ, 0.0, air.w);
  return 1.0 - exp(-distance * (local + background));
}
`;
}
