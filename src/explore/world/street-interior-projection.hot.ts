import type { StreetStreamView } from "../streaming/street-priority";
import {
  packInteriorClip,
  trackInteriorCamera,
  visibleInteriorRooms,
  type InteriorCamera,
  type InteriorScene,
} from "./street-interior";

type Rooms = ReturnType<typeof visibleInteriorRooms>;

export function interiorOpenings(selected: Rooms, rooms: readonly number[]) {
  return (rooms.length ? rooms : [...selected.keys()].filter((room) => room !== 0)).flatMap(
    (room) => selected.get(room) ?? [],
  );
}

// Render bundles keep their uniform offsets, but the planes of a doorway
// move on screen. Reproject just the rooms used by the recorded selection.
export class StreetInteriorProjection {
  private scenes = new Map<
    string,
    {
      scene: InteriorScene;
      camera: InteriorCamera;
      visible: number[];
      groups: { rooms: readonly number[]; clip: Float32Array }[];
    }
  >();

  add(
    scene: InteriorScene,
    camera: InteriorCamera,
    selected: Rooms,
    rooms: readonly number[],
    clip: Float32Array,
  ) {
    let projection = this.scenes.get(scene.id);
    if (!projection) {
      projection = { scene, camera, visible: [...selected.keys()], groups: [] };
      this.scenes.set(scene.id, projection);
    }
    projection.groups.push({ rooms, clip });
  }

  project(view: StreetStreamView, origin: StreetStreamView["eye"]) {
    const camera = {
      ...view,
      eye: [view.eye[0] + origin[0], view.eye[1] + origin[1], view.eye[2] + origin[2]] as const,
    };
    const clips = new Map<Float32Array, Float32Array>();
    for (const { scene, camera: prior, visible, groups } of this.scenes.values()) {
      const { rooms } = trackInteriorCamera(scene, camera.eye, prior);
      if (rooms.length !== prior.rooms.length || rooms.some((room, i) => room !== prior.rooms[i]))
        return;
      const selected = visibleInteriorRooms(scene, camera, rooms);
      if (selected.size !== visible.length || visible.some((room) => !selected.has(room))) return;
      for (const group of groups) {
        const openings = interiorOpenings(selected, group.rooms);
        if (!openings.length) return;
        const projected = packInteriorClip(openings);
        // Full-screen rooms share a single empty clip. A change in either
        // direction needs a fresh selection to allocate the correct slots.
        if (Boolean(projected) !== Boolean(group.clip.length)) return;
        clips.set(group.clip, projected ?? group.clip);
      }
    }
    return clips;
  }
}
