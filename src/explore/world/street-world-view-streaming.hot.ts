import { garageStreamingViewBoundaryChanged } from "../streaming/street-garage-streaming";
import { rendererReview } from "../inspection/street-renderer-review";
import { flightTerrainAltitude } from "./street-grid";
import { vegetationUpdateSize } from "../foliage/street-vegetation";
import {
  streetDistance,
  streetRegionSize,
  streetViewChanged,
  type StreetStreamView,
} from "../streaming/street-priority";
import { type StreetWorld } from "./street-world";
import { chunkSize } from "./street-world-render-inputs.hot";

export interface StreetWorldViewStreamingMethods {
  update(
    x: number,
    y: number,
    refresh?: boolean,
    camera?: StreetStreamView,
    moving?: boolean,
  ): void;
}

export const streetWorldViewStreaming: StreetWorldViewStreamingMethods & ThisType<StreetWorld> = {
  update(x: number, y: number, refresh = false, camera?: StreetStreamView, moving = false) {
    const point = [this.origin[0] + x, this.origin[1] + y] as const;
    const navKey = point.map((value) => Math.floor(value / chunkSize)).join(",");
    if (this.showNavigation && (refresh || navKey !== this.navigationRegion)) {
      this.navigationRegion = navKey;
      this.requestNavigation?.(point, refresh ? [] : [...this.navigation.keys()]);
    }
    const priorCanopy = this.distantCanopy;
    if (camera) {
      const altitude = camera.eye[2] + this.origin[2];
      this.flightTerrain = altitude >= flightTerrainAltitude - (this.flightTerrain ? 8 : 0);
      this.distantCanopy = true;
    }
    const key =
      point.map((value) => Math.floor(value / streetRegionSize)).join(",") +
      (this.flightTerrain ? ":flight" : "");
    const vegetationCell = point.map((value) => Math.floor(value / vegetationUpdateSize));
    const vegetationKey = vegetationCell.join(",") + (this.distantCanopy ? ":extended" : "");
    const vegetationCellChanged = Boolean(
      this.requestVegetation && vegetationKey !== this.vegetationRegion,
    );
    const depth = this.streamDepthCamera;
    const depthInvalidated = Boolean(
      depth &&
      (refresh ||
        moving ||
        (camera &&
          (depth.eye.some((value, axis) => value !== camera.eye[axis]) ||
            depth.yaw !== camera.yaw ||
            depth.pitch !== camera.pitch ||
            (depth.roll ?? 0) !== (camera.roll ?? 0) ||
            depth.fov !== camera.fov ||
            depth.aspect !== camera.aspect ||
            depth.farPlane !== camera.farPlane ||
            depth.pixelHeight !== camera.pixelHeight))),
    );
    if (depthInvalidated) this.invalidateStreamingDepth();
    if (refresh || key !== this.region) this.garageDeparture.reset();
    const garageDeparted =
      camera &&
      this.webgpuPreview &&
      rendererReview.garageStreamingHandoff &&
      this.garageDeparture.update(camera, this.origin);
    if (garageDeparted) this.textureSelectionDirty = true;
    const previous = this.streamCamera;
    const garageBoundaryChanged =
      camera &&
      previous &&
      this.webgpuPreview &&
      rendererReview.garageStreaming &&
      !this.garageDeparture.departed &&
      garageStreamingViewBoundaryChanged(previous, camera, this.origin);
    const canopyView = this.canopyView;
    const canopyViewChanged = Boolean(
      camera &&
      canopyView &&
      this.distantCanopy &&
      (Math.abs((camera.farPlane ?? 0) - (canopyView.farPlane ?? 0)) >= 8 ||
        streetViewChanged(camera, canopyView) ||
        Math.abs(camera.eye[2] - canopyView.eye[2]) >= 8),
    );
    if (
      camera &&
      (!previous ||
        refresh ||
        depthInvalidated ||
        garageBoundaryChanged ||
        garageDeparted ||
        key !== this.region ||
        priorCanopy !== this.distantCanopy ||
        canopyViewChanged ||
        vegetationCellChanged ||
        camera.aspect !== previous.aspect ||
        (camera.roll ?? 0) !== (previous.roll ?? 0) ||
        camera.pixelHeight !== previous.pixelHeight ||
        camera.fov !== previous.fov ||
        Math.abs(camera.yaw - previous.yaw) + Math.abs(camera.pitch - previous.pitch) > 0.18 ||
        streetDistance([...previous.eye, ...previous.eye], camera.eye) > 64)
    ) {
      this.streamCamera = camera;
      const eye = camera.eye.map((value, i) => value + this.origin[i]) as [number, number, number];
      this.reportView?.({
        ...camera,
        eye,
        flightTerrain: this.flightTerrain,
        distantCanopy: this.distantCanopy,
      });
    } else if (refresh && previous) {
      const eye = previous.eye.map((value, i) => value + this.origin[i]) as [
        number,
        number,
        number,
      ];
      this.reportView?.({
        ...previous,
        eye,
        flightTerrain: this.flightTerrain,
        distantCanopy: this.distantCanopy,
      });
    }
    if (refresh || key !== this.region) {
      this.region = key;
      this.loading = true;
      this.error = "";
      this.terrainPlan = [];
      this.readingTerrain = [];
      this.terrainReadFailures.clear();
      this.request(
        point,
        refresh
          ? []
          : [...this.chunks]
              .filter(
                ([, { mesh }]) =>
                  !mesh.foregroundPreview && !mesh.interior && mesh.vegetation === undefined,
              )
              .map(([id]) => id),
      );
    }
    const lookOnly = !refresh && vegetationKey === this.vegetationRegion && canopyViewChanged;
    // A turn changes the distant canopy selection, while the nearby
    // placements still belong to the same cell. Keep the current selection
    // through the turn and start one replacement once the camera settles.
    if (
      this.requestVegetation &&
      (refresh || vegetationCellChanged || (canopyViewChanged && (!lookOnly || !moving)))
    ) {
      this.vegetationRegion = vegetationKey;
      this.canopyView = this.distantCanopy ? (camera ?? previous) : undefined;
      const [left, bottom] = vegetationCell.map((value) => (value + 0.5) * vegetationUpdateSize);
      this.requestVegetation(
        [left, bottom],
        refresh
          ? []
          : [...this.chunks]
              .filter(([, chunk]) => chunk.mesh.vegetation !== undefined)
              .map(([id]) => id),
        lookOnly ? true : undefined,
      );
    }
  },
};
