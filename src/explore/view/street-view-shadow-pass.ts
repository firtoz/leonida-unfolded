import { rendererReview } from "../inspection/street-renderer-review";
import { streetWebgpuShadowMasks } from "../lighting/street-shadow-constants";
import { nativeCanopyMaterial } from "../foliage/street-canopy-atlas";
import { makeProgram, uniforms } from "../../map/view-gl";
import { vertex, shadowFragment, fixedDepthShadowFragment } from "../webgl/street-webgl-program";
import type { Bounds } from "../../map/native-spatial";
import type { StreetLighting } from "../lighting/street-lighting";
import type { StreetShadowTarget } from "../lighting/street-shadows";
import type { StreetStreamView } from "../streaming/street-priority";
import type { StreetWorld } from "../world/street-world";

export class StreetViewShadowPass {
  private shadowShader?: {
    program: WebGLProgram;
    locations: ReturnType<typeof uniforms>;
    source: readonly [string, string];
  };
  private fixedDepthShadowShader?: WebGLProgram;
  private fixedDepthShadowLocations?: ReturnType<typeof uniforms>;
  paint(
    gl: WebGL2RenderingContext | null,
    world: StreetWorld,
    lighting: StreetLighting,
    programToRestore: WebGLProgram | null,
    position: readonly [number, number, number],
    center: StreetStreamView["eye"],
    inside: (bounds: Bounds) => boolean,
    axes: number[][],
    settled: boolean,
    target: StreetShadowTarget,
    camera: StreetStreamView,
  ) {
    const [x, y, z] = position;
    if (world.usesNativeRenderer) {
      const receiver =
        rendererReview.canopyShadowMips && !target.distant
          ? world.floorBelow(x, y, z + streetWebgpuShadowMasks.packedCanopyReceiverHeightMeters)
          : null;
      const receiverZ =
        receiver !== null &&
        Math.abs(z - receiver) <= streetWebgpuShadowMasks.packedCanopyReceiverHeightMeters
          ? receiver
          : undefined;
      const native = { target, axes, eye: camera.eye, camera, receiverZ };
      world.paintShadows(center, inside, settled, () => null, target.distant, undefined, native);
      return;
    }
    if (!gl) return;
    if (!this.shadowShader) {
      const program = makeProgram(gl, vertex, shadowFragment);
      this.shadowShader = {
        program,
        locations: uniforms(gl, program),
        source: [vertex, shadowFragment],
      };
    }
    const { program, locations } = this.shadowShader;
    const bind = (program: WebGLProgram, locations: ReturnType<typeof uniforms>) => {
      gl.useProgram(program);
      gl.uniform1i(locations("shadowPass"), 1);
      gl.uniform1i(locations("materialColor"), 1);
      gl.uniform3f(locations("eye"), x, y, z + 1.62);
      gl.uniform3f(locations("sunDirection"), ...lighting.sunDirection);
      gl.uniform4fv(locations("shadowX"), axes[0]);
      gl.uniform4fv(locations("shadowY"), axes[1]);
      gl.uniform4fv(locations("shadowZ"), axes[2]);
    };
    const bindFixed = rendererReview.shadows
      ? () => {
          if (!this.fixedDepthShadowShader) {
            const ordinaryVertex = vertex.replace(
              "if(mesh.w==" + nativeCanopyMaterial + ".0){",
              "if(false){",
            );
            this.fixedDepthShadowShader = makeProgram(gl, ordinaryVertex, fixedDepthShadowFragment);
            this.fixedDepthShadowLocations = uniforms(gl, this.fixedDepthShadowShader);
          }
          const fixedLocations = this.fixedDepthShadowLocations!;
          bind(this.fixedDepthShadowShader, fixedLocations);
          return fixedLocations;
        }
      : undefined;
    try {
      bind(program, locations);
      world.paintShadows(center, inside, settled, locations, target.distant, bindFixed);
    } finally {
      gl.useProgram(programToRestore);
    }
  }

  refresh(gl: WebGL2RenderingContext) {
    const shader = this.shadowShader;
    if (!shader || (shader.source[0] === vertex && shader.source[1] === shadowFragment))
      return false;
    this.dispose(gl);
    return true;
  }

  dispose(gl: WebGL2RenderingContext) {
    if (this.shadowShader) gl.deleteProgram(this.shadowShader.program);
    if (this.fixedDepthShadowShader) gl.deleteProgram(this.fixedDepthShadowShader);
    this.shadowShader = undefined;
    this.fixedDepthShadowShader = undefined;
    this.fixedDepthShadowLocations = undefined;
  }
}
