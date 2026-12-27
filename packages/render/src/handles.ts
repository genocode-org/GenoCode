// Handles on one laid shape, for reshaping it by hand: arrows to slide it, rings to turn it, or
// knobs to stretch it. The shape is held where its `lay` places it on the turtle, so what the
// handles change is the shape alone, not the turtle.

import type { Placement, TurtleAt } from "@genocode/core";
import {
  type BufferGeometry,
  type Camera,
  Group,
  Matrix4,
  type Mesh,
  type MeshBasicMaterial,
  Object3D,
  Vector3,
} from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { AXIS_COLOURS } from "./turtlemark.js";

/** What the handles do: stretch the shape, turn it, or slide it. */
export type HandleMode = "stretch" | "turn" | "slide";

const MODES = { stretch: "scale", turn: "rotate", slide: "translate" } as const;

/** The smallest a shape can be squeezed along an axis. */
const SMALLEST = 0.02;

/** The handles' plain red, green and blue, and what they're drawn in: the turtle's own colours. */
const RECOLOURED = new Map<number, number>([
  [0xff0000, AXIS_COLOURS.x],
  [0x00ff00, AXIS_COLOURS.y],
  [0x0000ff, AXIS_COLOURS.z],
]);

function recolour(handles: Object3D): void {
  handles.traverse((o) => {
    // The materials are shared by several handles: one that's done isn't in the map any more.
    const colour = (o as Mesh<BufferGeometry, MeshBasicMaterial>).material?.color;
    const to = colour && RECOLOURED.get(colour.getHex());
    if (to !== undefined) colour!.setHex(to);
  });
}

export class ShapeHandles {
  /** Add this to the scene. */
  readonly group = new Group();
  /** The turtle the shape is laid on: the handles work in its space. */
  private readonly turtle = new Group();
  /** Stands for the shape: the handles move, turn and stretch it. */
  private readonly held = new Object3D();
  private readonly controls: TransformControls;
  private dragging = false;
  /** Called as the shape is reshaped, and once more (`done`) when the handle is let go. */
  onChange: ((placement: Placement, done: boolean) => void) | undefined;

  constructor(camera: Camera, canvas: HTMLElement, orbit: OrbitControls, redraw: () => void) {
    this.turtle.matrixAutoUpdate = false;
    this.turtle.add(this.held);
    this.controls = new TransformControls(camera, canvas);
    this.controls.setSpace("local");
    this.controls.setSize(0.9);
    recolour(this.controls);
    this.controls.addEventListener("change", redraw);
    this.controls.addEventListener("objectChange", () => this.onChange?.(this.placement(), false));
    this.controls.addEventListener("dragging-changed", (e) => {
      this.dragging = e.value === true;
      // The camera stays still while a handle is dragged.
      orbit.enabled = !this.dragging;
      if (!this.dragging) this.onChange?.(this.placement(), true);
    });
    this.group.add(this.turtle, this.controls);
    this.group.visible = false;
  }

  /** A handle is under the pointer or being dragged, so a click there isn't a click on a shape. */
  get busy(): boolean {
    return this.group.visible && (this.dragging || this.controls.axis !== null);
  }

  /**
   * Puts the handles on a shape laid by this turtle, placed this way; without one, takes them
   * away. While a handle is being dragged the shape stays as the hand has it.
   */
  set(turtle: TurtleAt | undefined, shape: Placement | undefined, mode: HandleMode): void {
    if (this.dragging) return;
    if (!turtle || !shape) {
      this.controls.detach();
      this.group.visible = false;
      return;
    }
    const [x, y, z] = turtle.axes;
    const [sx, sy, sz] = turtle.size;
    const [px, py, pz] = turtle.position;
    // prettier-ignore
    this.turtle.matrix.set(
      x[0] * sx, y[0] * sy, z[0] * sz, px,
      x[1] * sx, y[1] * sy, z[1] * sz, py,
      x[2] * sx, y[2] * sy, z[2] * sz, pz,
      0, 0, 0, 1,
    );
    this.turtle.matrixWorldNeedsUpdate = true;
    this.held.position.set(...shape.position);
    this.held.quaternion.setFromRotationMatrix(
      new Matrix4().makeBasis(
        new Vector3(...shape.axes[0]),
        new Vector3(...shape.axes[1]),
        new Vector3(...shape.axes[2]),
      ),
    );
    this.held.scale.set(...shape.size);
    this.group.visible = true;
    this.group.updateMatrixWorld(true);
    this.controls.setMode(MODES[mode]);
    this.controls.attach(this.held);
  }

  private placement(): Placement {
    const [x, y, z] = [new Vector3(), new Vector3(), new Vector3()];
    new Matrix4().makeRotationFromQuaternion(this.held.quaternion).extractBasis(x, y, z);
    const s = this.held.scale;
    const size = (n: number) => Math.max(SMALLEST, Math.abs(n));
    return {
      position: this.held.position.toArray(),
      axes: [x.toArray(), y.toArray(), z.toArray()],
      size: [size(s.x), size(s.y), size(s.z)],
    };
  }

  dispose(): void {
    this.controls.detach();
    this.controls.dispose();
  }
}
