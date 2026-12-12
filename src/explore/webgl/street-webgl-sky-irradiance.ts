import {
  streetSkyIrradiance,
  streetSkyIrradianceProjectionBasis,
  streetSkyIrradianceSurfaceBasis,
} from "../environment/street-sky-constants";
import { makeProgram } from "../../map/view-gl";

const { directions, coefficients } = streetSkyIrradiance;
const bytesPerProbe = coefficients * 4 * Float32Array.BYTES_PER_ELEMENT;
const probeCount = 2;
const blockName = "StreetSkyIrradiance";
const blockBinding = 0;
const coefficientVarying = "skyCoefficient";

const vertex = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D radiance;
out vec4 ${coefficientVarying};

float basis(int index, vec3 d) {
  switch (index) {
    ${streetSkyIrradianceProjectionBasis
      .map((term, i) => `${i === coefficients - 1 ? "default" : `case ${i}`}: return ${term};`)
      .join("\n    ")}
  }
}

void main() {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < ${directions}; ++i) {
    float z = 1.0 - (float(i) + .5) / ${directions}.0;
    float turn = 0.0;
    float scale = .5;
    for (int bit = i; bit > 0; bit >>= 1) {
      turn += float(bit & 1) * scale;
      scale *= .5;
    }
    float radius = sqrt(1.0 - z * z);
    float angle = turn * ${2 * Math.PI};
    vec3 d = vec3(radius * cos(angle), radius * sin(angle), z);
    vec3 rgb = textureLod(radiance, vec2(fract(turn + .5), sqrt(z)), 0.0).rgb;
    sum += rgb * basis(gl_VertexID, d);
  }
  ${coefficientVarying} = vec4(sum / ${2 * directions}.0, 0.0);
  gl_Position = vec4(0.0, 0.0, 0.0, 1.0);
  gl_PointSize = 1.0;
}
`;
const fragment = `#version 300 es
precision mediump float;
out vec4 color;
void main() { color = vec4(0.0); }
`;

export const streetWebglSkyIrradianceSampling = `
#if STREET_SKY_IRRADIANCE
layout(std140) uniform ${blockName} {
  vec4 skyCoefficients[${probeCount * coefficients}];
};
uniform int skyIrradianceOffset;

vec3 diffuseSkyProbe(int start, vec3 n) {
  return ${streetSkyIrradianceSurfaceBasis
    .map((term, i) => `skyCoefficients[start+${i}].rgb*${term}`)
    .join("+\n    ")};
}
#endif

#if STREET_SKY_IRRADIANCE
vec3 bakedDiffuseSky(vec3 n) {
  vec3 sky = diffuseSkyProbe(skyIrradianceOffset, n);
#if STREET_SKY_BLEND
  if (previousSkyAmount > 0.0) {
    vec3 previous = diffuseSkyProbe(${coefficients} - skyIrradianceOffset, n);
    sky = mix(sky, previous, previousSkyAmount);
  }
#endif
  return max(vec3(0.0), sky);
}
#endif

vec3 surfaceAmbient(vec3 n) {
  float skyWeight = .5 + .5 * n.z;
#if STREET_SKY_IRRADIANCE
  if (skyIrradianceOffset >= 0) {
    return groundLight * (1.0 - skyWeight) + bakedDiffuseSky(n) * ambientSkyGain;
  }
#endif
  return mix(groundLight, skyLight * ambientSkyGain, skyWeight);
}
`;

export function bindStreetWebglSkyIrradianceBlock(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
) {
  const index = gl.getUniformBlockIndex(program, blockName);
  if (index !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, index, blockBinding);
}

export class StreetWebglSkyIrradiance {
  static create(gl: WebGL2RenderingContext, skyUnit: number) {
    const buffer = gl.createBuffer();
    const feedback = gl.createTransformFeedback();
    if (buffer && feedback) {
      try {
        const program = makeProgram(gl, vertex, fragment, [coefficientVarying]);
        gl.bindBuffer(gl.UNIFORM_BUFFER, buffer);
        gl.bufferData(gl.UNIFORM_BUFFER, bytesPerProbe * probeCount, gl.DYNAMIC_COPY);
        gl.bindBufferBase(gl.UNIFORM_BUFFER, blockBinding, buffer);
        gl.bindBuffer(gl.UNIFORM_BUFFER, null);
        return new StreetWebglSkyIrradiance(gl, buffer, feedback, program, skyUnit);
      } catch {
        // The scene can still use its analytic ambient light.
      }
    }
    gl.deleteBuffer(buffer);
    gl.deleteTransformFeedback(feedback);
    return undefined;
  }

  private constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly buffer: WebGLBuffer,
    private readonly feedback: WebGLTransformFeedback,
    private readonly program: WebGLProgram,
    private readonly skyUnit: number,
  ) {
    this.radiance = gl.getUniformLocation(program, "radiance");
  }

  private readonly radiance: WebGLUniformLocation | null;

  project(slot: number, sceneProgram: WebGLProgram) {
    const { gl } = this;
    // StreetSky has finished the texture and bound it to skyUnit.
    // WebGL forbids simultaneous transform-feedback and uniform-buffer bindings.
    gl.bindBufferBase(gl.UNIFORM_BUFFER, blockBinding, null);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.feedback);
    gl.bindBufferRange(
      gl.TRANSFORM_FEEDBACK_BUFFER,
      0,
      this.buffer,
      slot * bytesPerProbe,
      bytesPerProbe,
    );
    gl.useProgram(this.program);
    gl.uniform1i(this.radiance, this.skyUnit);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, coefficients);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, blockBinding, this.buffer);
    gl.bindBuffer(gl.UNIFORM_BUFFER, null);
    gl.useProgram(sceneProgram);
  }

  dispose() {
    this.gl.deleteProgram(this.program);
    this.gl.deleteTransformFeedback(this.feedback);
    this.gl.deleteBuffer(this.buffer);
  }
}
