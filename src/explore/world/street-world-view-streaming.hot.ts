import { garageStreamingViewBoundaryChanged } from "../streaming/street-garage-streaming";
import { rendererReview } from "../inspection/street-renderer-review";
import { flightTerrainAltitude, flightTerrainRadius } from "./street-grid";
import { vegetationUpdateSize } from "../foliage/street-vegetation";
import {
  streetDistance,
  streetHorizon,
  streetRegionSize,
  streetViewChanged,
  type StreetStreamView,
} from "../streaming/street-priority";
import { type StreetWorld } from "./street-world";
import { streetGeometryStreaming } from "../streaming/street-streaming-constants";
import { chunkSize } from "./street-world-render-inputs.hot";

// Begin the outer terrain request when the street horizon is seen at
// the same angle as the outer edge at normal flight altitude. This gives
// the disk worker time to fill in the next band during an ascent.
const flightApproachAltitude = (flightTerrainAltitude * streetHorizon) / flightTerrainRadius;
const terrainDescentMargin = 8;

// Crossing a corner can cancel two nearby queries in quick succession.
// Give the worker up to one cell of travel to deliver the previous batch.
function vegetationInterval(speed: number) {
  return Math.max(
    streetGeometryStreaming.flightVegetationIntervalMilliseconds,
    Math.min(
      streetGeometryStreaming.flightVegetationMaxIntervalMilliseconds,
      (vegetationUpdateSize * 1000) / speed,
    ),
  );
}

export interface StreetWorldViewStreamingMethods {
  update(
    x: number,
    y: number,
    refresh?: boolean,
    camera?: StreetStreamView,
    moving?: boolean,
    now?: number,
  ): void;
}

export const streetWorldViewStreaming: StreetWorldViewStreamingMethods & ThisType<StreetWorld> = {
  update(
    x: number,
    y: number,
    refresh = false,
    camera?: StreetStreamView,
    moving = false,
    now = performance.now(),
  ) {
    const point = [this.origin[0] + x, this.origin[1] + y] as const;
    const navKey = point.map((value) => Math.floor(value / chunkSize)).join(",");
    if (this.showNavigation && (refresh || navKey !== this.navigationRegion)) {
      this.navigationRegion = navKey;
      this.requestNavigation?.(point, refresh ? [] : [...this.navigation.keys()]);
    }
    const priorCanopy = this.distantCanopy;
    if (camera) {
      const altitude = camera.eye[2] + this.origin[2];
      const threshold = camera.flying ? flightApproachAltitude : flightTerrainAltitude;
      this.flightTerrain = altitude >= threshold - (this.flightTerrain ? terrainDescentMargin : 0);
      this.distantCanopy = true;
    }
    const key =
      point.map((value) => Math.floor(value / streetRegionSize)).join(",") +
      (this.flightTerrain ? ":flight" : "");
    const vegetationCell = point.map((value) => Math.floor(value / vegetationUpdateSize));
    const vegetationKey = vegetationCell.join(",") + (this.distantCanopy ? ":extended" : "");
    // Preserve the last requested keys until we can actually replace the
    // requests. The latest cell is sent immediately on stopping or refresh.
    const speed = moving && this.webgpuPreview?.pacedWorker ? camera?.flightSpeed : undefined;
    const regionChanged = key !== this.region && (!speed || now >= this.nextFlightRegion);
    // Recompute on a speed change so acceleration can release a new query.
    const vegetationCellChanged = Boolean(
      this.requestVegetation &&
      vegetationKey !== this.vegetationRegion &&
      (!speed || now >= this.lastVegetationRequest + vegetationInterval(speed)),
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
            depth.nearPlane !== camera.nearPlane ||
            depth.farPlane !== camera.farPlane ||
            depth.pixelHeight !== camera.pixelHeight))),
    );
    if (depthInvalidated) this.invalidateStreamingDepth();
    if (refresh || regionChanged) this.garageDeparture.reset();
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
        regionChanged ||
        priorCanopy !== this.distantCanopy ||
        canopyViewChanged ||
        vegetationCellChanged ||
        camera.aspect !== previous.aspect ||
        (camera.roll ?? 0) !== (previous.roll ?? 0) ||
        camera.pixelHeight !== previous.pixelHeight ||
        camera.fov !== previous.fov ||
        camera.nearPlane !== previous.nearPlane ||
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
    if (refresh || regionChanged) {
      this.nextFlightRegion = now + streetGeometryStreaming.flightRegionIntervalMilliseconds;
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
      this.lastVegetationRequest = now;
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
