import { streetWaterBackdropUnit } from "../world/street-world-render-inputs.hot";
import { uniforms } from "../../map/view-gl";
import { terrainDetailUnits } from "../terrain/street-terrain-material";
import { streetRoomCubeUnit } from "../environment/street-cube-texture";
import { streetOceanWaveUnits } from "../water/street-ocean-waves";
import { StreetShadows } from "../lighting/street-shadows";
import { streetPreviousSkyUnit, StreetSky } from "./street-sky";
import {
  streetCloudDensityUnit,
  streetNativeCloudNoiseUnit,
} from "../environment/street-native-clouds";

export function bindStreetWebglSamplers(
  gl: WebGL2RenderingContext | null,
  program: WebGLProgram | null,
  locations: ReturnType<typeof uniforms>,
  sky: StreetSky | undefined,
  shadows: StreetShadows,
  distantShadows: StreetShadows | undefined,
) {
  if (!gl || !program || !sky) return;
  gl.useProgram(program);
  gl.uniform1i(locations("aerial"), 0);
  gl.uniform1i(locations("materialColor"), 1);
  gl.uniform1i(locations("roadMask"), 2);
  gl.uniform1i(locations("roomColorCube"), streetRoomCubeUnit);
  gl.uniform1iv(locations("roadColors[0]"), [3, 4, 5, 6]);
  gl.uniform1iv(locations("terrainHeights[0]"), [7, 8, 9, 10]);
  gl.uniform1i(locations("propPalette"), 7);
  gl.uniform1i(locations("terrainTint"), 11);
  gl.uniform1iv(locations("terrainNormals[0]"), [12, 13, 14, 15]);
  gl.uniform1f(locations("surfacePaletteMaskScale"), 1);
  gl.uniform1f(locations("surfacePaletteBackBlend"), 0);
  gl.uniform1iv(locations("terrainDetailMaps[0]"), terrainDetailUnits.slice(1));
  gl.uniform1i(locations("waterBackdrop"), streetWaterBackdropUnit);
  shadows.bindSampler(locations("shadowDepth"));
  distantShadows?.bindSampler(locations("distantShadowDepth"));
  sky.bindSampler(locations("skyEnvironment"));
  gl.uniform1i(locations("previousSkyEnvironment"), streetPreviousSkyUnit);
  if (sky.supportsIrradiance) gl.uniform1i(locations("skyIrradianceOffset"), -1);
  sky.bindCloudShadowSampler(locations("cloudShadowMask"));
  sky.bindCloudNoiseSampler(locations("cloudNoiseVolume"));
  gl.uniform1i(locations("nativeCloudDensity"), streetCloudDensityUnit);
  gl.uniform1i(locations("nativeCloudNoise"), streetNativeCloudNoiseUnit);
  gl.uniform1i(locations("oceanWaves0"), streetOceanWaveUnits[0]);
  gl.uniform1i(locations("oceanWaves1"), streetOceanWaveUnits[1]);
}
