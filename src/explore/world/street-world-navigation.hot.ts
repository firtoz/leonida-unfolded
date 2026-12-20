import { blocked, ceiling, findFloor } from "./street-world-collision.hot";
import type { StreetWorld } from "./street-world";

export interface StreetWorldNavigationHotMethods {
  floor(x: number, y: number, previous?: number, karstOnly?: boolean): number | null;
  floorBelow(x: number, y: number, height: number): number | null;
  stepFloor(fromX: number, fromY: number, x: number, y: number, height: number): number | null;
  findFloor(
    x: number,
    y: number,
    previous: number | undefined,
    karstOnly: boolean,
    descending: boolean,
  ): number | null;
  ceiling(x: number, y: number, from: number, to: number): number | null;
  spawn(minimumHeight?: number): { x: number; y: number; z: number; yaw: number } | null;
  blocked(x: number, y: number, nx: number, ny: number, z: number): boolean;
}

export const streetWorldNavigationHot: StreetWorldNavigationHotMethods & ThisType<StreetWorld> = {
  floor(x: number, y: number, previous?: number, karstOnly = false) {
    return this.findFloor(x, y, previous, karstOnly, false);
  },

  floorBelow(x: number, y: number, height: number) {
    return this.findFloor(x, y, height, false, true);
  },

  stepFloor(fromX: number, fromY: number, x: number, y: number, height: number) {
    const floor = this.floor(x, y, height);
    if (floor !== null || this.karstWalk) return floor;
    const distance = Math.hypot(x - fromX, y - fromY);
    if (!distance) return null;
    const dx = (x - fromX) / distance,
      dy = (y - fromY) / distance;
    const edge = (direction: number) => {
      for (let probe = 1; probe <= 6; probe++) {
        const offset = direction * probe * 0.1;
        const surface = this.floor(x + dx * offset, y + dy * offset, height);
        if (surface !== null) return { probe, surface };
      }
    };
    // The player's footprint can straddle two same-level surfaces at a seam.
    const behind = edge(-1),
      ahead = edge(1);
    if (
      !behind ||
      !ahead ||
      behind.probe + ahead.probe > 7 ||
      Math.abs(ahead.surface - behind.surface) > 0.15 ||
      Math.abs(ahead.surface - height) > 0.18 ||
      Math.abs(behind.surface - height) > 0.18
    )
      return null;
    return (
      (behind.surface * ahead.probe + ahead.surface * behind.probe) / (behind.probe + ahead.probe)
    );
  },

  findFloor(
    x: number,
    y: number,
    previous: number | undefined,
    karstOnly: boolean,
    descending: boolean,
  ) {
    return findFloor(
      this.collision.nearby(this, x, y).floors,
      this.collision,
      this.karstWalk,
      (mesh) => this.superseded(mesh),
      x,
      y,
      previous,
      karstOnly,
      descending,
    );
  },

  ceiling(x: number, y: number, from: number, to: number) {
    return ceiling(
      this.collision.nearby(this, x, y).items,
      this.collision,
      (mesh) => this.superseded(mesh),
      x,
      y,
      from,
      to,
    );
  },

  spawn(minimumHeight = -Infinity) {
    const directions = Array.from({ length: 8 }, (_, i) => (Math.PI / 4) * i);
    let fallback: { x: number; y: number; z: number; yaw: number } | null = null;
    for (const radius of [0, 6, 16, 30]) {
      for (const heading of radius ? directions : [0]) {
        const x = Math.cos(heading) * radius,
          y = Math.sin(heading) * radius;
        const z = this.floor(x, y);
        if (z === null || z < minimumHeight) continue;
        for (const yaw of directions) {
          const dx = Math.cos(yaw),
            dy = Math.sin(yaw);
          const next = this.floor(x + dx * 2, y + dy * 2, z);
          if (
            next === null ||
            Math.abs(next - z) > 0.8 ||
            this.blocked(x, y, x + dx * 2, y + dy * 2, z)
          )
            continue;
          fallback ??= { x, y, z, yaw };
          const far = this.floor(x + dx * 8, y + dy * 8);
          if (
            far !== null &&
            Math.abs(far - z) < 3 &&
            !this.blocked(x, y, x + dx * 14, y + dy * 14, z)
          )
            return { x, y, z, yaw };
        }
      }
    }
    return fallback;
  },

  blocked(x: number, y: number, nx: number, ny: number, z: number) {
    return blocked(
      this.collision.nearby(this, x, y, nx, ny).items,
      this.collision,
      this.karstWalk,
      x,
      y,
      nx,
      ny,
      z,
    );
  },
};
