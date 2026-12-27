// Draws the turtle over a creature, for building one by hand: a yellow arrow along its heading
// and a short green stalk along its up axis, at the spot where it would lay the next shape.

import type { TurtleAt } from "@genocode/core";
import {
  ConeGeometry,
  CylinderGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
} from "three";

/** The turtle's axes: side (x), up (y) and heading (z). Its handles have the same colours. */
export const AXIS_COLOURS = { x: 0xff6161, y: 0x5fd38a, z: 0xffc23d } as const;

const HEADING = AXIS_COLOURS.z;
const UP = AXIS_COLOURS.y;

/** The arrow's length as a share of the creature's size. */
const LENGTH = 0.22;

export class TurtleMark {
  readonly group = new Group();
  private readonly mark = new Group();
  private readonly heading = new MeshBasicMaterial({
    color: HEADING,
    depthTest: false,
    transparent: true,
  });
  private readonly up = new MeshBasicMaterial({ color: UP, depthTest: false, transparent: true });
  private readonly shapes = [
    // Along z, the heading: a shaft and a head.
    new CylinderGeometry(0.035, 0.035, 0.75, 12).rotateX(Math.PI / 2).translate(0, 0, 0.375),
    new ConeGeometry(0.11, 0.3, 16).rotateX(Math.PI / 2).translate(0, 0, 0.85),
    new SphereGeometry(0.1, 16, 12),
    // Along y, up.
    new CylinderGeometry(0.03, 0.03, 0.45, 12).translate(0, 0.225, 0),
  ];

  constructor() {
    this.shapes.forEach((g, i) => {
      const mesh = new Mesh(g, i === 3 ? this.up : this.heading);
      // Over the creature and its path, so it always shows.
      mesh.renderOrder = 2;
      this.mark.add(mesh);
    });
    this.mark.matrixAutoUpdate = false;
    this.group.add(this.mark);
    this.group.visible = false;
  }

  /** Shows the turtle there, or hides it. `size` is the creature's radius, which sets its size. */
  set(turtle: TurtleAt | undefined, size: number): void {
    this.group.visible = turtle !== undefined;
    if (!turtle) return;
    const [x, y, z] = turtle.axes;
    const [px, py, pz] = turtle.position;
    const k = size * LENGTH;
    // prettier-ignore
    this.mark.matrix = new Matrix4().set(
      x[0] * k, y[0] * k, z[0] * k, px,
      x[1] * k, y[1] * k, z[1] * k, py,
      x[2] * k, y[2] * k, z[2] * k, pz,
      0, 0, 0, 1,
    );
  }

  dispose(): void {
    for (const g of this.shapes) g.dispose();
    this.heading.dispose();
    this.up.dispose();
  }
}
