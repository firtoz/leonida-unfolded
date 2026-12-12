import type { StreetEnvironment } from "../environment/street-environment";
import type { StreetLighting } from "../lighting/street-lighting";
import type { StreetNativeClouds } from "../environment/street-native-clouds";
import type { StreetSky } from "./street-sky";
import type { uniforms } from "../../map/view-gl";

export function drawStreetWebglSky(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  locations: ReturnType<typeof uniforms>,
  sky: StreetSky,
  lighting: StreetLighting,
  cloudRenderer: StreetNativeClouds | undefined,
  cloudConfig: StreetEnvironment["nativeClouds"],
  nativeClouds: boolean | null | undefined,
  vao: WebGLVertexArrayObject | null,
  origin: readonly [number, number, number],
  x: number,
  y: number,
  z: number,
  now: number,
  moving: boolean,
  requestFrame: () => void,
) {
  const {
    sunDirection,
    sunlight,
    solarTransmittance,
    skyLight,
    groundLight,
    ambientSkyGain,
    horizonColor,
    zenithColor,
    cloudCover,
    cloudLayer,
    cloudShape,
    shapeNoise,
    cloudShadowAlpha,
    fogProfile,
    hazeAirProfile,
    atmosphere,
    skyScatter,
  } = lighting;
  gl.uniform3f(locations("sunDirection"), ...sunDirection);
  gl.uniform3f(locations("sunlight"), ...sunlight);
  gl.uniform4fv(locations("sunTransmittance[0]"), solarTransmittance);
  gl.uniform3f(locations("skyLight"), ...skyLight);
  gl.uniform3f(locations("groundLight"), ...groundLight);
  gl.uniform3f(locations("ambientSkyGain"), ...ambientSkyGain);
  gl.uniform3f(locations("horizonColor"), ...horizonColor);
  gl.uniform3f(locations("zenithColor"), ...zenithColor);
  gl.uniform1f(locations("cloudCover"), cloudCover);
  gl.uniform4fv(locations("cloudLayer"), cloudLayer);
  gl.uniform4fv(locations("cloudShape"), cloudShape);
  gl.uniform3fv(locations("cloudNoiseWeights"), shapeNoise);
  sky.useCloudNoise(locations("hasCloudNoiseVolume"));
  gl.uniform1i(locations("hasNativeClouds"), Number(nativeClouds));
  if (nativeClouds && cloudConfig) {
    cloudRenderer?.bind();
    gl.uniform4fv(locations("nativeCloudShapes[0]"), cloudConfig.layers);
    gl.uniform3f(locations("nativeCloudFrequency"), ...cloudConfig.frequency);
    gl.uniform3f(locations("nativeCloudWarp"), ...cloudConfig.warp);
  }
  const observer = [
    (origin[0] + x) / 1000,
    (origin[1] + y) / 1000,
    (origin[2] + z + 1.62) / 1000,
  ] as const;
  gl.uniform3f(locations("cloudObserver"), ...observer);
  gl.uniform1f(locations("atmosphereHeight"), atmosphere?.height ?? 0);
  if (atmosphere) {
    gl.uniform4fv(locations("rayleighScattering"), atmosphere.rayleigh);
    gl.uniform4fv(locations("mieScattering"), atmosphere.mie);
    gl.uniform4fv(locations("mieAbsorption"), atmosphere.absorption);
  }
  gl.uniform3fv(locations("fogProfile"), fogProfile);
  gl.uniform4fv(locations("hazeAirProfile"), hazeAirProfile);
  gl.uniform1f(locations("cameraAltitude"), origin[2] + z + 1.62);
  gl.uniform1i(locations("skyPass"), 1);
  gl.disable(gl.DEPTH_TEST);
  gl.bindVertexArray(null);
  const shadowAmount =
    cloudShadowAlpha *
    Math.min(1, cloudCover * 5) *
    Math.max(0, Math.min(1, (sunDirection[2] - 0.12) * 5));
  const region =
    shadowAmount > 0
      ? sky.updateCloudShadows(lighting, (origin[0] + x) / 1000, (origin[1] + y) / 1000, (area) => {
          gl.uniform3f(locations("cloudShadowRegion"), ...area);
          gl.uniform1i(locations("cloudShadowBake"), 1);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          gl.uniform1i(locations("cloudShadowBake"), 0);
        })
      : undefined;
  gl.uniform1i(locations("hasCloudShadows"), Number(Boolean(region)));
  if (region) gl.uniform1f(locations("cloudShadowAlpha"), shadowAmount);
  const skyReady = sky.update(
    lighting,
    (hdr, bakeObserver) => {
      gl.uniform1i(locations("skyHdr"), Number(hdr && Boolean(skyScatter)));
      if (hdr && skyScatter) gl.uniform3fv(locations("skyScatterSource[0]"), skyScatter);
      if (bakeObserver) gl.uniform3f(locations("cloudObserver"), ...bakeObserver);
      gl.uniform1i(locations("skyBake"), 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.uniform1i(locations("skyBake"), 0);
      if (bakeObserver) gl.uniform3f(locations("cloudObserver"), ...observer);
    },
    nativeClouds && cloudCover > 0 ? { observer, now, moving } : undefined,
    skyScatter ? program : undefined,
  );
  gl.uniform1f(locations("previousSkyAmount"), sky.previousAmount);
  if (sky.supportsIrradiance) gl.uniform1i(locations("skyIrradianceOffset"), sky.irradianceOffset);
  if (sky.needsFrame) requestFrame();
  gl.uniform1i(locations("skyHdr"), Number(skyReady && sky.supportsHdr && Boolean(skyScatter)));
  gl.uniform1i(locations("hasSkyEnvironment"), Number(skyReady));
  gl.bindVertexArray(vao);
  gl.enable(gl.DEPTH_TEST);
  gl.uniform1i(locations("skyPass"), 0);
}
