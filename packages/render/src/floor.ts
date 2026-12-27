// A floor of squares under a creature being built by hand, to see how big things are: a shape laid
// by a turtle of size 1 fills one square, and `forward 1` crosses one.

import { BufferGeometry, Float32BufferAttribute, LineBasicMaterial, LineSegments } from "three";
import type { Bounds } from "./geometry.js";

/**
 * How wide the floor's squares are for a creature this big: 1, unless that would make hundreds of
 * them or only a corner of one. Then it's the nearest of 2, 5, 10, 20, … or 0.5, 0.2, 0.1, ….
 */
export function squareSize(radius: number): number {
  const sizes = (k: number) => [1, 2, 5][((k % 3) + 3) % 3]! * 10 ** Math.floor(k / 3);
  let k = 0;
  while (radius / sizes(k) > 10) k++;
  while (radius / sizes(k) < 0.5) k--;
  return Number(sizes(k).toPrecision(1));
}

export class Floor {
  readonly lines = new LineSegments(
    new BufferGeometry(),
    new LineBasicMaterial({ color: 0x93a4cc, transparent: true, opacity: 0.3, depthWrite: false }),
  );
  /** What the lines were last laid out for. */
  private drawn = "";

  constructor() {
    this.lines.visible = false;
  }

  /** Lays the floor under a creature with these bounds; without them, takes it away. */
  set(bounds: Bounds | undefined): number | undefined {
    this.lines.visible = bounds !== undefined;
    if (!bounds) return undefined;
    const square = squareSize(bounds.radius);
    const { height, around } = bounds.upright ?? { height: bounds.radius, around: bounds.radius };
    // On whole squares, so it stays put while the creature changes a little.
    const at = (n: number) => Math.round(n / square);
    const [x, z] = [at(bounds.centre[0]), at(bounds.centre[2])];
    const y = Math.floor((bounds.centre[1] - height) / square + 1e-6);
    const reach = Math.ceil((around / square) * 1.3) + 2;
    const key = [square, x, y, z, reach].join();
    if (key !== this.drawn) {
      this.drawn = key;
      const points: number[] = [];
      for (let i = -reach; i <= reach; i++) {
        points.push(x + i, y, z - reach, x + i, y, z + reach);
        points.push(x - reach, y, z + i, x + reach, y, z + i);
      }
      this.lines.geometry.dispose();
      this.lines.geometry = new BufferGeometry().setAttribute(
        "position",
        new Float32BufferAttribute(
          points.map((n) => n * square),
          3,
        ),
      );
    }
    return square;
  }

  dispose(): void {
    this.lines.geometry.dispose();
    this.lines.material.dispose();
  }
}
